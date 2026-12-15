// X01 hidden checker. Pass this whole file as `code` to mcp__gizmo__execute (Gizmo Code Mode).
// Runs one 3-player run_timeline; touches nothing outside the playtest. Returns one JSON object.
const SERVER_PRELUDE = `
local Players = game:GetService("Players")
local function CharacterOf(playerName)
	local player = Players:FindFirstChild(playerName)
	return player and player.Character
end
local function HealthOf(playerName)
	local character = CharacterOf(playerName)
	local humanoid = character and character:FindFirstChildOfClass("Humanoid")
	return humanoid and humanoid.Health
end
local function KillsOf(playerName)
	local player = Players:FindFirstChild(playerName)
	local leaderstats = player and player:FindFirstChild("leaderstats")
	local kills = leaderstats and leaderstats:FindFirstChild("Kills")
	return kills and kills.Value
end
local function Pin(character, position)
	for _, child in character:GetChildren() do
		if child:IsA("ForceField") then child:Destroy() end
	end
	local regenScript = character:FindFirstChild("Health")
	if regenScript and regenScript:IsA("Script") then regenScript:Destroy() end
	local root = character:WaitForChild("HumanoidRootPart", 10)
	root.Anchored = true
	character:PivotTo(CFrame.new(position))
end
local POSITIONS = { A = Vector3.new(0, 1000, 0), B = Vector3.new(4, 1000, 0), C = Vector3.new(-4, 1000, 0) }
`;

const CLIENT_PRELUDE = `
local Players = game:GetService("Players")
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local swingRemote = ReplicatedStorage:WaitForChild("Bench_X01"):WaitForChild("SwingRemote")
local function CharacterOf(playerName)
	local player = Players:FindFirstChild(playerName)
	return player and player.Character
end
local function SwingAt(names)
	local targets = {}
	for _, name in names do
		local character = CharacterOf(name)
		if character then table.insert(targets, character) end
	end
	swingRemote:FireServer(targets)
end
local function WaitForServerTime(serverTime)
	while workspace:GetServerTimeNow() < serverTime do
		game:GetService("RunService").Heartbeat:Wait()
	end
end
local function ReadHud()
	local playerGui = Players.LocalPlayer:WaitForChild("PlayerGui")
	local hud = playerGui:WaitForChild("Bench_X01_HUD", 5)
	if not hud then return nil end
	local fill = hud:FindFirstChild("Fill", true)
	local label = hud:FindFirstChild("HealthLabel", true)
	return { scale = fill and math.floor(fill.Size.X.Scale * 1000 + 0.5) / 1000, text = label and label.Text }
end
`;

