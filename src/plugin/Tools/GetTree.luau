--!strict

local Path = require(script.Parent.Parent.Path)

local DEFAULT_DEPTH = 3
local DEFAULT_MAX_NODES = 300
local HARD_MAX_NODES = 2000

type Result = {
	content: { { type: "text", text: string } },
	isError: boolean?,
}

local Tool = {}

Tool.Definition = {
	name = "get_tree",
	description = "Lists what's under an instance, as an indented tree of name and class. Takes "
		.. "a root so you can look at one model instead of the whole place, or roots to read "
		.. "several in one call; the default depth is shallow on purpose. Use the className filter "
		.. "to answer 'where are the Motor6Ds' without reading everything in between. Without a filter, "
		.. "10 or more siblings of one class print as one line with a count and the first few names.",
	inputSchema = {
		type = "object",
		properties = {
			root = {
				type = "string",
				description = 'Dotted path to start from, like "Workspace.Rig". Defaults to game.',
			},
			roots = {
				type = "array",
				items = { type = "string" },
				description = "Several dotted paths, each listed as its own tree, in place of root. maxNodes is shared.",
			},
			depth = {
				type = "integer",
				description = "How many levels below the root to show. Defaults to 3.",
				minimum = 1,
				maximum = 20,
			},
			className = {
				type = "string",
				description = "Only list instances that IsA this class. Their ancestors are still "
					.. "shown so the paths make sense.",
			},
			maxNodes = {
				type = "integer",
				description = "Stop after this many instances. Defaults to 300.",
				minimum = 1,
				maximum = HARD_MAX_NODES,
			},
		},
	},
	tags = { title = "Get Tree", readOnly = true, idempotent = true },
}

type Walk = {
	lines: { string },
	className: string?,
	maxNodes: number,
	depth: number,
	visited: number,
	skipped: number,
}

-- a long run of same-class siblings (95 StyleRules, 200 parts in a folder) prints as one line
local COLLAPSE = { minRun = 10, shownNames = 5 }

local function addCollapsedLine(state: Walk, sameClass: { Instance }, depth: number)
	if state.visited >= state.maxNodes then
		state.skipped += 1
		return
	end
	state.visited += 1

	local shownNames: { string } = {}
	for index = 1, math.min(COLLAPSE.shownNames, #sameClass) do
		table.insert(shownNames, sameClass[index].Name)
	end
	local hiddenCount: number = #sameClass - #shownNames
	local indent: string = string.rep("  ", depth)
	local className: string = sameClass[1].ClassName
	table.insert(
		state.lines,
		`{indent}{#sameClass} x {className}: {table.concat(shownNames, ", ")}, +{hiddenCount} more`
	)
end

-- Returns whether anything at or below `instance` matched, so a filtered walk can drop branches
-- that contain nothing interesting instead of printing the whole skeleton.
local function walk(state: Walk, instance: Instance, depth: number): boolean
	if state.visited >= state.maxNodes then
		state.skipped += 1
		return false
	end
	state.visited += 1

	local matched = state.className == nil or instance:IsA(state.className :: string)
	local mark = #state.lines + 1
	table.insert(state.lines, `{string.rep("  ", depth)}{instance.Name} ({instance.ClassName})`)

	if depth < state.depth then
		local children: { Instance } = instance:GetChildren()
		local childrenByClass: { [string]: { Instance } } = {}
		if state.className == nil then
			for _, child in children do
				local sameClass: { Instance }? = childrenByClass[child.ClassName]
				if not sameClass then
					childrenByClass[child.ClassName] = { child }
					continue
				end
				table.insert(sameClass, child)
			end
		end

		for _, child in children do
			local sameClass: { Instance }? = childrenByClass[child.ClassName]
			if sameClass and #sameClass >= COLLAPSE.minRun then
				if sameClass[1] == child then
					addCollapsedLine(state, sameClass, depth + 1)
				end
				continue
			end
			matched = walk(state, child, depth + 1) or matched
		end
	end

	if not matched then
		table.remove(state.lines, mark)
	end
	return matched
end

type Arguments = { root: string?, roots: { string }?, depth: number?, className: string?, maxNodes: number? }

local function failure(text: string): Result
	return { content = { { type = "text", text = text } }, isError = true }
end

-- IsA returns false for a misspelled class rather than erroring, so an empty result and a
-- typo are the same thing from here. Saying both beats guessing which one it was.
local function emptyReason(root: Instance, className: string?): string
	if className then
		return `nothing under {root:GetFullName()} is a {className} -- check the spelling if you expected hits`
	end
	return `{root:GetFullName()} is empty`
end

local function listRootPaths(arguments: Arguments): { string }
	local roots = arguments.roots
	if type(roots) == "table" and #roots > 0 then
		return roots
	end
	local rootPath = arguments.root
	if type(rootPath) == "string" and rootPath ~= "" then
		return { rootPath }
	end
	return { "" }
end

function Tool.Run(arguments: Arguments): Result
	local className = arguments.className
	if className ~= nil and type(className) ~= "string" then
		return failure("className must be a string")
	end

	local state: Walk = {
		lines = {},
		className = className,
		maxNodes = math.clamp(arguments.maxNodes or DEFAULT_MAX_NODES, 1, HARD_MAX_NODES),
		depth = math.clamp(arguments.depth or DEFAULT_DEPTH, 1, 20),
		visited = 0,
		skipped = 0,
	}

	local blocks: { string } = {}
	local resolvedCount = 0
	for _, rootPath in listRootPaths(arguments) do
		if type(rootPath) ~= "string" then
			return failure("roots must be a list of dotted paths")
		end

		local root: Instance = game
		if rootPath ~= "" then
			local found, problem = Path.Resolve(rootPath)
			if not found then
				table.insert(blocks, `-- {problem}`)
				continue
			end
			root = found
		end
		resolvedCount += 1

		local firstLine = #state.lines + 1
		local skippedBefore = state.skipped
		walk(state, root, 0)
		if #state.lines < firstLine then
			local cutOff = state.skipped > skippedBefore
			table.insert(
				blocks,
				if cutOff then `-- {rootPath} not listed, maxNodes ran out` else emptyReason(root, className)
			)
			continue
		end
		table.insert(blocks, table.concat(state.lines, "\n", firstLine))
	end

	if resolvedCount == 0 then
		return failure(table.concat(blocks, "\n"))
	end

	if state.skipped > 0 then
		table.insert(blocks, `-- stopped at {state.maxNodes} instances; raise maxNodes or narrow the root`)
	end

	return { content = { { type = "text", text = table.concat(blocks, "\n\n") } } }
end

return Tool
