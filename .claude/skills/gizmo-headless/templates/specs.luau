--!strict
-- r-engine run --rojo default.project.json --run-context server --seconds 60 --harness specs.luau
-- runs every ModuleScript named *.spec. a spec returns { ["what it checks"] = function() assert(...) end }

type Spec = { [string]: () -> () }

local SPEC_SUFFIX: string = "%.spec$"
local SPEC_SERVICES: { string } = { "ReplicatedStorage", "ServerScriptService", "ServerStorage" }

return function(_context: any)
	local passedCount: number = 0
	local failures: { string } = {}
	for _, serviceName: string in SPEC_SERVICES do
		local service: Instance = game:GetService(serviceName)
		for _, descendant: Instance in service:QueryDescendants("ModuleScript") do
			if not string.find(descendant.Name, SPEC_SUFFIX) then continue end
			local loaded: boolean, spec: any = pcall(require, descendant)
			if not loaded then
				table.insert(failures, `{descendant:GetFullName()} didn't load: {spec}`)
				continue
			end
			for testName: string, test: () -> () in spec :: Spec do
				local passed: boolean, problem: any = pcall(test)
				if passed then
					passedCount += 1
				else
					table.insert(failures, `{descendant.Name}: {testName}: {problem}`)
				end
			end
		end
	end
	print(`{passedCount} passed, {#failures} failed`)
	assert(passedCount + #failures > 0, "no specs found")
	assert(#failures == 0, table.concat(failures, "\n"))
	print("@done")
end
