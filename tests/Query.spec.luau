--!strict

local Query = require("../src/plugin/Lib/Query")
local Roblox = require("@lune/roblox")

local Instance = Roblox.Instance

local Spec = {}

type Fixture = {
	storage: any,
	design: any,
	part: any,
	light: any,
}

local function makeFixture(): Fixture
	local storage = Instance.new("Folder")
	storage.Name = "ReplicatedStorage"

	local design = Instance.new("ModuleScript")
	design.Name = "Design"
	design.Source = "local Design = {}\n\nfunction Design.Build()\nend\n\nreturn Design\n"
	design.Parent = storage

	local shared = Instance.new("Folder")
	shared.Name = "Shared"
	shared.Parent = storage

	local hello = Instance.new("Script")
	hello.Name = "Hello"
	hello.Source = "print(\"hi\")"
	hello.Parent = shared

	local part = Instance.new("Part")
	part.Name = "Floor"
	part.Anchored = true
	part.Parent = storage

	local light = Instance.new("PointLight")
	light.Parent = part

	return { storage = storage, design = design, part = part, light = light }
end

Spec["Find filters descendants by class or predicate"] = function()
	local fixture: Fixture = makeFixture()
	local scripts: { Instance } = Query.Find(fixture.storage, "LuaSourceContainer")
	assert(#scripts == 2, `expected 2 scripts, got {#scripts}`)

	local namedFloor: { Instance } = Query.Find({ fixture.storage }, function(instance: Instance): boolean
		return instance.Name == "Floor"
	end)
	assert(#namedFloor == 1 and namedFloor[1] == fixture.part, "predicate filter missed the part")
	assert(#Query.Find(fixture.storage) == 5, "no filter should return every descendant")
end

Spec["Rows reads properties, computed fields and custom readers"] = function()
	local fixture: Fixture = makeFixture()
	local rows = Query.Rows({ fixture.design, fixture.part }, {
		"Name",
		"path",
		"lines",
		"Anchored",
		childCount = function(instance: Instance): any
			return #instance:GetChildren()
		end,
	})
	assert(rows[1].Name == "Design" and rows[1].path == "ReplicatedStorage.Design", "design row is wrong")
	assert(rows[1].lines == 6, `expected 6 lines, got {rows[1].lines}`)
	assert(rows[1].Anchored == nil, "a missing property should read as nil")
	assert(rows[2].Anchored == true and rows[2].lines == nil, "part row is wrong")
	assert(rows[2].childCount == 1, "custom reader was not used")
end

Spec["Rows rejects malformed fields"] = function()
	local fixture: Fixture = makeFixture()
	local ok: boolean = pcall(Query.Rows, { fixture.part }, { 5 })
	assert(not ok, "a non-string positional field should error")
	local okNamed: boolean = pcall(Query.Rows, { fixture.part }, { label = "Name" })
	assert(not okNamed, "a named field needs a function")
end

Spec["Count groups by class"] = function()
	local fixture: Fixture = makeFixture()
	local counts: { [string]: number } = Query.Count(Query.Find(fixture.storage))
	assert(counts.ModuleScript == 1 and counts.Script == 1 and counts.Folder == 1, "wrong class counts")
	assert(counts.Part == 1 and counts.PointLight == 1, "wrong class counts")
end

Spec["Grep returns numbered matches from a script or a string"] = function()
	local fixture: Fixture = makeFixture()
	local fromScript: { string } = Query.Grep(fixture.design, "^function Design%.")
	assert(#fromScript == 1 and fromScript[1] == "3: function Design.Build()", `got {fromScript[1]}`)
	local fromString: { string } = Query.Grep("a\nb\na", "a")
	assert(#fromString == 2 and fromString[2] == "3: a", "string grep is wrong")
	assert(not pcall(Query.Grep, "text", "[unclosed"), "a malformed pattern should error")
end

Spec["line counts follow the last line, not a trailing newline"] = function()
	local script = Instance.new("Script")
	local rowsFor = function(source: string): any
		script.Source = source
		return Query.Rows({ script }, { "lines" })[1].lines
	end
	assert(rowsFor("") == 0, "empty source has no lines")
	assert(rowsFor("one") == 1, "one line without newline")
	assert(rowsFor("one\n") == 1, "trailing newline does not add a line")
	assert(rowsFor("one\ntwo") == 2, "two lines")
end

return Spec
