-- score = bytes the server sends per player per second while PLAYER_COUNT players play; lower is better
-- edit the PLAY section to drive whatever the game's busy moment is
local PLAYER_COUNT = 4
local WARMUP_SECONDS = 3
local MEASURE_SECONDS = 10

local players = {}
for playerIndex = 1, PLAYER_COUNT do
	players[playerIndex] = session.spawn(`Bench{playerIndex}`, 9000 + playerIndex)
end
session.step(WARMUP_SECONDS)

local function totalBytesToClients(): number
	local total = 0
	for _, client in session.stats().clients do
		total += client.link.sent_bytes
	end
	return total
end

local bytesBefore = totalBytesToClients()
local errorsBefore = #server.logs({ "error" })

-- PLAY: keep everyone moving so the measured window looks like a real round
for _, player in players do
	player:move({ 1, 0, 0 }, MEASURE_SECONDS)
end
session.step(MEASURE_SECONDS)

local bytesPerPlayerSecond = (totalBytesToClients() - bytesBefore) / PLAYER_COUNT / MEASURE_SECONDS
local newErrors = #server.logs({ "error" }) - errorsBefore
local serverStats = session.stats().server
print(
	`\{"score": {bytesPerPlayerSecond}, "valid": {newErrors == 0}, "reason": "{newErrors} new server errors", "metrics": \{"remote_events_out": {serverStats.remote_events_out}, "property_updates": {serverStats.property_updates}, "instances_replicated": {serverStats.instances_replicated}}}`
)
