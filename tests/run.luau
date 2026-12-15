--!strict

-- Runs the plugin's pure-logic specs offline: `lune run tests/run`. Prints failures and one summary line.

local process = require("@lune/process")

type Spec = { [string]: () -> () }

local SPECS: { [string]: Spec } = {
	JsonAndScene = require("./JsonAndScene.spec"),
	Query = require("./Query.spec"),
	SceneLint = require("./SceneLint.spec"),
	Serialize = require("./Serialize.spec"),
}

local passedCount: number = 0
local failedCount: number = 0

for specName: string, spec: Spec in SPECS do
	for caseName: string, case: () -> () in spec do
		local ok: boolean, problem: any = pcall(case)
		if ok then
			passedCount += 1
			continue
		end
		failedCount += 1
		print(`FAIL {specName}: {caseName}\n  {problem}`)
	end
end

print(`{passedCount} passed, {failedCount} failed`)
process.exit(if failedCount == 0 then 0 else 1)
