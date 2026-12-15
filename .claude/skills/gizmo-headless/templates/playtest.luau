--!strict
-- r-engine run --rojo default.project.json --run-context loopback --physics on --seconds 10 --harness playtest.luau
-- a harness doesn't start the game's own scripts, so each side boots them first

local function StartServerScripts()
	for _, serviceName: string in { "ServerScriptService", "Workspace" } do
		local service: Instance = game:GetService(serviceName)
		for _, descendant: Instance in service:QueryDescendants("Script") do
			local serverScript: Script = descendant :: Script
			if serverScript.ClassName ~= "Script" or not serverScript.Enabled then continue end
			serverScript.Enabled = false
			serverScript.Enabled = true -- an Enabled write is what starts it
		end
	end
end

local function StartClientScripts(player: Player)
	local starterPlayerScripts: Instance = game:GetService("StarterPlayer"):WaitForChild("StarterPlayerScripts")
	local playerScripts: Instance = player:WaitForChild("PlayerScripts")
	for _, starterChild: Instance in starterPlayerScripts:GetChildren() do
		starterChild:Clone().Parent = playerScripts
	end
end

return {
	Server = function()
		StartServerScripts()
		task.wait(5) -- long enough for the client's side to finish
		-- CHANGE: assert what the server should have ended up with
		for _, player: Player in game:GetService("Players"):GetPlayers() do
			print(`{player.Name} coins`, player:GetAttribute("Coins"))
		end
		print("server done") -- a run cut off by --seconds still exits 0, so check this line is in the output
	end,

	Client = function()
		local localPlayer: Player = game:GetService("Players").LocalPlayer :: Player
		StartClientScripts(localPlayer)
		task.wait(1)
		-- CHANGE: play as this player. an error or failed assert here makes the run exit 1
		local remote: RemoteEvent = game:GetService("ReplicatedStorage"):WaitForChild("Buy") :: RemoteEvent
		remote:FireServer("Sword")
		for attempt: number = 1, 500 do
			remote:FireServer(attempt) -- wrong type on purpose, the server should ignore it
		end
	end,
}
