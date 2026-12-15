-- X01 fixture setup (Edit mode). Idempotent: removes any previous Bench_X01 instances, then builds the game.
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local ServerScriptService = game:GetService("ServerScriptService")
local StarterGui = game:GetService("StarterGui")
local StarterPlayer = game:GetService("StarterPlayer")
local StarterPlayerScripts = StarterPlayer:FindFirstChildOfClass("StarterPlayerScripts") :: StarterPlayerScripts

for _, container in { ReplicatedStorage, ServerScriptService, StarterGui, StarterPlayerScripts } do
	for _, child in container:GetChildren() do
		if string.sub(child.Name, 1, 9) == "Bench_X01" then
			child:Destroy()
		end
	end
end

local COMBAT_SOURCE = [==[
--!strict
local Combat = {}

export type CombatConfig = {
	damage: number;
	hitCooldown: number;
	swingRange: number;
}

local CONFIG: CombatConfig = table.freeze({
	damage = 25;
	hitCooldown = 0.5;
	swingRange = 12;
})
Combat.CONFIG = CONFIG

local lastHitAtByAttacker: { [Player]: number } = {}

local function GetRoot(character: Model): BasePart?
	local root = character:FindFirstChild("HumanoidRootPart") :: BasePart?
	return root
end

local function AwardKill(attacker: Player)
	local leaderstats = attacker:FindFirstChild("leaderstats")
	if not leaderstats then return end
	local kills = leaderstats:FindFirstChild("Kills") :: IntValue?
	if not kills then return end
	kills.Value += 1
end

function Combat.ApplyHit(attacker: Player, targetCharacter: Model): boolean
	local attackerCharacter = attacker.Character
	if not attackerCharacter then return false end
	if targetCharacter == attackerCharacter then return false end
	local targetHumanoid = targetCharacter:FindFirstChildOfClass("Humanoid")
	if not targetHumanoid then return false end
	if not targetCharacter:IsDescendantOf(workspace) then return false end

	local attackerRoot = GetRoot(attackerCharacter)
	local targetRoot = GetRoot(targetCharacter)
	if not attackerRoot then return false end
	if not targetRoot then return false end
	local distance = (targetRoot.Position - attackerRoot.Position).Magnitude
	if distance > CONFIG.swingRange then return false end

	local now = os.clock()
	local lastHitAt = lastHitAtByAttacker[attacker]
	if lastHitAt and now - lastHitAt < CONFIG.hitCooldown then return false end
	lastHitAtByAttacker[attacker] = now

	targetHumanoid:TakeDamage(CONFIG.damage)
	if targetHumanoid.Health <= 0 then
		AwardKill(attacker)
	end
	return true
end

function Combat.Swing(attacker: Player, targetCharacters: { Model }): number
	local hitCount = 0
	for _, targetCharacter in targetCharacters do
		if Combat.ApplyHit(attacker, targetCharacter) then
			hitCount += 1
		end
	end
	return hitCount
end

function Combat.ClearPlayer(player: Player)
	lastHitAtByAttacker[player] = nil
end

return Combat
]==]

local COMBAT_SERVER_SOURCE = [==[
--!strict
local Players = game:GetService("Players")
local ReplicatedStorage = game:GetService("ReplicatedStorage")

local Combat = require(script.Parent:WaitForChild("Combat"))

local remotesFolder = ReplicatedStorage:WaitForChild("Bench_X01") :: Folder
local swingRemote = remotesFolder:WaitForChild("SwingRemote") :: RemoteEvent

local MAX_TARGETS_PER_SWING = 4

local function CreateLeaderstats(player: Player)
	local leaderstats = Instance.new("Folder")
	leaderstats.Name = "leaderstats"
	local kills = Instance.new("IntValue")
	kills.Name = "Kills"
	kills.Value = 0
	kills.Parent = leaderstats
	leaderstats.Parent = player
end

local function OnSwing(player: Player, targetList: unknown)
	if typeof(targetList) ~= "table" then return end
	local targetCharacters: { Model } = {}
	for _, candidate in targetList :: { any } do
		if #targetCharacters >= MAX_TARGETS_PER_SWING then break end
		if typeof(candidate) ~= "Instance" then continue end
		if not candidate:IsA("Model") then continue end
		table.insert(targetCharacters, candidate)
	end
	Combat.Swing(player, targetCharacters)
end

Players.PlayerAdded:Connect(CreateLeaderstats)
for _, player in Players:GetPlayers() do
	CreateLeaderstats(player)
end
Players.PlayerRemoving:Connect(Combat.ClearPlayer)
swingRemote.OnServerEvent:Connect(OnSwing)
]==]

