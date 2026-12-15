--!strict

local Serialize = require("../src/plugin/Exec/Serialize")
local Roblox = require("@lune/roblox")

local Instance = Roblox.Instance
local Vector3 = Roblox.Vector3

local Spec = {}

local function expectContains(text: string, expected: string)
	assert(string.find(text, expected, 1, true), `expected to find {expected} in:\n{text}`)
end

local function expectMissing(text: string, unexpected: string)
	assert(not string.find(text, unexpected, 1, true), `did not expect {unexpected} in:\n{text}`)
end

local function scriptRows(count: number): { { [string]: any } }
	local rows: { { [string]: any } } = {}
	for index: number = 1, count do
		local row: { [string]: any } = { path = `ServerScriptService.Systems.Module{index}`, len = index * 10 }
		if index <= 2 then
			row.runContext = "Legacy"
		end
		table.insert(rows, row)
	end
	return rows
end

Spec["rows with optional columns render compactly with nil cells"] = function()
	local text: string = Serialize.Render({ scripts = scriptRows(8) })
	expectContains(text, "rows(len, path, runContext")
	expectContains(text, `10, P1.."Module1", "Legacy"`)
	expectContains(text, `80, P1.."Module8", nil`)
end

Spec["positional rows with a missing trailing value stay compact"] = function()
	local rows: { { any } } = {}
	for index: number = 1, 6 do
		table.insert(rows, { `Script{index}`, index, if index == 3 then 99 else nil })
	end
	local text: string = Serialize.Render(rows)
	expectContains(text, "rows(1, 2, 3) {")
	expectContains(text, `"Script3", 3, 99`)
	expectContains(text, `"Script1", 1, nil`)
end

Spec["short flat lists and datatypes fit in a cell"] = function()
	local rows: { { [string]: any } } = {}
	for index: number = 1, 6 do
		table.insert(rows, { name = `Rule{index}`, keys = { "TextSize", "Font" }, size = Vector3.new(index, 1, 4) })
	end
	local text: string = Serialize.Render(rows)
	expectContains(text, "rows(keys, name, size) {")
	expectContains(text, `\{"TextSize", "Font"\}, "Rule2", Vector3.new(2, 1, 4)`)
end

Spec["sparse rows fall back to plain tables"] = function()
	local rows: { { [string]: any } } = {}
	for index: number = 1, 6 do
		table.insert(rows, { [`field{index}`] = index, shared = true })
	end
	local text: string = Serialize.Render(rows)
	expectMissing(text, "rows(")
	expectContains(text, "field3 = 3")
end

Spec["nested tables and multi-line strings in a cell fall back"] = function()
	local nestedRows: { { [string]: any } } = {}
	local multiLineRows: { { [string]: any } } = {}
	for index: number = 1, 6 do
		table.insert(nestedRows, { name = `Item{index}`, child = { inner = { index } } })
		table.insert(multiLineRows, { name = `Item{index}`, source = "line one\nline two" })
	end
	expectMissing(Serialize.Render(nestedRows), "rows(")
	expectMissing(Serialize.Render(multiLineRows), "rows(")
end

Spec["long lists in a cell fall back"] = function()
	local rows: { { [string]: any } } = {}
	for index: number = 1, 6 do
		local values: { number } = {}
		for valueIndex: number = 1, 20 do
			values[valueIndex] = valueIndex
		end
		table.insert(rows, { name = `Item{index}`, values = values })
	end
	expectMissing(Serialize.Render(rows), "rows(")
end

Spec["mixed key kinds and holes fall back"] = function()
	local mixedRows: { { [any]: any } } = {}
	for index: number = 1, 6 do
		table.insert(mixedRows, { [1] = index, name = "x" })
	end
	expectMissing(Serialize.Render(mixedRows), "rows(")

	local holeyRows: { any } = {}
	for index: number = 1, 7 do
		holeyRows[index] = { a = index, b = index }
	end
	holeyRows[4] = nil
	expectMissing(Serialize.Render(holeyRows), "rows(")
end

