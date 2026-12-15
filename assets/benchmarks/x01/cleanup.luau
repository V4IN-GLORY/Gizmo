-- X01 cleanup (Edit mode). Removes every Bench_X01 instance setup.luau created.
local StarterPlayer = game:GetService("StarterPlayer")
local containers = {
	game:GetService("ReplicatedStorage");
	game:GetService("ServerScriptService");
	game:GetService("StarterGui");
	StarterPlayer:FindFirstChildOfClass("StarterPlayerScripts");
}

local removedCount = 0
for _, container in containers do
	if not container then continue end
	for _, child in container:GetChildren() do
		if string.sub(child.Name, 1, 9) ~= "Bench_X01" then continue end
		child:Destroy()
		removedCount += 1
	end
end

return `Bench_X01 cleanup removed {removedCount} instances`