local SWORD_CLIENT_SOURCE = [==[
--!strict
local Players = game:GetService("Players")
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local UserInputService = game:GetService("UserInputService")

local remotesFolder = ReplicatedStorage:WaitForChild("Bench_X01") :: Folder
local swingRemote = remotesFolder:WaitForChild("SwingRemote") :: RemoteEvent
local localPlayer = Players.LocalPlayer

local SWING_BOX = {
	reach = 8;
	width = 10;
	height = 6;
}

local function FindTargetsInFront(character: Model): { Model }
	local root = character:FindFirstChild("HumanoidRootPart") :: BasePart?
	if not root then return {} end
	local overlapParams = OverlapParams.new()
	overlapParams.FilterType = Enum.RaycastFilterType.Exclude
	overlapParams.FilterDescendantsInstances = { character }
	local boxCFrame = root.CFrame * CFrame.new(0, 0, -SWING_BOX.reach / 2)
	local boxSize = Vector3.new(SWING_BOX.width, SWING_BOX.height, SWING_BOX.reach)
	local touchingParts = workspace:GetPartBoundsInBox(boxCFrame, boxSize, overlapParams)

	local targetCharacters: { Model } = {}
	local alreadyAdded: { [Model]: boolean } = {}
	for _, part in touchingParts do
		local model = part:FindFirstAncestorOfClass("Model")
		if not model then continue end
		if alreadyAdded[model] then continue end
		if not model:FindFirstChildOfClass("Humanoid") then continue end
		alreadyAdded[model] = true
		table.insert(targetCharacters, model)
	end
	return targetCharacters
end

local function Swing()
	local character = localPlayer.Character
	if not character then return end
	local targetCharacters = FindTargetsInFront(character)
	if #targetCharacters == 0 then return end
	swingRemote:FireServer(targetCharacters)
end

UserInputService.InputBegan:Connect(function(input: InputObject, gameProcessedEvent: boolean)
	if gameProcessedEvent then return end
	if input.UserInputType ~= Enum.UserInputType.MouseButton1 then return end
	Swing()
end)
]==]

local HEALTH_BAR_SOURCE = [==[
--!strict
local Players = game:GetService("Players")

local localPlayer = Players.LocalPlayer
local healthBar = script.Parent:WaitForChild("HealthBar") :: Frame
local fill = healthBar:WaitForChild("Fill") :: Frame
local healthLabel = healthBar:WaitForChild("HealthLabel") :: TextLabel

local character = localPlayer.Character or localPlayer.CharacterAdded:Wait()
local humanoid = character:WaitForChild("Humanoid") :: Humanoid

local function Render(health: number)
	local healthFraction = math.clamp(health / humanoid.MaxHealth, 0, 1)
	fill.Size = UDim2.fromScale(healthFraction, 1)
	healthLabel.Text = `{math.ceil(health)} / {humanoid.MaxHealth}`
end

humanoid.HealthChanged:Connect(Render)
Render(humanoid.Health)
]==]

local remotesFolder = Instance.new("Folder")
remotesFolder.Name = "Bench_X01"
local swingRemote = Instance.new("RemoteEvent")
swingRemote.Name = "SwingRemote"
swingRemote.Parent = remotesFolder
remotesFolder.Parent = ReplicatedStorage

local serverFolder = Instance.new("Folder")
serverFolder.Name = "Bench_X01"
local combatModule = Instance.new("ModuleScript")
combatModule.Name = "Combat"
combatModule.Source = COMBAT_SOURCE
combatModule.Parent = serverFolder
local combatServer = Instance.new("Script")
combatServer.Name = "CombatServer"
combatServer.Source = COMBAT_SERVER_SOURCE
combatServer.Parent = serverFolder
serverFolder.Parent = ServerScriptService

local clientFolder = Instance.new("Folder")
clientFolder.Name = "Bench_X01"
local swordClient = Instance.new("LocalScript")
swordClient.Name = "SwordClient"
swordClient.Source = SWORD_CLIENT_SOURCE
swordClient.Parent = clientFolder
clientFolder.Parent = StarterPlayerScripts

local hud = Instance.new("ScreenGui")
hud.Name = "Bench_X01_HUD"
hud.ResetOnSpawn = false
hud.IgnoreGuiInset = false

local healthBar = Instance.new("Frame")
healthBar.Name = "HealthBar"
healthBar.AnchorPoint = Vector2.new(0, 1)
healthBar.Position = UDim2.new(0, 24, 1, -24)
healthBar.Size = UDim2.fromOffset(260, 22)
healthBar.BackgroundColor3 = Color3.fromRGB(30, 30, 34)
healthBar.BorderSizePixel = 0
local barCorner = Instance.new("UICorner")
barCorner.CornerRadius = UDim.new(0, 6)
barCorner.Parent = healthBar

local fill = Instance.new("Frame")
fill.Name = "Fill"
fill.Size = UDim2.fromScale(1, 1)
fill.BackgroundColor3 = Color3.fromRGB(90, 200, 110)
fill.BorderSizePixel = 0
local fillCorner = Instance.new("UICorner")
fillCorner.CornerRadius = UDim.new(0, 6)
fillCorner.Parent = fill
fill.Parent = healthBar

local healthLabel = Instance.new("TextLabel")
healthLabel.Name = "HealthLabel"
healthLabel.Size = UDim2.fromScale(1, 1)
healthLabel.BackgroundTransparency = 1
healthLabel.Font = Enum.Font.GothamBold
healthLabel.TextSize = 14
healthLabel.TextColor3 = Color3.fromRGB(255, 255, 255)
healthLabel.Text = "100 / 100"
healthLabel.ZIndex = 2
healthLabel.Parent = healthBar
healthBar.Parent = hud

local healthBarController = Instance.new("LocalScript")
healthBarController.Name = "HealthBarController"
healthBarController.Source = HEALTH_BAR_SOURCE
healthBarController.Parent = hud
hud.Parent = StarterGui

return "Bench_X01 setup done"
