-- score = microseconds per call of the function under test (best of ROUNDS); lower is better
-- copy next to the evaluator, swap the three marked lines, keep the oracle copy in a --protect'ed folder
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local Candidate = require(ReplicatedStorage.Shared.Targeting) -- SWAP: the module being climbed
local Oracle = require(ReplicatedStorage.Oracle.Targeting) -- SWAP: frozen copy of the original

local CASE_COUNT = 50
local CALLS_PER_ROUND = 2000
local ROUNDS = 7

local random = Random.new(1234) -- fixed seed so every try sees the same cases
local cases = table.create(CASE_COUNT)
for caseIndex = 1, CASE_COUNT do
	cases[caseIndex] = { Vector3.zero, {}, 10 } -- SWAP: build one argument list per case from `random`
end

local function call(module: any, arguments: { any }): any
	return module.FindNearest(table.unpack(arguments)) -- SWAP if the function isn't FindNearest
end

for caseIndex, arguments in cases do
	local expected = call(Oracle, arguments)
	local actual = call(Candidate, arguments)
	if expected ~= actual then
		return { valid = false, reason = `case {caseIndex}: oracle returned {expected}, candidate {actual}` }
	end
end

local bestRoundSeconds = math.huge
local heapBeforeKb = gcinfo()
for _ = 1, ROUNDS do
	local startedAt = os.clock()
	for callIndex = 1, CALLS_PER_ROUND do
		call(Candidate, cases[callIndex % CASE_COUNT + 1])
	end
	bestRoundSeconds = math.min(bestRoundSeconds, os.clock() - startedAt)
end

return {
	score = bestRoundSeconds / CALLS_PER_ROUND * 1e6,
	metrics = { heap_growth_kb = gcinfo() - heapBeforeKb },
}
