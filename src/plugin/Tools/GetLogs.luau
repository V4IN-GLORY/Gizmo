--!strict

local Buffer = require(script.Parent.Parent.Log.Buffer)

local DEFAULT_COUNT = 50
local MAX_COUNT = 300

type Result = {
	content: { { type: "text", text: string } },
	isError: boolean?,
}

local Tool = {}

Tool.Definition = {
	name = "get_logs",
	description = "Reads Studio's output window from a buffer the plugin has been filling since "
		.. "it loaded. This is how you see an error thrown by the place's own scripts -- run_luau "
		.. "only ever shows you output from its own snippet.",
	inputSchema = {
		type = "object",
		properties = {
			context = {
				type = "string",
				description = "Whose output window. During a playtest the game's own prints and errors "
					.. "are in server and client, not plugin (Studio's edit session, the default).",
				enum = { "plugin", "server", "client" },
			},
			player = {
				type = "integer",
				description = "Which test client, 1-based. Only meaningful with context client.",
				minimum = 1,
				maximum = 8,
			},
			count = {
				type = "integer",
				description = "How many of the most recent lines to return. Defaults to 50.",
				minimum = 1,
				maximum = MAX_COUNT,
			},
			severity = {
				type = "string",
				description = "Only lines at this level. Defaults to everything.",
				enum = { "print", "info", "warn", "error" },
			},
			sinceSeconds = {
				type = "number",
				description = "Only lines logged in the last this many seconds.",
				minimum = 1,
			},
			raw = {
				type = "boolean";
				description = "Expand repeated messages. By default #N refers to an earlier message at the shown timestamp.";
			};
			match = {
				type = "string",
				description = "Only lines matching this Luau string pattern (not a regex).",
			},
		},
	},
	tags = { title = "Get Logs", readOnly = true },
}

export type LogMessage = {
	firstLine: number;
	count: number;
}

local function renderLogs(entries: { Buffer.Entry }, first: number, raw: boolean?): { string }
	local lines: { string } = {}
	local messages: { [string]: LogMessage } = {}
	local index: number = first
	while index <= #entries do
		local entry: Buffer.Entry = entries[index]
		local timestamp: string = os.date("%H:%M:%S", entry.time) :: string
		local message: string = `[{entry.severity}] {entry.text}`
		local line: string = `{timestamp} {message}`
		if raw then
			table.insert(lines, line)
			index += 1
			continue
		end

		local nextIndex: number = index + 1
		while nextIndex <= #entries do
			local following: Buffer.Entry = entries[nextIndex]
			if following.time ~= entry.time or following.severity ~= entry.severity or following.text ~= entry.text then break end
			nextIndex += 1
		end

		local occurrences: number = nextIndex - index
		local messageData: LogMessage? = messages[message]
		if messageData then
			messageData.count += occurrences
			line = `{timestamp} #{messageData.firstLine}`
		else
			messages[message] = { firstLine = #lines + 1, count = occurrences }
		end
		if occurrences > 1 then
			line ..= ` (x{occurrences})`
		end
		table.insert(lines, line)
		index = nextIndex
	end

	for _, messageData: LogMessage in messages do
		local firstLine: number = messageData.firstLine
		if messageData.count < 2 then continue end
		lines[firstLine] = `#{firstLine} ({messageData.count} total) {lines[firstLine]}`
	end
	return lines
end

function Tool.Run(arguments: { count: number?, severity: string?, sinceSeconds: number?, match: string?, raw: boolean? }): Result
	local all, dropped = Buffer.Since(0)
	local severity = arguments.severity
	local match = arguments.match
	local cutoff = if arguments.sinceSeconds then os.time() - arguments.sinceSeconds else nil

	local kept: { Buffer.Entry } = {}
	for _, entry in all do
		if severity and entry.severity ~= severity then
			continue
		end
		if cutoff and entry.time < cutoff then
			continue
		end
		if match then
			-- A bad pattern raises rather than returning nothing, and "malformed pattern" is a
			-- much more useful answer than an empty log.
			local ok, found = pcall(string.find, entry.text, match)
			if not ok then
				return {
					content = { { type = "text", text = `match isn't a valid pattern: {found}` } },
					isError = true,
				}
			end
			if not found then
				continue
			end
		end
		table.insert(kept, entry)
	end

	if #kept == 0 then
		return { content = { { type = "text", text = "no log lines matched" } } }
	end

	local count = math.clamp(arguments.count or DEFAULT_COUNT, 1, MAX_COUNT)
	local first = math.max(#kept - count + 1, 1)
	local lines: { string } = renderLogs(kept, first, arguments.raw)
	local shown: number = #kept - first + 1

	if first > 1 or dropped > 0 then
		table.insert(lines, 1, `-- showing the last {shown} of {#kept + dropped} lines`)
	end

	return { content = { { type = "text", text = table.concat(lines, "\n") } } }
end

return Tool
