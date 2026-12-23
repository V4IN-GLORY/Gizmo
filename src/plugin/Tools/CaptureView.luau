--!strict

-- Captures 1–6 angles of a 3D target (or the whole workspace) in Roblox Studio and stitches them
-- into a single compact contact sheet on the Gizmo server, cutting vision-token cost vs. separate
-- screenshots. Drives CurrentCamera on the plugin side. On Windows the server grabs Studio's window
-- via PrintWindow and crops to temporary 4x4 corner markers in CoreGui; elsewhere Studio takes the
-- screenshot itself and sends the pixels.

local AssetService = game:GetService("AssetService")
local CaptureService = game:GetService("CaptureService")
local CoreGui = game:GetService("CoreGui")
local EncodingService = game:GetService("EncodingService")
local HttpService = game:GetService("HttpService")
local RunService = game:GetService("RunService")
local Selection = game:GetService("Selection")

local Bridge = require(script.Parent.Parent.Bridge)
local Path = require(script.Parent.Parent.Path)

type AngleName = "iso" | "front" | "back" | "left" | "right" | "top" | "ne" | "nw"

local DEFAULT_ANGLES: { AngleName } = { "iso", "front", "left", "back" }

local ANGLE_DIRS: { [string]: Vector3 } = {
	iso = Vector3.new(-0.72, 0.58, 0.85).Unit,
	ne = Vector3.new(0.72, 0.58, 0.85).Unit,
	nw = Vector3.new(-0.72, 0.58, -0.85).Unit,
	front = Vector3.new(0, 0.18, 1).Unit,
	back = Vector3.new(0, 0.25, -1).Unit,
	left = Vector3.new(-1, 0.22, 0).Unit,
	right = Vector3.new(1, 0.22, 0).Unit,
	top = Vector3.new(0, 0.99, 0.12).Unit,
}

local FRAME_TIMEOUT = 5
-- Raw RGBA per message. Base64 adds a third, which stays well under the server's 8 MB limit.
local MAX_STRIP_BYTES = 3 * 1024 * 1024
local VIEW_FROZEN = "Studio's 3D view isn't drawing frames, so there is nothing to capture. Retrying won't help. "
	.. "Ask the user to click inside the 3D view, or to save and restart Studio if it stays frozen. run_luau checks still work."

local Tool = {}

Tool.Definition = {
	name = "capture_view",
	description = "Captures 1-6 3D viewport angles (preset directions around a target OR custom {name, pos, lookAt, fov?} cameras) and stitches them into ONE high-res labeled JPEG contact sheet (default 2048px, up to 8000px). Restores camera and selection afterwards. Studio must not be minimized.",
	inputSchema = {
		type = "object",
		properties = {
			target = {
				type = "string",
				description = "Optional dotted path to a Model, BasePart, or Folder (defaults to Workspace).",
			},
			angles = {
				type = "array",
				description = 'Preset angles around target (default ["iso","front","left","back"]). Options: iso, front, back, left, right, top, ne, nw.',
				items = {
					type = "string",
					enum = { "iso", "front", "back", "left", "right", "top", "ne", "nw" },
				},
			},
			cameras = {
				type = "array",
				description = "Optional custom camera shots (max 6): [{name, pos:[x,y,z], lookAt:[x,y,z], fov?}]. Overrides preset angles; works for interiors and close-ups.",
				items = {
					type = "object",
					properties = {
						name = { type = "string" },
						pos = { type = "array", items = { type = "number" } },
						lookAt = { type = "array", items = { type = "number" } },
						fov = { type = "number" },
					},
					required = { "name", "pos", "lookAt" },
				},
			},
			maxSide = {
				type = "integer",
				description = "Max width of the stitched contact sheet in pixels (default 2048, max 8000; never upscales beyond native viewport capture).",
				minimum = 384,
				maximum = 8000,
			},
			name = {
				type = "string",
				description = "Optional file name (letters, digits, underscore, hyphen).",
			},
		},
	},
	example = 'gizmo.capture_view({cameras: [{name: "front", pos: [0,120,300], lookAt: [0,80,0]}], maxSide: 2048})',
	tags = { title = "Capture 3D Contact Sheet", readOnly = true },
	timeoutMs = 60000,
}

local function computeBounds(target: Instance): (Vector3, Vector3)
	if target:IsA("Model") then
		local cf, size = target:GetBoundingBox()
		return cf.Position, size
	end
	if target:IsA("BasePart") then
		return target.Position, target.Size
	end

	local minV = Vector3.new(math.huge, math.huge, math.huge)
	local maxV = Vector3.new(-math.huge, -math.huge, -math.huge)
	local found = false
	for _, d in target:GetDescendants() do
		if d:IsA("BasePart") and d.Name ~= "Baseplate" and d.Name ~= "Terrain" then
			found = true
			local p = d.Position
			local half = d.Size * 0.5
			minV = Vector3.new(math.min(minV.X, p.X - half.X), math.min(minV.Y, p.Y - half.Y), math.min(minV.Z, p.Z - half.Z))
			maxV = Vector3.new(math.max(maxV.X, p.X + half.X), math.max(maxV.Y, p.Y + half.Y), math.max(maxV.Z, p.Z + half.Z))
		end
	end
	if not found then
		return Vector3.zero, Vector3.new(40, 40, 40)
	end
	return (minV + maxV) * 0.5, maxV - minV