Spec["uniform rows are unchanged"] = function()
	local rows: { { [string]: any } } = {}
	for index: number = 1, 6 do
		table.insert(rows, { name = `Part{index}`, anchored = index % 2 == 0 })
	end
	local text: string = Serialize.Render(rows)
	expectContains(text, "rows(anchored, name) {")
	expectContains(text, `true, "Part2"`)
end

Spec["repeated paths anywhere in the result share one legend"] = function()
	local deepPrefix: string = "ReplicatedStorage.Packages._Index.centau_vide@0.4.1.vide."
	local byName: { [string]: any } = {}
	for _, moduleName: string in { "action", "apply", "batch", "branch" } do
		byName[moduleName] = { path = `{deepPrefix}{moduleName}`, kind = "module" }
	end
	local text: string = Serialize.Render({ byName = byName, top = "ReplicatedStorage.Design" })
	expectContains(text, `local P1 = "{deepPrefix}"`)
	expectContains(text, `path = P1.."apply"`)
	expectContains(text, `top = "ReplicatedStorage.Design"`)
end

Spec["the longest matching prefix wins when several are named"] = function()
	local deepPrefix: string = "ReplicatedStorage.Packages._Index.centau_vide@0.4.1.vide."
	local paths: { string } = {}
	for index: number = 1, 8 do
		table.insert(paths, `{deepPrefix}module{index}`)
	end
	for index: number = 1, 6 do
		table.insert(paths, `ServerScriptService.Systems.Combat.Module{index}`)
	end
	local text: string = Serialize.Render(paths)
	expectContains(text, `local P1 = "{deepPrefix}"`)
	expectContains(text, `local P2 = "ServerScriptService.Systems.Combat."`)
	expectContains(text, `P1.."module8"`)
	expectContains(text, `P2.."Module6"`)
end

Spec["instance paths and string keys use the legend"] = function()
	local root = Instance.new("Folder")
	root.Name = "ReplicatedStorage"
	local holder = Instance.new("Folder")
	holder.Name = "VeryLongFolderName"
	holder.Parent = root
	local parts: { any } = {}
	local counts: { [string]: number } = {}
	for index: number = 1, 5 do
		local part = Instance.new("Part")
		part.Name = `Part{index}`
		part.Parent = holder
		table.insert(parts, part)
		counts[part:GetFullName()] = index
	end
	local text: string = Serialize.Render({ parts = parts, counts = counts })
	expectContains(text, `local P1 = "ReplicatedStorage.VeryLongFolderName."`)
	expectContains(text, "<Part P1..Part3>")
	expectContains(text, `[P1.."Part2"] = 2`)
end

Spec["few or short repeats print plainly"] = function()
	local text: string = Serialize.Render({ "Workspace.Map.A", "Workspace.Map.B", "Workspace.Map.C" })
	expectMissing(text, "local P1")
	expectContains(text, `"Workspace.Map.B"`)
end

Spec["the same value always renders the same text"] = function()
	local paths: { [string]: string } = {}
	for index: number = 1, 12 do
		paths[`key{index}`] = if index % 2 == 0 then `Workspace.Arena.Spawns.Spawn{index}` else `Workspace.Arena.Props.Crate{index}`
	end
	local first: string = Serialize.Render(paths)
	for _ = 1, 5 do
		local copy: { [string]: string } = table.clone(paths)
		assert(Serialize.Render(copy) == first, "legend changed between renders")
	end
end

Spec["legend names expand back to the original paths"] = function()
	local paths: { string } = {}
	for index: number = 1, 10 do
		table.insert(paths, `StarterPlayer.StarterPlayerScripts.Controllers.Input{index}`)
	end
	local text: string = Serialize.Render(paths)
	local prefix: string? = string.match(text, 'local P1 = "([^"]+)"')
	assert(prefix, `no legend in:\n{text}`)
	for suffix: string in string.gmatch(text, 'P1%.%."([^"]+)"') do
		assert(table.find(paths, `{prefix}{suffix}`), `{prefix}{suffix} is not an original path`)
	end
end

return Spec
