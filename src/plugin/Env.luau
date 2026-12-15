--!strict

-- What a snippet sees as `gizmo`. Built once and handed to every snippet and every timeline event,
-- so they all have the same vocabulary whichever DataModel they happen to be running in.

local Bridge = require(script.Parent.Bridge)
local Libs = require(script.Parent.Exec.Libs)
local Query = require(script.Parent.Lib.Query)
local Scene = require(script.Parent.Lib.Scene)

local state: { [string]: any } = {}

local Env: { [string]: any } = {
	Bench = require(script.Parent.Lib.Bench),
	Canvas = require(script.Parent.Lib.Canvas),
	Equiv = require(script.Parent.Lib.Equiv),
	Exploit = require(script.Parent.Lib.Exploit),
	Instrument = require(script.Parent.Lib.Instrument),
	Lint = require(script.Parent.Lib.Lint),
	Load = require(script.Parent.Lib.Load),
	Profile = require(script.Parent.Lib.Profile),
	Remotes = require(script.Parent.Lib.Remotes),
	Scene = Scene,
	Style = require(script.Parent.Lib.Style),
	Serialize = require(script.Parent.Exec.Serialize),
	Game = require(script.Parent.Exec.GameVm),
	Find = Query.Find,
	Rows = Query.Rows,
	Count = Query.Count,
	Grep = Query.Grep,
	state = state,
	lib = Libs.Table,
}

function Env.reset()
	table.clear(state)
	Libs.Reset()
end

-- General 1-line Instance builder: sets properties first, Parent last.
function Env.Make(className: string, props: { [string]: any }?, parent: Instance?): Instance
	local inst: any = Instance.new(className)
	local targetParent: Instance? = parent
	if props then
		for key, value in props do
			if key == "Parent" then
				targetParent = value
			else
				inst[key] = value
			end
		end
	end
	if targetParent then
		inst.Parent = targetParent
	end
	return inst
end

function Env.Render(canvas: any, name: string?, options: { upload: boolean?, groupId: number? }?): (boolean, string)
	local serverUpload = false
	if options and options.upload then
		if type(canvas) ~= "table" or not canvas.Upload then
			return false, "upload needs a Canvas, not a recording"
		end
		-- Studio's own upload when it's enabled and the user owns it; otherwise the server does
		-- it over Open Cloud.
		serverUpload = options.groupId ~= nil or canvas:Upload(name or "gizmo-canvas") == nil
	end
	local recording = if type(canvas) == "table" and canvas.Recording then canvas:Recording() else canvas
	if type(recording) ~= "table" then
		return false, "Render wants a Canvas, or the table its Recording() gave you"
	end
	recording.name = name
	if serverUpload then
		recording.upload = true
		recording.groupId = options and options.groupId
		local ok, userId = pcall(function()
			return game:GetService("StudioService"):GetUserId()
		end)
		recording.userId = if ok then userId else nil
	end
	return Bridge.Post(recording)
end

function Env.Tool(name: string, arguments: { [string]: any }?): (boolean, string)
	local reached, result = Bridge.Invoke(name, arguments, 120)
	if not reached then
		return false, tostring(result)
	end

	local parts = {}
	for _, item in result.content or {} do
		if type(item.text) == "string" then
			table.insert(parts, item.text)
		end
	end
	return result.isError ~= true, table.concat(parts, "\n")
end

-- Built once at load: protects built-ins from accidental overwrite (`gizmo.Find = nil`).
Env.Proxy = setmetatable({}, {
	__index = Env,
	__newindex = function(_: any, key: any)
		error(`gizmo.{tostring(key)} is built in; use gizmo.state.{tostring(key)}`, 2)
	end,
})

return Env
