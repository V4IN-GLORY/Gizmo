--!strict
--!native
--!optimize 2

-- Structural linter for any Model, Folder or part list: floating, unanchored, buried, flickering and
-- out-of-bounds parts in one compact table. Anything it could not check is listed under skipped.

local Nearby = require("@self/Nearby")
local Shapes = require("@self/Shapes")
local ZFighting = require("@self/ZFighting")

type Shape = Shapes.Shape

export type LintOptions = {
	groundY: number?,
	floatTolerance: number?,
	maxExtent: number?,
	maxOffenders: number?,
	checkOverlaps: boolean?,
	overlapThreshold: number?,
	checkZFighting: boolean?,
	zFightingGap: number?,
	timeBudget: number?,
}

export type Offender = {
	kind: string,
	count: number,
	name: string,
	path: string,
	at: { number },
	detail: string,
}

export type LintReport = {
	summary: {
		parts: number,
		models: number,
		unanchored: number,
		collidable: number,
		nonCollidable: number,
		floating: number?,
		overlaps: number?,
		zFighting: number?,
		zFightingSameLook: number?,
		outOfBounds: number,
		min: { number },
		max: { number },
		center: { number },
		size: { number },
	},
	worst: { Offender },
	skipped: { string }?,
}

type Group = {
	offender: Offender,
	weight: number,
}

local DEFAULTS = {
	floatTolerance = 0.25;
	maxExtent = 4096;
	maxOffenders = 20;
	overlapThreshold = 0.85;
	zFightingGap = 0.02;
	timeBudget = 7; -- leaves room inside run_luau's default 10 second limit
}
local KINDS_BY_PRIORITY: { string } = { "unanchored", "floating", "z_fighting", "out_of_bounds", "overlap" }
local OVERLAP_SAMPLES: { number } = { -0.9, 0, 0.9 }
local OUT_OF_TIME = "ran out of time, lint a smaller root or raise timeBudget"

local Scene = {}

local function collectParts(root: any): ({ any }, number)
	if type(root) == "table" then
		return root, 0
	end
	local parts: { any } = {}
	local models: number = 0
	if root:IsA("BasePart") then
		table.insert(parts, root)
	end
	for _, descendant: Instance in root:GetDescendants() do
		if descendant:IsA("Model") then
			models += 1
		elseif descendant:IsA("BasePart") and not descendant:IsA("Terrain") then
			table.insert(parts, descendant)
		end
	end
	return parts, models
end

local function round2(value: number): number
	return math.round(value * 100) / 100
end

local function fullPath(part: any): string
	if typeof(part) == "Instance" then
		return part:GetFullName()
	end
	return tostring(part.path or part.Name or "Part")
end

-- How much of the smaller part sits inside the bigger one, at any rotation.
local function shareInside(smaller: Shape, bigger: Shape): number
	local inside: number, total: number = 0, 0
	for _, unitX: number in OVERLAP_SAMPLES do
		for _, unitY: number in OVERLAP_SAMPLES do
			for _, unitZ: number in OVERLAP_SAMPLES do
				local x: number, y: number, z: number = Shapes.WorldPoint(smaller, unitX, unitY, unitZ)
				if not Shapes.Contains(smaller, x, y, z) then continue end
				total += 1
				if Shapes.Contains(bigger, x, y, z) then inside += 1 end
			end
		end
	end
	return if total > 0 then inside / total else 0
end