end

local function createCornerMarkers(): ScreenGui
	local gui = Instance.new("ScreenGui")
	gui.Name = "__GIZMO_ViewMarkers"
	gui.IgnoreGuiInset = true
	gui.DisplayOrder = 999999
	gui.Archivable = false

	local corners = {
		{ pos = UDim2.fromScale(0, 0), anchor = Vector2.new(0, 0), color = Color3.fromRGB(255, 0, 255) },
		{ pos = UDim2.fromScale(1, 0), anchor = Vector2.new(1, 0), color = Color3.fromRGB(0, 255, 255) },
		{ pos = UDim2.fromScale(0, 1), anchor = Vector2.new(0, 1), color = Color3.fromRGB(0, 255, 255) },
		{ pos = UDim2.fromScale(1, 1), anchor = Vector2.new(1, 1), color = Color3.fromRGB(255, 0, 255) },
	}
	for _, spec in corners do
		local frame = Instance.new("Frame")
		frame.Size = UDim2.fromOffset(4, 4)
		frame.Position = spec.pos
		frame.AnchorPoint = spec.anchor
		frame.BorderSizePixel = 0
		frame.BackgroundColor3 = spec.color
		frame.Parent = gui
	end
	gui.Parent = CoreGui
	return gui
end

-- RenderStepped never fires while the view is frozen, so the deadline runs on Heartbeat, which does.
local function framesDrawn(count: number): boolean
	local drawn: number = 0
	local connection: RBXScriptConnection = RunService.RenderStepped:Connect(function(): ()
		drawn += 1
	end)
	local startedAt: number = os.clock()
	while drawn < count and os.clock() - startedAt < FRAME_TIMEOUT do
		RunService.Heartbeat:Wait()
	end
	connection:Disconnect()
	return drawn >= count
end

