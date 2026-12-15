--!strict

-- One-line instance reads for snippets: find, tabulate, count and grep without hand-written loops.
-- A property an instance doesn't have reads as nil, which Serialize prints as an empty cell.

export type Filter = string | (Instance) -> boolean
export type FieldReader = (Instance) -> any
export type Row = { [string]: any }

type Field = {
	name: string,
	read: FieldReader,
}

local PLACE_SERVICES: { string } = {
	"Workspace";
	"Lighting";
	"MaterialService";
	"ReplicatedFirst";
	"ReplicatedStorage";
	"ServerScriptService";
	"ServerStorage";
	"StarterGui";
	"StarterPack";
	"StarterPlayer";
	"SoundService";
	"Teams";
	"TextChatService";
}

local Query = {}

local function readEditorSource(script: LuaSourceContainer): string
	return game:GetService("ScriptEditorService"):GetEditorSource(script)
end

local function readSavedSource(script: any): string
	return script.Source
end

local function readProperty(instance: any, propertyName: string): any
	return instance[propertyName]
end

-- The editor's text includes edits not yet committed to Source; outside Studio only Source exists.
function Query.Source(script: LuaSourceContainer): string
	local editorRead: boolean, editorSource: any = pcall(readEditorSource, script)
	if editorRead and type(editorSource) == "string" then return editorSource end
	local savedRead: boolean, savedSource: any = pcall(readSavedSource, script)
	if savedRead and type(savedSource) == "string" then return savedSource end
	error(`{script:GetFullName()} has no readable source`)
end

local function countLines(source: string): number
	if source == "" then return 0 end
	local _, newlineCount: number = string.gsub(source, "\n", "")
	local endsWithNewline: boolean = string.sub(source, -1) == "\n"
	return if endsWithNewline then newlineCount else newlineCount + 1
end

local COMPUTED_FIELDS: { [string]: FieldReader } = {
	path = function(instance: Instance): any
		return instance:GetFullName()
	end;
	lines = function(instance: Instance): any
		if not instance:IsA("LuaSourceContainer") then return nil end
		return countLines(Query.Source(instance :: LuaSourceContainer))
	end;
}

local function resolveRoots(roots: (Instance | { Instance })?): { Instance }
	if typeof(roots) == "Instance" then return { roots :: Instance } end
	if roots then return roots :: { Instance } end

	local services: { Instance } = {}
	for _, serviceName: string in PLACE_SERVICES do
		local service: Instance? = game:FindService(serviceName)
		if not service then continue end
		table.insert(services, service)
	end
	return services
end

local function matchesFilter(instance: Instance, filter: Filter?): boolean
	if filter == nil then return true end
	if type(filter) == "string" then return instance:IsA(filter) end
	return filter(instance)
end

local function propertyReader(propertyName: string): FieldReader
	return function(instance: Instance): any
		local readable: boolean, value: any = pcall(readProperty, instance, propertyName)
		return if readable then value else nil
	end
end

local function buildFields(fields: { [any]: any }?): { Field }
	local built: { Field } = {}
	for key: any, field: any in (fields or { "Name", "ClassName" }) do
		if type(key) == "number" then
			if type(field) ~= "string" then error(`Rows field {key} must be a property name, got {typeof(field)}`) end
			local read: FieldReader = COMPUTED_FIELDS[field] or propertyReader(field)
			table.insert(built, { name = field, read = read })
			continue
		end
		if type(key) ~= "string" or type(field) ~= "function" then
			error(`Rows field {tostring(key)} must be name = function(instance)`)
		end
		table.insert(built, { name = key, read = field })
	end
	return built
end

-- Descendants of each root (the place's services when roots is nil), filtered by IsA or a predicate.
function Query.Find(roots: (Instance | { Instance })?, filter: Filter?): { Instance }
	local matches: { Instance } = {}
	for _, root: Instance in resolveRoots(roots) do
		for _, descendant: Instance in root:GetDescendants() do
			if not matchesFilter(descendant, filter) then continue end
			table.insert(matches, descendant)
		end
	end
	return matches
end

-- Property names (plus computed path and lines) in the array part, name = function(instance) in the hash part.
function Query.Rows(instances: { Instance }, fields: { [any]: any }): { Row }
	local builtFields: { Field } = buildFields(fields)
	local rows: { Row } = table.create(#instances)
	for _, instance: Instance in instances do
		local row: Row = {}
		for _, field: Field in builtFields do
			row[field.name] = field.read(instance)
		end
		table.insert(rows, row)
	end
	return rows
end

function Query.Count(instances: { Instance }): { [string]: number }
	local countByClass: { [string]: number } = {}
	for _, instance: Instance in instances do
		local className: string = instance.ClassName
		countByClass[className] = (countByClass[className] or 0) + 1
	end
	return countByClass
end

-- Lines matching a Lua pattern, as "lineNumber: text".
function Query.Grep(target: LuaSourceContainer | string, pattern: string): { string }
	local source: string = if type(target) == "string" then target else Query.Source(target)
	local matches: { string } = {}
	for lineNumber: number, line: string in string.split(source, "\n") do
		if not string.find(line, pattern) then continue end
		table.insert(matches, `{lineNumber}: {line}`)
	end
	return matches
end

return Query
