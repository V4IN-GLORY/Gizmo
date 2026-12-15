--!strict
--!optimize 2

-- Renders an arbitrary Luau value as readable text, so a snippet can `return` anything and the
-- other end sees it instead of "table: 0x55f1c0". Roblox datatypes come back as the constructor
-- you would type to rebuild them; Instances as their class and full path.
--
-- The caps are the point as much as the formatting: `return workspace` should cost a few lines,
-- not the whole place over the socket.

local MAX_DEPTH = 5
local MAX_ELEMENTS = 60
local MAX_STRING = 400
local INDENT = "  "

local ROWS = {
	minRows = 6;
	minFilledShare = 0.5; -- sparser than this reads better as plain tables
	maxListItems = 16;
}

-- Dotted paths that repeat across the whole result are named once (P1 = "...") and reused.
local PATHS = {
	maxNames = 4;
	minPrefixLength = 12;
	minUses = 3;
	minSavedChars = 40;
	maxScanned = 4000; -- caps the pre-pass on a huge return
	referenceCost = 4; -- `P1..` stands in for the prefix
	legendCost = 14; -- `local P1 = ""` plus its newline
}

type PathLegend = {
	prefixes: { string },
	names: { [string]: string },
}

local Serialize = {}

local function num(value: number): string
	if value % 1 == 0 and math.abs(value) < 1e15 then
		return string.format("%d", value)
	end
	return string.format("%.4g", value)
end

local function quote(text: string): string
	local clipped = text
	if #text > MAX_STRING then
		clipped = `{string.sub(text, 1, MAX_STRING)}... (+{#text - MAX_STRING} more)`
	end
	if not string.find(clipped, "\n", 1, true) then
		return string.format("%q", clipped)
	end
	-- %q ends every line of source with a backslash; a long bracket shows it verbatim
	local equalsSigns = ""
	while string.find(clipped, `]{equalsSigns}]`, 1, true) do
		equalsSigns ..= "="
	end
	return `[{equalsSigns}[\n{clipped}]{equalsSigns}]`
end

local RENDERERS: { [string]: (any) -> string } = {
	Vector3 = function(v): string
		return `Vector3.new({num(v.X)}, {num(v.Y)}, {num(v.Z)})`
	end,
	Vector2 = function(v): string
		return `Vector2.new({num(v.X)}, {num(v.Y)})`
	end,
	Color3 = function(c): string
		return `Color3.new({num(c.R)}, {num(c.G)}, {num(c.B)})`
	end,
	UDim = function(u): string
		return `UDim.new({num(u.Scale)}, {num(u.Offset)})`
	end,
	UDim2 = function(u): string
		return `UDim2.new({num(u.X.Scale)}, {num(u.X.Offset)}, {num(u.Y.Scale)}, {num(u.Y.Offset)})`
	end,
	Rect = function(r): string
		return `Rect.new({num(r.Min.X)}, {num(r.Min.Y)}, {num(r.Max.X)}, {num(r.Max.Y)})`
	end,
	NumberRange = function(r): string
		return `NumberRange.new({num(r.Min)}, {num(r.Max)})`
	end,
	BrickColor = function(b): string
		return `BrickColor.new("{b.Name}")`
	end,
	CFrame = function(c): string
		local position = c.Position
		local rx, ry, rz = c:ToEulerAnglesXYZ()
		local origin = `CFrame.new({num(position.X)}, {num(position.Y)}, {num(position.Z)})`
		if rx == 0 and ry == 0 and rz == 0 then
			return origin
		end
		return `{origin} * CFrame.Angles({num(rx)}, {num(ry)}, {num(rz)})`
	end,
	EnumItem = function(item): string
		return tostring(item)
	end,
	Enum = function(enum): string
		return `Enum.{tostring(enum)}`
	end,
	buffer = function(b): string
		return `<buffer, {buffer.len(b)} bytes>`
	end,
}

local function isIdentifier(key: any): boolean
	return type(key) == "string" and string.match(key, "^[%a_][%w_]*$") ~= nil
end

local function isPathCandidate(text: string): boolean
	return #text <= MAX_STRING and string.find(text, ".", 1, true) ~= nil and not string.find(text, "\n", 1, true)
end

