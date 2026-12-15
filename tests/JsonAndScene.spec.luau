--!strict

local Serialize = require("../src/plugin/Exec/Serialize")
local Scene = require("../src/plugin/Lib/Scene")

local Spec: { [string]: () -> () } = {}

function Spec.ToJsonValueHandlesCyclesDepthAndSpecialNumbers()
	local cyclic: { [string]: any } = { name = "root" }
	cyclic.self = cyclic

	local deep: any = { v = 1 }
	for _ = 1, 8 do
		deep = { next = deep }
	end

	local out = Serialize.ToJsonValue({
		cyc = cyclic,
		deep = deep,
		nan = 0 / 0,
		posInf = math.huge,
		negInf = -math.huge,
		arr = { 10, 20, 30 },
	})

	assert(out.cyc.self == "<cycle>", `expected <cycle>, got {tostring(out.cyc.self)}`)
	assert(out.nan == "NaN", `expected NaN, got {tostring(out.nan)}`)
	assert(out.posInf == "inf", `expected inf, got {tostring(out.posInf)}`)
	assert(out.negInf == "-inf", `expected -inf, got {tostring(out.negInf)}`)
	assert(out.arr[2] == 20, "expected array element 20")

	local cur = out.deep
	local hitDepth = false
	for _ = 1, 10 do
		if cur == "<depth>" then
			hitDepth = true
			break
		end
		cur = cur.next
	end
	assert(hitDepth, "expected depth cap to produce <depth>")
end

function Spec.SceneLintDetectsFloatingUnanchoredOverlapAndOutOfBounds()
	local function makePart(name: string, x: number, y: number, z: number, sx: number, sy: number, sz: number, anchored: boolean?)
		return {
			Name = name,
			path = `Workspace.Fixture.{name}`,
			Position = { X = x, Y = y, Z = z },
			Size = { X = sx, Y = sy, Z = sz },
			Anchored = if anchored == nil then true else anchored,
			CanCollide = true,
		}
	end

	local fixture = {
		makePart("Floor", 0, 1, 0, 40, 2, 40, true),
		makePart("Pillar", 0, 7, 0, 4, 10, 4, true), -- sits on Floor (minY=2 == Floor maxY=2)
		makePart("PillarDup", 0, 7, 0, 4, 10, 4, true), -- 100% overlap with Pillar
		makePart("Floater", 15, 30, 15, 2, 2, 2, true), -- floating far above Floor
		makePart("Loose", -10, 3, 0, 2, 2, 2, false), -- unanchored
		makePart("FarAway", 6000, 1, 0, 2, 2, 2, true), -- out of bounds
	}

	local report = Scene.Lint(fixture, { groundY = 0 })
	assert(report.summary.parts == 6, `expected 6 parts, got {report.summary.parts}`)
	assert(report.summary.unanchored == 1, `expected 1 unanchored, got {report.summary.unanchored}`)
	assert(report.summary.overlaps >= 1, `expected >= 1 overlap, got {report.summary.overlaps}`)
	assert(report.summary.floating == 1, `expected 1 floating, got {report.summary.floating}`)
	assert(report.summary.outOfBounds == 1, `expected 1 outOfBounds, got {report.summary.outOfBounds}`)
end

return Spec