-- The worst of each kind take turns, so one noisy kind can't push the others off the list.
local function pickWorst(groups: { [string]: Group }, limit: number): { Offender }
	local byKind: { [string]: { Group } } = {}
	for _, group: Group in groups do
		local kind: string = group.offender.kind
		byKind[kind] = byKind[kind] or {}
		table.insert(byKind[kind], group)
	end
	local longest: number = 0
	for _, sameKind: { Group } in byKind do
		longest = math.max(longest, #sameKind)
		table.sort(sameKind, function(first: Group, second: Group): boolean
			return first.weight > second.weight
		end)
	end

	local worst: { Offender } = {}
	for rank = 1, longest do
		for _, kind: string in KINDS_BY_PRIORITY do
			local group: Group? = byKind[kind] and byKind[kind][rank]
			if not group then continue end
			if #worst >= limit then return worst end
			table.insert(worst, group.offender)
		end
	end
	return worst
end

function Scene.Lint(root: any, options: LintOptions?): LintReport
	local settings: LintOptions = options or {}
	local deadline: number = os.clock() + (settings.timeBudget or DEFAULTS.timeBudget)
	local floatTolerance: number = settings.floatTolerance or DEFAULTS.floatTolerance
	local maxExtent: number = settings.maxExtent or DEFAULTS.maxExtent
	local overlapThreshold: number = settings.overlapThreshold or DEFAULTS.overlapThreshold
	local checkOverlaps: boolean = settings.checkOverlaps ~= false
	local checkZFighting: boolean = settings.checkZFighting ~= false
	local parts: { any }, modelCount: number = collectParts(root)

	local shapes: { Shape } = table.create(#parts)
	local groups: { [string]: Group } = {}
	local skipped: { string } = {}
	local minX: number, minY: number, minZ: number = math.huge, math.huge, math.huge
	local maxX: number, maxY: number, maxZ: number = -math.huge, -math.huge, -math.huge
	local count = {
		unanchored = 0,
		collidable = 0,
		outOfBounds = 0,
		floating = 0,
		overlaps = 0,
		zFighting = 0,
		zFightingSameLook = 0,
		unreadable = 0,
	}

	-- Builders stamp the same mistake many times, so repeats share one row with a count.
	local function record(kind: string, shape: Shape, other: Shape?, weight: number, at: { number }, detail: string): ()
		local part: any = shape.part
		local otherName: string = if other then `{other.part.Parent}/{other.part.Name}` else ""
		local key: string = `{kind}|{part.Parent}/{part.Name}|{otherName}`
		local group: Group? = groups[key]
		if group and weight <= group.weight then
			group.offender.count += 1
			return
		end
		groups[key] = {
			weight = weight,
			offender = {
				kind = kind,
				count = if group then group.offender.count + 1 else 1,
				name = tostring(part.Name),
				path = fullPath(part),
				at = { round2(at[1]), round2(at[2]), round2(at[3]) },
				detail = detail,
			},
		}
	end

	for _, part: any in parts do
		local shape: Shape = Shapes.Read(part)
		local volume: number = shape.halfX * shape.halfY * shape.halfZ
		table.insert(shapes, shape)
		minX, minY, minZ = math.min(minX, shape.minX), math.min(minY, shape.minY), math.min(minZ, shape.minZ)
		maxX, maxY, maxZ = math.max(maxX, shape.maxX), math.max(maxY, shape.maxY), math.max(maxZ, shape.maxZ)
		if shape.kind == "other" then count.unreadable += 1 end
		if part.CanCollide ~= false then count.collidable += 1 end
		if part.Anchored == false then
			count.unanchored += 1
			record("unanchored", shape, nil, volume, { shape.x, shape.y, shape.z }, "Anchored = false")
		end
		local reach: number = math.max(-shape.minX, -shape.minY, -shape.minZ, shape.maxX, shape.maxY, shape.maxZ)
		if reach > maxExtent then
			count.outOfBounds += 1
			record("out_of_bounds", shape, nil, reach, { shape.x, shape.y, shape.z }, `exceeds +/-{maxExtent} studs`)
		end
	end

	if #shapes == 0 then
		minX, minY, minZ, maxX, maxY, maxZ = 0, 0, 0, 0, 0, 0
	end

	local groundY: number = settings.groundY or minY
	local shapeIndex: Nearby.Index = Nearby.Build(shapes, floatTolerance)
	local hasNeighbor: { [number]: boolean } = {}
	local finishedPairs: boolean = Nearby.EachPair(shapeIndex, deadline, function(first: number, second: number): ()
		hasNeighbor[first] = true
		hasNeighbor[second] = true
		if not checkOverlaps then return end
		local smaller: Shape, bigger: Shape = shapes[first], shapes[second]
		local smallerVolume: number = smaller.halfX * smaller.halfY * smaller.halfZ
		local biggerVolume: number = bigger.halfX * bigger.halfY * bigger.halfZ
		if smallerVolume > biggerVolume then
			smaller, bigger = bigger, smaller
			smallerVolume = biggerVolume
		end
		if not Shapes.Contains(bigger, smaller.x, smaller.y, smaller.z) then return end
		local share: number = shareInside(smaller, bigger)
		if share < overlapThreshold then return end
		count.overlaps += 1
		local detail: string = `{math.round(share * 100)}% inside {bigger.part.Name}`
		record("overlap", smaller, bigger, smallerVolume, { smaller.x, smaller.y, smaller.z }, detail)
	end)

	if finishedPairs then
		for id: number, shape: Shape in shapes do
			if hasNeighbor[id] or shape.minY <= groundY + floatTolerance then continue end
			count.floating += 1
			local detail: string = `touches nothing, bottom at {round2(shape.minY)} (ground {round2(groundY)})`
			record("floating", shape, nil, shape.minY - groundY, { shape.x, shape.y, shape.z }, detail)
		end
	else
		table.insert(skipped, `floating not checked, overlaps incomplete: {OUT_OF_TIME}`)
	end

	if checkZFighting then
		local gapLimit: number = settings.zFightingGap or DEFAULTS.zFightingGap
		local finishedFights: boolean = ZFighting.Find(
			shapes,
			shapeIndex,
			gapLimit,
			deadline,
			function(fight: ZFighting.Fight): ()
				local first: Shape, second: Shape = fight.first, fight.second
				if first.look == second.look then
					count.zFightingSameLook += 1
					return
				end
				count.zFighting += 1
				local gap: number = math.round(fight.gap * 1000) / 1000
				local detail: string = `{round2(fight.area)} sq studs shared with {second.part.Name}, {gap} apart`
				record("z_fighting", first, second, fight.area, { fight.x, fight.y, fight.z }, detail)
			end
		)
		if not finishedFights then
			table.insert(skipped, `zFighting incomplete: {OUT_OF_TIME}`)
		end
	end
	if count.unreadable > 0 then
		table.insert(skipped, `{count.unreadable} mesh, union or corner wedge parts: no overlap or zFighting check`)
	end

	return {
		summary = {
			parts = #shapes,
			models = modelCount,
			unanchored = count.unanchored,
			collidable = count.collidable,
			nonCollidable = #shapes - count.collidable,
			floating = if finishedPairs then count.floating else nil, -- left out rather than a 0 that looks like a pass
			overlaps = if checkOverlaps then count.overlaps else nil,
			zFighting = if checkZFighting then count.zFighting else nil,
			zFightingSameLook = if checkZFighting then count.zFightingSameLook else nil,
			outOfBounds = count.outOfBounds,
			min = { round2(minX), round2(minY), round2(minZ) },
			max = { round2(maxX), round2(maxY), round2(maxZ) },
			center = { round2((minX + maxX) / 2), round2((minY + maxY) / 2), round2((minZ + maxZ) / 2) },
			size = { round2(maxX - minX), round2(maxY - minY), round2(maxZ - minZ) },
		},
		worst = pickWorst(groups, settings.maxOffenders or DEFAULTS.maxOffenders),
		skipped = if #skipped > 0 then skipped else nil,
	}
end

return Scene
