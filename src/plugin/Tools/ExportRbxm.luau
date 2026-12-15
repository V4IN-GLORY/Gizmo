--!strict

local Path = require(script.Parent.Parent.Path)

local Services = {
	Serialization = game:GetService("SerializationService"),
	Encoding = game:GetService("EncodingService"),
}

local SAFE_NAME_PATTERN = "^[%w_%-]+$"
local MAX_NAME_LENGTH = 64

local EXPORTABLE_SERVICES: { [string]: boolean } = {
	Workspace = true,
	Lighting = true,
	ReplicatedStorage = true,
	ReplicatedFirst = true,
	ServerStorage = true,
	ServerScriptService = true,
	StarterGui = true,
	StarterPack = true,
	StarterPlayer = true,
	SoundService = true,
	Teams = true,
	TextChatService = true,
	MaterialService = true,
}

local SKIPPED_SERVICE_CLASSES: { [string]: boolean } = {
	Terrain = true,
	Camera = true,
}

type Arguments = {
	name: string?,
	service: string?,
	paths: { string }?,
}

type Result = {
	content: { { type: "text", text: string } },
	structuredContent: { [string]: any }?,
	postProcess: { [string]: any }?,
	isError: boolean?,
}

local function Fail(message: string): Result
	return {
		content = { { type = "text", text = message } },
		isError = true,
	}
end

local function CollectServiceChildren(service: Instance): { Instance }
	local roots: { Instance } = {}
	for _, child in service:GetChildren() do
		if not child.Archivable then
			continue
		end
		if SKIPPED_SERVICE_CLASSES[child.ClassName] then
			continue
		end
		table.insert(roots, child)
	end
	return roots
end

local function ResolvePaths(paths: { string }): ({ Instance }, { string })
	local roots: { Instance } = {}
	local problems: { string } = {}
	for _, path in paths do
		local instance, problem = Path.Resolve(path)
		if not instance then
			table.insert(problems, problem :: string)
			continue
		end
		table.insert(roots, instance)
	end
	return roots, problems
end

local Tool = {}

Tool.Definition = {
	name = "export_rbxm",
	description = "Saves part of the open place as a .rbxm at ~/.gizmo/files/<name>.rbxm. Pass "
		.. "`service` to export every child of a service (Workspace, Lighting, ...). Duplicate names "
		.. "are fine, and Terrain, Camera and non-Archivable children are skipped. Or pass `paths` "
		.. "for exact instances. Made for loading a place into the headless runtime: merge the file "
		.. "into a Rojo build with the gizmo-headless skill's assemble-place.luau. Changes nothing "
		.. "in the place.",
	inputSchema = {
		type = "object",
		properties = {
			name = {
				type = "string",
				description = "File name without extension: letters, digits, _ and -, up to 64.",
			},
			service = {
				type = "string",
				description = "Export all children of this service, e.g. Workspace or ReplicatedStorage.",
			},
			paths = {
				type = "array",
				items = { type = "string" },
				description = 'Dotted paths of the instances to export, like "Workspace.Map".',
			},
		},
		required = { "name" },
	},
	outputSchema = {
		type = "object",
		properties = {
			roots = { type = "integer", description = "How many root instances went into the file." },
			bytes = { type = "integer", description = "Size of the .rbxm in bytes." },
		},
	},
	tags = { title = "Export rbxm", readOnly = true, external = true },
	timeoutMs = 60000,
}

function Tool.Run(arguments: Arguments): Result
	local name = arguments.name
	local serviceName = arguments.service
	local paths = arguments.paths
	if type(name) ~= "string" or #name > MAX_NAME_LENGTH or not string.match(name, SAFE_NAME_PATTERN) then
		return Fail("name must be 1-64 letters, digits, _ or -")
	end
	if (serviceName == nil) == (paths == nil) then
		return Fail("pass exactly one of `service` or `paths`")
	end

	local roots: { Instance }
	local sourceLabel: string
	if serviceName then
		if not EXPORTABLE_SERVICES[serviceName] then
			return Fail(`can't export service "{serviceName}"`)
		end
		roots = CollectServiceChildren(game:GetService(serviceName))
		sourceLabel = serviceName
	else
		local problems: { string }
		roots, problems = ResolvePaths(paths :: { string })
		if #problems > 0 then
			return Fail(table.concat(problems, "\n"))
		end
		sourceLabel = `{#roots} paths`
	end
	if #roots == 0 then
		return Fail(`nothing to export from {sourceLabel}`)
	end

	local serialized, model = pcall(Services.Serialization.SerializeInstancesAsync, Services.Serialization, roots)
	if not serialized then
		return Fail(`couldn't serialize {sourceLabel}: {model}`)
	end
	local modelBytes: number = buffer.len(model)
	local encoded: string = buffer.tostring(Services.Encoding:Base64Encode(model))
	local sizeKb: number = math.round(modelBytes / 1024)

	return {
		content = { { type = "text", text = `exported {#roots} roots ({sizeKb} KB) from {sourceLabel}` } },
		structuredContent = { roots = #roots, bytes = modelBytes },
		postProcess = { kind = "file", name = name, ext = "rbxm", data = encoded },
	}
end

return Tool
