--!strict
-- lune run assemble-place.luau <base.rbxl> <out.rbxl> <Service>=<export.rbxm> [...]
-- adds each export's roots under that service of base. a root whose name the base already has is skipped, so rojo's code wins.
local fs = require("@lune/fs")
local process = require("@lune/process")
local roblox = require("@lune/roblox")

local arguments: { string } = process.args
if #arguments < 3 then
	print("usage: lune run assemble-place.luau <base.rbxl> <out.rbxl> <Service>=<export.rbxm> [...]")
	process.exit(2)
end

local basePath: string = arguments[1]
local outputPath: string = arguments[2]
local place = roblox.deserializePlace(fs.readFile(basePath))

local addedCount: number = 0
local skippedNames: { string } = {}

for argumentIndex = 3, #arguments do
	local mapping: string = arguments[argumentIndex]
	local serviceName: string?, exportPath: string? = string.match(mapping, "^([%w_]+)=(.+)$")
	if not serviceName or not exportPath then
		print(`bad mapping '{mapping}', expected Service=file.rbxm`)
		process.exit(2)
	end
	local service = place:GetService(serviceName)
	local baseChildNames: { [string]: boolean } = {} -- taken before merging, so duplicate names inside one export all come in
	for _, baseChild in service:GetChildren() do
		baseChildNames[baseChild.Name] = true
	end
	local exportRoots = roblox.deserializeModel(fs.readFile(exportPath))
	for _, exportRoot in exportRoots do
		if baseChildNames[exportRoot.Name] then
			table.insert(skippedNames, `{serviceName}.{exportRoot.Name}`)
			continue
		end
		exportRoot.Parent = service
		addedCount += 1
	end
end

fs.writeFile(outputPath, roblox.serializePlace(place))
local skippedList: string = if #skippedNames > 0 then `: {table.concat(skippedNames, ", ")}` else ""
print(`added {addedCount} roots, skipped {#skippedNames} already in base{skippedList}`)
print(`wrote {outputPath}`)
