--!strict

-- Makes a test client behave like a player for a while, so a profile taken meanwhile has real
-- movement, animation, replication and remote traffic in it -- and with several clients doing
-- it at once, the per-player loops that only blow up at eight players show up at eight players.
--
-- Wander is client-side only: it drives `input`, the timeline's real input path, and fires
-- remotes the way the game's own UI would. Ready works on either side: it waits until the
-- character is fully loaded, so a capture starts from the game's real idle state.

local Load = {}

export type RemoteSpec = { remote: Instance, args: { any }?, perSecond: number? }

export type Options = {
	-- Seconds to keep going. Defaults to 5.
	seconds: number?,
	-- Remotes to fire while wandering, each with the arguments to send and how often per second.
	remotes: { RemoteSpec }?,
	-- Chance per step of a jump. Defaults to 0.15.
	jump: number?,
	-- Seed, so eight clients don't all walk the same line. Defaults to the peer index if the
	-- caller passes it, else time.
	seed: number?,
}

export type ReadyOptions = {
	-- Wait for the game's own GizmoServerReady / GizmoClientReady attributes. Only pass true when
	-- the game sets them; otherwise readiness is guessed from the character settling.
	marker: boolean?,
	-- Seconds before giving up. Defaults to 30.
	timeout: number?,
	-- Server side: whose character. Defaults to the first player.
	player: Player?,
}

local MOVE_KEYS = { "W", "A", "S", "D" }
-- Set by the game on its Player: the server at the end of its per-player setup, the client once
-- every controller has started. A client's own attribute doesn't replicate; each side reads its own.
local SERVER_MARKER = "GizmoServerReady"
local CLIENT_MARKER = "GizmoClientReady"
-- Without markers, ready means nothing was added to the character (or PlayerGui) for this long.
local SETTLE_SECONDS = 1.5

-- Yields until the character is fully loaded, custom setup included. Returns how that was decided
-- ("marker", "settled" or "timeout") and the seconds it took.
function Load.Ready(options: ReadyOptions?): (string, number)
	local settings: ReadyOptions = options or {}
	local Players = game:GetService("Players")
	local localPlayer = Players.LocalPlayer
	local started = os.clock()
	local deadline = started + (settings.timeout or 30)

	local player = settings.player or localPlayer or Players:GetPlayers()[1]
	while not (player and player.Character) and os.clock() < deadline do
		task.wait(0.1)
		player = player or Players:GetPlayers()[1]
	end
	if not (player and player.Character) then
		return "timeout", os.clock() - started
	end

	if settings.marker then
		while os.clock() < deadline do
			if player:GetAttribute(SERVER_MARKER) and (not localPlayer or player:GetAttribute(CLIENT_MARKER)) then
				return "marker", os.clock() - started
			end
			task.wait(0.1)
		end
		return "timeout", os.clock() - started
	end

	local lastChange = os.clock()
	local function changed()
		lastChange = os.clock()
	end
	local watched = { (player.Character :: Model).DescendantAdded:Connect(changed) }
	local playerGui = if localPlayer then player:FindFirstChildOfClass("PlayerGui") else nil
	if playerGui then
		table.insert(watched, playerGui.DescendantAdded:Connect(changed))
	end
	while os.clock() < deadline and not (player:HasAppearanceLoaded() and os.clock() - lastChange >= SETTLE_SECONDS) do
		task.wait(0.1)
	end
	for _, connection in watched do
		connection:Disconnect()
	end
	return if os.clock() < deadline then "settled" else "timeout", os.clock() - started
end

-- Walks, turns, jumps and fires remotes until `seconds` are up. `input` is the timeline's input
-- object for this client event. Returns how many steps and remote calls were made.
function Load.Wander(input: any, options: Options?): { steps: number, remoteCalls: number }
	local settings: Options = options or {}
	local random = Random.new(settings.seed or math.floor(os.clock() * 1000))
	local deadline = os.clock() + (settings.seconds or 5)
	local jumpChance = settings.jump or 0.15
	local remotes: { RemoteSpec } = settings.remotes or {}
	local nextFire: { number } = {}
	for index in remotes do
		nextFire[index] = 0
	end

	local steps, remoteCalls = 0, 0
	local held: string? = nil
	while os.clock() < deadline do
		local key = MOVE_KEYS[random:NextInteger(1, #MOVE_KEYS)]
		if held then
			input:Release(held)
		end
		input:Hold(key)
		held = key
		if random:NextNumber() < jumpChance then
			input:Tap("Space", 0.05)
		end
		steps += 1

		local now = os.clock()
		for index, spec in remotes do
			if now < nextFire[index] then
				continue
			end
			nextFire[index] = now + 1 / (spec.perSecond or 2)
			local remote: any = spec.remote
			local args = spec.args or {}
			local ok = pcall(function()
				if remote:IsA("RemoteEvent") or remote:IsA("UnreliableRemoteEvent") then
					remote:FireServer(table.unpack(args))
				elseif remote:IsA("RemoteFunction") then
					remote:InvokeServer(table.unpack(args))
				end
			end)
			if ok then
				remoteCalls += 1
			end
		end

		task.wait(random:NextNumber(0.2, 0.7))
	end
	if held then
		input:Release(held)
	end
	return { steps = steps, remoteCalls = remoteCalls }
end

return Load