-- Sends the viewport as Studio itself sees it, top to bottom. The outcome matches a window grab's:
-- "ok:<path>", or what went wrong.
local function postPixels(batchId: string, angle: string): (boolean, string)
	local contentId: string? = nil
	CaptureService:CaptureScreenshot(function(id: string): ()
		contentId = id
	end)
	local startedAt: number = os.clock()
	while not contentId and os.clock() - startedAt < FRAME_TIMEOUT do
		RunService.Heartbeat:Wait()
	end
	if not contentId then
		return false, VIEW_FROZEN
	end

	local loaded, image = pcall(function(): EditableImage
		return AssetService:CreateEditableImageAsync(Content.fromUri(contentId :: string))
	end)
	if not loaded then
		return false, `couldn't read the screenshot: {image}`
	end

	local size = image.Size
	local stripRows = math.max(1, MAX_STRIP_BYTES // (size.X * 4))
	local sent, okPost, outcome = pcall(function(): (boolean, string)
		local ok, reply = false, "empty screenshot"
		for row = 0, size.Y - 1, stripRows do
			local rows = math.min(stripRows, size.Y - row)
			local pixels = image:ReadPixelsBuffer(Vector2.new(0, row), Vector2.new(size.X, rows))
			ok, reply = Bridge.Post({
				kind = "capture_frame",
				batchId = batchId,
				angle = angle,
				width = size.X,
				height = size.Y,
				row = row,
				pixels = buffer.tostring(EncodingService:Base64Encode(pixels)),
			})
			if not ok or reply ~= "more" then
				break
			end
		end
		return ok, reply
	end)
	image:Destroy()
	if not sent then
		return false, tostring(okPost)
	end
	return okPost, outcome
end

type CameraSpec = {
	name: string,
	pos: { number },
	lookAt: { number },
	fov: number?,
}

type ShotPlan = {
	name: string,
	pos: Vector3,
	lookAt: Vector3,
	fov: number?,
}

local function toVec3(raw: any): Vector3?
	if type(raw) ~= "table" then
		return nil
	end
	local x = tonumber(raw[1] or raw.x or raw.X)
	local y = tonumber(raw[2] or raw.y or raw.Y)
	local z = tonumber(raw[3] or raw.z or raw.Z)
	if not x or not y or not z then
		return nil
	end
	return Vector3.new(x, y, z)
end

function Tool.Run(arguments: { target: string?, angles: { string }?, cameras: { CameraSpec }?, maxSide: number?, name: string? }): { [string]: any }
	local camera = workspace.CurrentCamera
	if not camera then
		return { content = { { type = "text", text = "No CurrentCamera in Workspace." } }, isError = true }
	end

	local target: Instance = workspace
	if type(arguments.target) == "string" and arguments.target ~= "" then
		local resolved, problem = Path.Resolve(arguments.target)
		if not resolved then
			return { content = { { type = "text", text = problem or `Could not resolve "{arguments.target}"` } }, isError = true }
		end
		target = resolved
	end

	local center, size = computeBounds(target)
	local shots: { ShotPlan } = {}

	if type(arguments.cameras) == "table" and #arguments.cameras > 0 then
		for index, spec in arguments.cameras do
			if #shots >= 6 then
				break
			end
			if type(spec) == "table" then
				local pos = toVec3(spec.pos)
				local lookAt = toVec3(spec.lookAt)
				if pos and lookAt and (pos - lookAt).Magnitude > 0.01 then
					local shotName = if type(spec.name) == "string" and spec.name ~= "" then spec.name else `cam_{index}`
					local fov = if type(spec.fov) == "number" then math.clamp(spec.fov, 20, 110) else nil
					table.insert(shots, { name = shotName, pos = pos, lookAt = lookAt, fov = fov })
				end
			end
		end
		if #shots == 0 then
			return { content = { { type = "text", text = "capture_view: cameras array had no valid {name, pos, lookAt} entries." } }, isError = true }
		end
	else
		local angles: { string } = {}
		if type(arguments.angles) == "table" and #arguments.angles > 0 then
			for _, a in arguments.angles do
				if #angles >= 6 then
					break
				end
				if type(a) == "string" and ANGLE_DIRS[a] then
					table.insert(angles, a)
				end
			end
		end
		if #angles == 0 then
			angles = table.clone(DEFAULT_ANGLES)
		end

		local radius = math.max(size.Magnitude * 0.5, 4)
		local fovRad = math.rad(math.clamp(camera.FieldOfView, 20, 100))
		local distance = (radius / math.sin(fovRad * 0.5)) * 1.15
		for _, angleName in angles do
			local dir = ANGLE_DIRS[angleName]
			table.insert(shots, { name = angleName, pos = center + dir * distance, lookAt = center, fov = nil })
		end
	end

	if not framesDrawn(1) then
		return { content = { { type = "text", text = VIEW_FROZEN } }, isError = true }
	end

	local savedCFrame = camera.CFrame
	local savedType = camera.CameraType
	local savedFov = camera.FieldOfView
	local savedSelection = Selection:Get()
	local batchId = string.gsub(HttpService:GenerateGUID(false), "-", ""):sub(1, 12)
	-- A server from before this question existed doesn't say "pixels", and gets the window grab it expects.
	local okMethod, method = Bridge.Post({ kind = "capture_method" })
	local sendsPixels = okMethod and method == "pixels"
	local markers = if sendsPixels then nil else createCornerMarkers()
	local errors: { string } = {}
	local capturedAngles: { string } = {}

	local okRun, runErr = pcall(function()
		Selection:Set({})
		camera.CameraType = Enum.CameraType.Scriptable
		for _, shot in shots do
			camera.FieldOfView = shot.fov or savedFov
			camera.CFrame = CFrame.lookAt(shot.pos, shot.lookAt)
			camera.Focus = CFrame.new(shot.lookAt)
			if not framesDrawn(2) then error(VIEW_FROZEN, 0) end
			local okPost, outcome
			if sendsPixels then
				okPost, outcome = postPixels(batchId, shot.name)
			else
				okPost, outcome = Bridge.Post({
					kind = "capture_frame",
					batchId = batchId,
					angle = shot.name,
					placeName = game.Name,
				})
			end
			if okPost and string.sub(outcome, 1, 3) == "ok:" then
				table.insert(capturedAngles, shot.name)
			else
				table.insert(errors, `{shot.name}: {outcome}`)
			end
		end
	end)

	pcall(function()
		if markers then
			markers:Destroy()
		end
	end)
	camera.FieldOfView = savedFov
	camera.CameraType = savedType
	camera.CFrame = savedCFrame
	pcall(function()
		Selection:Set(savedSelection)
	end)

	if not okRun then
		return { content = { { type = "text", text = `capture_view failed: {runErr}` } }, isError = true }
	end
	if #capturedAngles == 0 then
		return {
			content = { { type = "text", text = `capture_view captured 0 frames: {table.concat(errors, "; ")}` } },
			isError = true,
		}
	end

	local summary = `Captured {#capturedAngles} view(s) ({table.concat(capturedAngles, ", ")}) of {target:GetFullName()} (size {math.floor(size.X)}x{math.floor(size.Y)}x{math.floor(size.Z)}).`
	if #errors > 0 then
		summary ..= ` Errors: {table.concat(errors, "; ")}`
	end

	return {
		content = { { type = "text", text = summary } },
		postProcess = {
			kind = "view",
			batchId = batchId,
			angles = capturedAngles,
			maxSide = arguments.maxSide or 2048,
			name = arguments.name,
		},
	}
end

return Tool