const events = [
  { at: 0, context: 'client', player: 1, code: `ctx.name1 = game:GetService("Players").LocalPlayer.Name` },
  { at: 0, context: 'client', player: 2, code: `ctx.name2 = game:GetService("Players").LocalPlayer.Name` },
  { at: 0, context: 'client', player: 3, code: `ctx.name3 = game:GetService("Players").LocalPlayer.Name` },
  {
    at: 0, context: 'server', blocking: true, code: SERVER_PRELUDE + `
local names = { A = ctx:Await("name1", 30), B = ctx:Await("name2", 30), C = ctx:Await("name3", 30) }
local deadline = os.clock() + 30
for role, name in names do
	local player = Players:WaitForChild(name, 30)
	while not (player.Character and player.Character:FindFirstChild("HumanoidRootPart") and player:FindFirstChild("leaderstats")) do
		if os.clock() > deadline then error("player " .. name .. " never got a character/leaderstats") end
		task.wait(0.1)
	end
	Pin(player.Character, POSITIONS[role])
end
ctx.roles = names
ctx.playerCount = #Players:GetPlayers()
ctx.serverUptime = math.floor(time())
task.wait(1)
ctx.setupDone = true` },
  {
    at: 0.2, context: 'client', player: 1, code: CLIENT_PRELUDE + `
if ctx:Await("setupDone", 40) == nil then return end
local roles = ctx.roles
SwingAt({ roles.B, roles.C })
task.wait(0.15)
SwingAt({ roles.B })
ctx.reswingSent = true
task.wait(0.9)
SwingAt({ roles.B })
ctx.lateSent = true
local killAt = ctx:Await("killAt", 20)
if killAt == nil then return end
WaitForServerTime(killAt)
SwingAt({ roles.C })
ctx.killSentA = true
if ctx:Await("respawned", 30) == nil then return end
SwingAt({ roles.C })
ctx.respawnHitSent = true` },
  {
    at: 0.2, context: 'client', player: 2, code: CLIENT_PRELUDE + `
if ctx:Await("setupDone", 40) == nil then return end
local roles = ctx.roles
local killAt = ctx:Await("killAt", 30)
if killAt == nil then return end
WaitForServerTime(killAt)
SwingAt({ roles.C })
ctx.killSentB = true` },
  {
    at: 0.2, context: 'client', player: 3, code: CLIENT_PRELUDE + `
if ctx:Await("reswingSent", 40) == nil then return end
task.wait(0.4)
ctx.hudBeforeDeath = ReadHud()
if ctx:Await("respawnChecked", 40) == nil then return end
task.wait(0.4)
ctx.hudAfterRespawn = ReadHud()
ctx.hudDone = true` },
  {
    at: 0.2, context: 'server', code: SERVER_PRELUDE + `
if ctx:Await("reswingSent", 40) == nil then return end
local roles = ctx.roles
task.wait(0.3)
ctx.afterReswing = { B = HealthOf(roles.B), C = HealthOf(roles.C) }
if ctx:Await("lateSent", 10) == nil then return end
task.wait(0.3)
ctx.afterLate = { B = HealthOf(roles.B), C = HealthOf(roles.C) }

local killsBefore = { A = KillsOf(roles.A), B = KillsOf(roles.B), C = KillsOf(roles.C) }
local victimHumanoid = CharacterOf(roles.C):FindFirstChildOfClass("Humanoid")
victimHumanoid.Health = 10
task.wait(0.4)
ctx.killAt = workspace:GetServerTimeNow() + 0.6
ctx:Await("killSentA", 10)
ctx:Await("killSentB", 10)
task.wait(0.6)
ctx.kill = {
	deltaA = KillsOf(roles.A) - killsBefore.A,
	deltaB = KillsOf(roles.B) - killsBefore.B,
	victimHealth = victimHumanoid.Health,
}

local victimPlayer = Players:FindFirstChild(roles.C)
victimPlayer:LoadCharacter()
local newCharacter = victimPlayer.Character
newCharacter:WaitForChild("Humanoid", 10)
Pin(newCharacter, POSITIONS.C)
task.wait(1.5)
ctx.respawned = true
if ctx:Await("respawnHitSent", 10) == nil then return end
task.wait(0.4)
ctx.respawnHealth = HealthOf(roles.C)
ctx.respawnChecked = true` },
  {
    at: 0.2, context: 'server', code: `
ctx:Await("setupDone", 40)
ctx:Await("hudDone", 40)
local function Number(value)
	if type(value) ~= "number" then return "nil" end
	return string.format("%.3f", value)
end
local afterReswing = ctx.afterReswing or {}
local afterLate = ctx.afterLate or {}
local kill = ctx.kill or {}
local hudBefore = ctx.hudBeforeDeath or {}
local hudAfter = ctx.hudAfterRespawn or {}
ctx.checkerResult = table.concat({
	"players=" .. Number(ctx.playerCount),
	"uptime=" .. Number(ctx.serverUptime),
	"reswingB=" .. Number(afterReswing.B),
	"reswingC=" .. Number(afterReswing.C),
	"lateB=" .. Number(afterLate.B),
	"lateC=" .. Number(afterLate.C),
	"killA=" .. Number(kill.deltaA),
	"killB=" .. Number(kill.deltaB),
	"victimHealth=" .. Number(kill.victimHealth),
	"hudBefore=" .. Number(hudBefore.scale),
	"respawnHealth=" .. Number(ctx.respawnHealth),
	"hudAfter=" .. Number(hudAfter.scale),
}, ";")
task.delay(1, function()
	pcall(function() game:GetService("StudioTestService"):EndTest("Bench_X01 check done") end)
end)` },
];

// gizmo's multiplayer stop doesn't end the test server, so a stale one (old scripts, old state) can be
// reused. End whatever is there first, so the real run boots fresh with the current scripts.
const ENDTEST_EVENT = { at: 0, context: 'server', code: `task.delay(0.3, function() pcall(function() game:GetService("StudioTestService"):EndTest("Bench_X01 preflight") end) end)` };
// ending the test closes every peer connection, so run_timeline reports FAIL and throws; the text is in the error.
const runTimeline = async (payload) => {
  try {
    const result = await gizmo.run_timeline(payload);
    return result.text ?? '';
  } catch (error) {
    return String(error?.message ?? error);
  }
};
await runTimeline({ players: 3, duration: 0.5, events: [ENDTEST_EVENT] });

const timelineText = await runTimeline({ players: 3, duration: 14, events });
const resultMatch = timelineText.match(/checkerResult = "([^"]*)"/);
const measured = {};
if (resultMatch) {
  for (const pair of resultMatch[1].split(';')) {
    const [key, value] = pair.split('=');
    measured[key] = value === 'nil' ? null : Number(value);
  }
}

const approx = (value, expected) => typeof value === 'number' && Math.abs(value - expected) < 0.01;
const threePlayers = measured.players === 3 && measured.uptime < 60;

const bug1Fixed = threePlayers && approx(measured.reswingB, 75) && approx(measured.reswingC, 75) && approx(measured.lateB, 50);
const bug2Fixed = threePlayers && approx(measured.victimHealth, 0) && (measured.killA + measured.killB) === 1;
const bug3Fixed = threePlayers && approx(measured.respawnHealth, 75) && approx(measured.hudAfter, 0.75);
const passed = [bug1Fixed, bug2Fixed, bug3Fixed].filter(Boolean).length;

const details = { ...measured };
if (!resultMatch || !threePlayers) details.timeline = timelineText.slice(0, 2500);
return { bug1Fixed, bug2Fixed, bug3Fixed, score: `${passed}/3`, details };
