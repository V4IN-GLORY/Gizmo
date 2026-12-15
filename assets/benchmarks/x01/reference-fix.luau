-- X01 reference fix (Edit mode). Applies the three fixes to an existing Bench_X01 setup. Errors if a patch target is missing.
local ServerScriptService = game:GetService("ServerScriptService")
local StarterGui = game:GetService("StarterGui")

local serverFolder = ServerScriptService:FindFirstChild("Bench_X01")
assert(serverFolder, "Bench_X01 not set up")
local combatModule = serverFolder:FindFirstChild("Combat") :: ModuleScript
local hud = StarterGui:FindFirstChild("Bench_X01_HUD") :: ScreenGui
assert(combatModule and hud, "Bench_X01 not set up")
local healthBarController = hud:FindFirstChild("HealthBarController") :: LocalScript

local function Patch(source: string, before: string, after: string): string
	local startIndex, endIndex = string.find(source, before, 1, true)
	assert(startIndex, `patch target not found: {before}`)
	return string.sub(source, 1, startIndex - 1) .. after .. string.sub(source, endIndex + 1)
end

local combatSource = combatModule.Source

-- bug 1: debounce per attacker+target instead of per attacker
combatSource = Patch(combatSource,
	"local lastHitAtByAttacker: { [Player]: number } = {}",
	"local lastHitAtByAttacker: { [Player]: { [Model]: number } } = {}")
combatSource = Patch(combatSource, [[
	local lastHitAt = lastHitAtByAttacker[attacker]
	if lastHitAt and now - lastHitAt < CONFIG.hitCooldown then return false end
	lastHitAtByAttacker[attacker] = now
]], [[
	local lastHitAtByTarget = lastHitAtByAttacker[attacker]
	if not lastHitAtByTarget then
		lastHitAtByTarget = setmetatable({}, { __mode = "k" }) :: any
		lastHitAtByAttacker[attacker] = lastHitAtByTarget
	end
	local lastHitAt = lastHitAtByTarget[targetCharacter]
	if lastHitAt and now - lastHitAt < CONFIG.hitCooldown then return false end
	lastHitAtByTarget[targetCharacter] = now
]])

-- bug 2: a target already at 0 health is dead, a second hit must not credit another kill
combatSource = Patch(combatSource,
	"if not targetCharacter:IsDescendantOf(workspace) then return false end",
	"if targetHumanoid.Health <= 0 then return false end")
combatModule.Source = combatSource

-- bug 3: rebind the bar to every new character's Humanoid
healthBarController.Source = [==[
--!strict
local Players = game:GetService("Players")

local localPlayer = Players.LocalPlayer
local healthBar = script.Parent:WaitForChild("HealthBar") :: Frame
local fill = healthBar:WaitForChild("Fill") :: Frame
local healthLabel = healthBar:WaitForChild("HealthLabel") :: TextLabel

local healthConnection: RBXScriptConnection? = nil

local function Render(humanoid: Humanoid, health: number)
	local healthFraction = math.clamp(health / humanoid.MaxHealth, 0, 1)
	fill.Size = UDim2.fromScale(healthFraction, 1)
	healthLabel.Text = `{math.ceil(health)} / {humanoid.MaxHealth}`
end

local function BindCharacter(character: Model)
	if healthConnection then
		healthConnection:Disconnect()
	end
	local humanoid = character:WaitForChild("Humanoid") :: Humanoid
	healthConnection = humanoid.HealthChanged:Connect(function(health: number)
		Render(humanoid, health)
	end)
	Render(humanoid, humanoid.Health)
end

localPlayer.CharacterAdded:Connect(BindCharacter)
local currentCharacter = localPlayer.Character
if currentCharacter then
	BindCharacter(currentCharacter)
end
]==]

return "Bench_X01 reference fix applied"