-- Mirrors render's walk and caps, so every name the legend picks is used in what gets printed.
local function collectPaths(value: any, depth: number, open: { [any]: boolean }, found: { string })
	if #found >= PATHS.maxScanned then return end
	local kind: string = typeof(value)
	if kind == "string" then
		if isPathCandidate(value) then table.insert(found, value) end
		return
	end
	if kind == "Instance" then
		table.insert(found, value:GetFullName())
		return
	end
	if kind ~= "table" or open[value] or depth >= MAX_DEPTH then return end
	open[value] = true

	local arrayLength: number = #value
	local visitedCount: number = 0
	for index: number = 1, arrayLength do
		visitedCount += 1
		if visitedCount > MAX_ELEMENTS then break end
		collectPaths(value[index], depth + 1, open, found)
	end
	for key: any, item: any in value do
		if type(key) == "number" and key % 1 == 0 and key >= 1 and key <= arrayLength then continue end
		visitedCount += 1
		if visitedCount > MAX_ELEMENTS then break end
		collectPaths(key, depth + 1, open, found)
		collectPaths(item, depth + 1, open, found)
	end
	open[value] = nil
end

local function countPrefixes(found: { string }, covered: { [number]: boolean }): { [string]: number }
	local usesByPrefix: { [string]: number } = {}
	for index: number, text: string in found do
		if covered[index] then continue end
		local searchFrom: number = PATHS.minPrefixLength
		while true do
			local dotAt: number? = string.find(text, ".", searchFrom, true)
			if not dotAt or dotAt >= #text then break end
			local prefix: string = string.sub(text, 1, dotAt)
			usesByPrefix[prefix] = (usesByPrefix[prefix] or 0) + 1
			searchFrom = dotAt + 1
		end
	end
	return usesByPrefix
end

