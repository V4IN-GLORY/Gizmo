--!strict

local roblox: any = require("@lune/roblox")
local Scene = require("../src/plugin/Lib/Scene")

local CFrame: any = roblox.CFrame
local Vector3: any = roblox.Vector3

local Spec: { [string]: () -> () } = {}

local function block(name: string, frame: any, size: any, color: string?, extra: { [string]: any }?): any
	local part: any = { Name = name, CFrame = frame, Position = frame.Position, Size = size, Color = color or "gray" }
	for property: string, value: any in extra or {} do
		part[property] = value
	end
	return part
end

local function expect(label: string, actual: any, wanted: any): ()
	assert(actual == wanted, `{label}: expected {wanted}, got {actual}`)
end

local function fights(parts: { any }): number?
	return Scene.Lint(parts).summary.zFighting
end

-- a floor with a trim whose top sits `gap` above it, moved and turned as one piece
local function floorAndTrim(gap: number, frame: any, scale: number): { any }
	return {
		block("Floor", frame, Vector3.new(40, 2, 40) * scale),
		block("Trim", frame * CFrame.new(20 * scale, 0.5 * scale + gap, 0), Vector3.new(2, 1, 40) * scale, "white"),
	}
end

function Spec.FlushFacesFightAtAnyRotationAndScale()
	for _, scale: number in { 0.05, 1, 50 } do
		for _, angle: number in { 0, 0.3, math.pi / 4, 2 } do
			local frame: any = CFrame.new(300, 20, -700) * CFrame.Angles(angle, angle * 0.7, angle * 1.3)
			expect(`scale {scale} angle {angle}`, fights(floorAndTrim(0, frame, scale)), 3)
		end
	end
end

function Spec.OnlyNearlyFlushFacesFight()
	expect("tiny gap", fights(floorAndTrim(0.01, CFrame.new(), 1)), 3)
	-- the trim's two ends still line up with the floor's edges
	expect("clear gap", fights(floorAndTrim(0.1, CFrame.new(), 1)), 2)
end

function Spec.StackedAndSideBySidePartsAreFine()
	expect("stacked", fights({
		block("Lower", CFrame.new(0, 1, 0), Vector3.new(4, 2, 4)),
		block("Upper", CFrame.new(0, 3, 0), Vector3.new(2, 2, 2), "white"),
	}), 0)
	expect("side by side", fights({
		block("Left", CFrame.new(0, 1, 0), Vector3.new(4, 2, 4)),
		block("Right", CFrame.new(4, 1, 0), Vector3.new(4, 2, 4), "white"),
	}), 0)
end

function Spec.MatchingLooksAreCountedApart()
	local report = Scene.Lint({
		block("A", CFrame.new(0, 1, 0), Vector3.new(4, 2, 4)),
		block("B", CFrame.new(2, 1, 1), Vector3.new(4, 2, 4)),
	})
	expect("fights", report.summary.zFighting, 0)
	expect("same look", report.summary.zFightingSameLook, 2)
end

function Spec.HiddenFightsDoNotCount()
	local crossing: { any } = {
		block("A", CFrame.new(0, 1, 0), Vector3.new(6, 2, 2)),
		block("B", CFrame.new(0, 1, 0), Vector3.new(2, 2, 6), "white"),
	}
	expect("open", fights(crossing), 2)
	table.insert(crossing, block("Shell", CFrame.new(0, 1, 0), Vector3.new(10, 10, 10), "black"))
	expect("buried", fights(crossing), 0)
	crossing[3].Transparency = 0.5
	expect("behind glass", fights(crossing), 2)
	crossing[1].Transparency = 1
	expect("invisible part", fights(crossing), 0)
end

function Spec.WedgesAndCylindersUseTheirRealFaces()
	expect("wedge slope on wedge slope", fights({
		block("A", CFrame.new(0, 1, 0), Vector3.new(4, 2, 4), "gray", { Shape = "Wedge" }),
		block("B", CFrame.new(1, 1, 0), Vector3.new(4, 2, 4), "white", { Shape = "Wedge" }),
	}), 3)
	expect("empty half of a wedge", fights({
		block("Wedge", CFrame.new(0, 2, 0), Vector3.new(4, 4, 4), "gray", { Shape = "Wedge" }),
		block("Block", CFrame.new(1.5, 3.5, -1.5), Vector3.new(1, 1, 1), "white"),
	}), 0)
	local upright: any = CFrame.new(0, 1, 0) * CFrame.Angles(0, 0, math.pi / 2)
	expect("corner a cylinder cap never reaches", fights({
		block("Drum", upright, Vector3.new(2, 10, 10), "gray", { Shape = "Cylinder" }),
		block("Corner", CFrame.new(4.5, 1.5, 4.5), Vector3.new(1, 1, 1), "white"),
	}), 0)
	expect("cylinder cap and a flush block", fights({
		block("Drum", upright, Vector3.new(2, 10, 10), "gray", { Shape = "Cylinder" }),
		block("Inlay", CFrame.new(0, 1.5, 0), Vector3.new(1, 1, 1), "white"),
	}), 1)
end

function Spec.RepeatedMistakesShareOneRow()
	local parts: { any } = { block("Floor", CFrame.new(0, 0, 0), Vector3.new(400, 2, 400)) }
	for step = 1, 30 do
		table.insert(parts, block("Tile", CFrame.new(step * 6 - 90, 0.5, 0), Vector3.new(4, 1, 4), "white"))
	end
	table.insert(parts, block("Loose", CFrame.new(0, 50, 0), Vector3.new(1, 1, 1), "red", { Anchored = false }))
	local report = Scene.Lint(parts)
	expect("fights", report.summary.zFighting, 30)
	expect("rows", #report.worst, 4)
	for _, offender in report.worst do
		if offender.kind == "z_fighting" then expect("row count", offender.count, 30) end
	end
end

function Spec.PartsRestingAnywhereOnAHugeBaseplateAreNotFloating()
	local parts: { any } = { block("Baseplate", CFrame.new(0, -8, 0), Vector3.new(2048, 16, 2048)) }
	for step = -5, 5 do
		table.insert(parts, block("Crate", CFrame.new(step * 180, 2, step * 90), Vector3.new(4, 4, 4), "brown"))
	end
	table.insert(parts, block("Cloud", CFrame.new(500, 90, 500), Vector3.new(4, 4, 4), "white"))
	expect("floating", Scene.Lint(parts).summary.floating, 1)
end

function Spec.RotatedNeighborsAreNotCalledOverlaps()
	local turned: any = CFrame.new(0, 10, 0) * CFrame.Angles(0, 0, math.pi / 4)
	local report = Scene.Lint({
		block("Beam", turned, Vector3.new(20, 1, 1)),
		block("Lamp", CFrame.new(5, 5, 0), Vector3.new(1, 1, 1), "white"),
		block("Core", turned, Vector3.new(4, 0.5, 0.5), "red"),
	})
	expect("overlaps", report.summary.overlaps, 1)
end

function Spec.BigScenesAreCheckedAndRunningOutOfTimeIsSaid()
	local parts: { any } = {}
	for column = 0, 79 do
		for row = 0, 79 do
			table.insert(parts, block("Floor", CFrame.new(column * 8, 0, row * 8), Vector3.new(8, 1, 8)))
			table.insert(parts, block("Rug", CFrame.new(column * 8, 0.25, row * 8), Vector3.new(4, 0.5, 4), "red"))
		end
	end
	local report = Scene.Lint(parts, { timeBudget = 60 })
	expect("fights", report.summary.zFighting, 6400)
	expect("skipped", report.skipped, nil)
	local rushed = Scene.Lint(parts, { timeBudget = 0 })
	assert(rushed.skipped and #rushed.skipped == 2, "a rushed lint must say what it skipped")
	expect("rushed floating", rushed.summary.floating, nil)
	local partial = Scene.Lint(parts, { checkOverlaps = false, checkZFighting = false })
	expect("overlaps turned off", partial.summary.overlaps, nil)
	expect("z-fighting turned off", partial.summary.zFighting, nil)
end

function Spec.MeshesAreReportedAsUnchecked()
	local report = Scene.Lint({ block("Rock", CFrame.new(), Vector3.new(4, 4, 4), "gray", { Shape = "CornerWedge" }) })
	assert(report.skipped and string.find(report.skipped[1], "1 mesh"), "expected the unreadable part to be listed")
	expect("empty scene", Scene.Lint({}).summary.parts, 0)
end

return Spec