-- Greedy by characters saved; prefix order breaks ties so the same value always prints the same.
local function chooseLegend(found: { string }): PathLegend?
	local legend: PathLegend = { prefixes = {}, names = {} }
	local covered: { [number]: boolean } = {}

	for nameIndex: number = 1, PATHS.maxNames do
		local bestPrefix: string? = nil
		local bestSaved: number = PATHS.minSavedChars - 1
		for prefix: string, uses: number in countPrefixes(found, covered) do
			if uses < PATHS.minUses then continue end
			local saved: number = uses * (#prefix - PATHS.referenceCost) - (#prefix + PATHS.legendCost)
			local beatsBest: boolean = saved > bestSaved or (saved == bestSaved and bestPrefix ~= nil and prefix < bestPrefix)
			if not beatsBest then continue end
			bestPrefix = prefix
			bestSaved = saved
		end
		if not bestPrefix then break end

		legend.names[bestPrefix] = `P{nameIndex}`
		table.insert(legend.prefixes, bestPrefix)
		for index: number, text: string in found do
			if string.sub(text, 1, #bestPrefix) == bestPrefix then covered[index] = true end
		end
	end
	if #legend.prefixes == 0 then return nil end
	return legend
end

-- Returns the legend name and the rest of the path, or nil when no prefix applies.
local function shortenPath(text: string, legend: PathLegend?): (string?, string)
	if not legend or not isPathCandidate(text) then return nil, text end
	local longestPrefix: string? = nil
	for _, prefix: string in legend.prefixes do
		if #text <= #prefix or string.sub(text, 1, #prefix) ~= prefix then continue end
		if longestPrefix and #longestPrefix >= #prefix then continue end
		longestPrefix = prefix
	end
	if not longestPrefix then return nil, text end
	return legend.names[longestPrefix], string.sub(text, #longestPrefix + 1)
end

local function renderLeaf(value: any, legend: PathLegend?): string
	local kind: string = typeof(value)
	if kind == "string" then
		local name: string?, rest: string = shortenPath(value, legend)
		return if name then `{name}..{quote(rest)}` else quote(value)
	end
	if kind == "number" then
		return num(value)
	end
	if kind == "boolean" or kind == "nil" then
		return tostring(value)
	end
	if kind == "Instance" then
		local name: string?, rest: string = shortenPath(value:GetFullName(), legend)
		local pathText: string = if name then `{name}..{rest}` else rest
		return `<{value.ClassName} {pathText}>`
	end
	local renderer = RENDERERS[kind]
	return if renderer then renderer(value) else `<{kind} {tostring(value)}>`
end

-- A cell stays on one line: a scalar, a datatype, or a short flat list of those.
local function fitsInCell(value: any, allowList: boolean): boolean
	local kind: string = typeof(value)
	if kind == "string" then
		return #value <= MAX_STRING and not string.find(value, "\n", 1, true)
	end
	if kind ~= "table" then return true end
	if not allowList or getmetatable(value) then return false end

	local itemCount: number = #value
	if itemCount > ROWS.maxListItems then return false end
	local seenCount: number = 0
	for key: any, item: any in value do
		seenCount += 1
		if type(key) ~= "number" or key < 1 or key > itemCount or key % 1 ~= 0 then return false end
		if not fitsInCell(item, false) then return false end
	end
	return seenCount == itemCount
end

local function renderCell(value: any, legend: PathLegend?): string
	if type(value) ~= "table" then
		return renderLeaf(value, legend)
	end
	local items: { string } = {}
	for index: number, item: any in value do
		items[index] = renderLeaf(item, legend)
	end
	return `\{{table.concat(items, ", ")}\}`
end

-- Columns are the union of every row's keys, so a field some rows leave out shows as nil.
local function renderRows(rows: { any }, depth: number, legend: PathLegend?): string?
	if getmetatable(rows :: any) then return nil end
	local rowCount: number = #rows
	if rowCount < ROWS.minRows or rowCount > MAX_ELEMENTS or depth + 1 >= MAX_DEPTH then return nil end

	local columns: { string | number } = {}
	local isColumn: { [any]: boolean } = {}
	local seenRows: number = 0
	local filledCells: number = 0

	for index: any, row: any in rows do
		seenRows += 1
		if type(index) ~= "number" or index < 1 or index > rowCount or index % 1 ~= 0 then return nil end
		if type(row) ~= "table" or getmetatable(row) then return nil end

		for key: any, value: any in row do
			filledCells += 1
			if not isColumn[key] then
				local isPositional: boolean = type(key) == "number" and key >= 1 and key % 1 == 0
				if not isPositional and not isIdentifier(key) then return nil end
				if #columns > 0 and type(columns[1]) ~= type(key) then return nil end
				if #columns >= MAX_ELEMENTS then return nil end
				isColumn[key] = true
				table.insert(columns, key)
			end
			if not fitsInCell(value, true) then return nil end
		end
	end
	if seenRows ~= rowCount or #columns < 2 then return nil end
	if filledCells < rowCount * #columns * ROWS.minFilledShare then return nil end

	table.sort(columns)
	local pad: string = string.rep(INDENT, depth)
	local lines: { string } = {}
	local header: string = table.concat(columns, ", ")
	table.insert(lines, `rows({header}) \{`)
	local cells: { string } = {}
	for index: number = 1, rowCount do
		local row: any = rows[index]
		for columnIndex: number, key: string | number in columns do
			cells[columnIndex] = renderCell(row[key], legend)
		end
		local values: string = table.concat(cells, ", ")
		table.insert(lines, `\n{pad}{INDENT}{values}`)
	end
	table.insert(lines, `\n{pad}\}`)
	return table.concat(lines)
end

local function render(value: any, depth: number, open: { [any]: boolean }, legend: PathLegend?): string
	if type(value) ~= "table" then
		return renderLeaf(value, legend)
	end

	-- `open` holds the tables on the path to here, not every table already seen -- the same table
	-- twice in a list is fine to print twice, only a loop is a problem.
	if open[value] then
		return "<cycle>"
	end
	if depth >= MAX_DEPTH then
		return "<table, too deep>"
	end
	local compact: string? = renderRows(value, depth, legend)
	if compact then return compact end
	open[value] = true

	local lines = {}
	local pad = string.rep(INDENT, depth + 1)
	local arrayLength = #value
	local truncated = false

	for index = 1, arrayLength do
		if #lines >= MAX_ELEMENTS then
			truncated = true
			break
		end
		table.insert(lines, `{pad}{render(value[index], depth + 1, open, legend)},`)
	end
	for key, item in value do
		if type(key) == "number" and key % 1 == 0 and key >= 1 and key <= arrayLength then
			continue
		end
		if #lines >= MAX_ELEMENTS then
			truncated = true
			break
		end
		local name = if isIdentifier(key) then key else `[{render(key, depth + 1, open, legend)}]`
		table.insert(lines, `{pad}{name} = {render(item, depth + 1, open, legend)},`)
	end
	open[value] = nil

	if #lines == 0 then
		return "{}"
	end
	if truncated then
		table.insert(lines, `{pad}-- more entries not shown`)
	end
	return "{\n" .. table.concat(lines, "\n") .. "\n" .. string.rep(INDENT, depth) .. "}"
end

local JSON_MAX_DEPTH = 6
local JSON_MAX_ELEMENTS = 200

local function jsonNumber(value: number): any
	if value ~= value then return "NaN" end
	if value == math.huge then return "inf" end
	if value == -math.huge then return "-inf" end
	return value
end

local function toJson(value: any, depth: number, open: { [any]: boolean }): any
	local kind: string = typeof(value)
	if kind == "nil" or kind == "boolean" or kind == "string" then
		return value
	end
	if kind == "number" then
		return jsonNumber(value)
	end
	if kind == "Instance" then
		return { path = value:GetFullName(), ClassName = value.ClassName }
	end
	if kind == "Vector3" then
		return { jsonNumber(value.X), jsonNumber(value.Y), jsonNumber(value.Z) }
	end
	if kind == "Vector2" then
		return { jsonNumber(value.X), jsonNumber(value.Y) }
	end
	if kind == "Color3" then
		return { jsonNumber(value.R), jsonNumber(value.G), jsonNumber(value.B) }
	end
	if kind == "CFrame" then
		local p = value.Position
		local rx, ry, rz = value:ToEulerAnglesXYZ()
		return { jsonNumber(p.X), jsonNumber(p.Y), jsonNumber(p.Z), jsonNumber(rx), jsonNumber(ry), jsonNumber(rz) }
	end
	if kind == "UDim2" then
		return { jsonNumber(value.X.Scale), jsonNumber(value.X.Offset), jsonNumber(value.Y.Scale), jsonNumber(value.Y.Offset) }
	end
	if kind == "UDim" then
		return { jsonNumber(value.Scale), jsonNumber(value.Offset) }
	end
	if kind == "EnumItem" or kind == "Enum" then
		return tostring(value)
	end
	if kind ~= "table" then
		return `<{kind} {tostring(value)}>`
	end

	if open[value] then
		return "<cycle>"
	end
	if depth >= JSON_MAX_DEPTH then
		return "<depth>"
	end
	open[value] = true

	-- Detect pure array vs dictionary so JSON stays clean and never produces mixed-key tables.
	local arrayLen: number = #value
	local totalKeys: number = 0
	local isPureArray: boolean = true
	for key: any in value do
		totalKeys += 1
		if type(key) ~= "number" or key % 1 ~= 0 or key < 1 or key > arrayLen then
			isPureArray = false
		end
	end
	if totalKeys ~= arrayLen then
		isPureArray = false
	end

	local out: { [any]: any } = {}
	if isPureArray then
		local limit: number = math.min(arrayLen, JSON_MAX_ELEMENTS)
		for index: number = 1, limit do
			out[index] = toJson(value[index], depth + 1, open)
		end
		if arrayLen > JSON_MAX_ELEMENTS then
			out[limit + 1] = `…(+{arrayLen - JSON_MAX_ELEMENTS} more)`
		end
	else
		local count: number = 0
		for key: any, item: any in value do
			count += 1
			if count > JSON_MAX_ELEMENTS then
				out.__truncated = `+{totalKeys - JSON_MAX_ELEMENTS} more keys`
				break
			end
			out[tostring(key)] = toJson(item, depth + 1, open)
		end
	end

	open[value] = nil
	return out
end

-- Converts any Luau value into a JSON-safe tree (Instances -> {path, ClassName}, datatypes -> arrays,
-- NaN/inf -> strings, cycles -> "<cycle>", depth > 6 -> "<depth>") for structured code-mode returns.
function Serialize.ToJsonValue(value: any): any
	return toJson(value, 0, {})
end

function Serialize.Render(value: any): string
	local found: { string } = {}
	collectPaths(value, 0, {}, found)
	local legend: PathLegend? = chooseLegend(found)
	if not legend then
		return render(value, 0, {}, nil)
	end

	local lines: { string } = {}
	for _, prefix: string in legend.prefixes do
		table.insert(lines, `local {legend.names[prefix]} = {quote(prefix)}`)
	end
	table.insert(lines, render(value, 0, {}, legend))
	return table.concat(lines, "\n")
end

return Serialize
