--!strict
--!native
--!optimize 2

-- Two visible faces flicker when they point the same way, share a plane and overlap. This finds those
-- pairs at any rotation by clipping one face's outline against the other's.

local Nearby = require("./Nearby")
local Shapes = require("./Shapes")

type Shape = Shapes.Shape

export type Fight = {
	first: Shape,
	second: Shape,
	area: number,
	gap: number,
	x: number,
	y: number,
	z: number,
}

type Face = {
	minX: number,
	minY: number,
	minZ: number,
	maxX: number,
	maxY: number,
	maxZ: number,
	owner: number,
	corners: { number },
	normalX: number,
	normalY: number,
	normalZ: number,
}

local SAME_DIRECTION = 0.9998
local DIRECTION_STEPS = 64
local DIRECTION_OFFSET = DIRECTION_STEPS + 1 -- keeps the rounded parts positive so they pack into one key
local DIRECTION_BASE = 2 * DIRECTION_OFFSET + 1
local MIN_SHARE_OF_FACE = 0.02 -- thinner slivers are rounding noise
local COVER_SAMPLE = 0.9
local SHAPES_PER_CLOCK_CHECK = 512

local ZFighting = {}

local function buildFace(shape: Shape, owner: number, unitCorners: { number }): Face
	local corners: { number } = table.create(#unitCorners)
	local minX: number, minY: number, minZ: number = math.huge, math.huge, math.huge
	local maxX: number, maxY: number, maxZ: number = -math.huge, -math.huge, -math.huge
	for at = 1, #unitCorners, 3 do
		local x: number, y: number, z: number =
			Shapes.WorldPoint(shape, unitCorners[at], unitCorners[at + 1], unitCorners[at + 2])
		table.insert(corners, x)
		table.insert(corners, y)
		table.insert(corners, z)
		minX, minY, minZ = math.min(minX, x), math.min(minY, y), math.min(minZ, z)
		maxX, maxY, maxZ = math.max(maxX, x), math.max(maxY, y), math.max(maxZ, z)
	end

	local edgeX: number = corners[4] - corners[1]
	local edgeY: number = corners[5] - corners[2]
	local edgeZ: number = corners[6] - corners[3]
	local sideX: number = corners[7] - corners[1]
	local sideY: number = corners[8] - corners[2]
	local sideZ: number = corners[9] - corners[3]
	local crossX: number = edgeY * sideZ - edgeZ * sideY
	local crossY: number = edgeZ * sideX - edgeX * sideZ
	local crossZ: number = edgeX * sideY - edgeY * sideX
	local length: number = math.max(math.sqrt(crossX * crossX + crossY * crossY + crossZ * crossZ), 1e-12)
	return {
		minX = minX,
		minY = minY,
		minZ = minZ,
		maxX = maxX,
		maxY = maxY,
		maxZ = maxZ,
		owner = owner,
		corners = corners,
		normalX = crossX / length,
		normalY = crossY / length,
		normalZ = crossZ / length,
	}
end

local function polygonArea(outline: { number }): number
	local doubled: number = 0
	local previousU: number, previousV: number = outline[#outline - 1], outline[#outline]
	for at = 1, #outline, 2 do
		doubled += previousU * outline[at + 1] - outline[at] * previousV
		previousU, previousV = outline[at], outline[at + 1]
	end
	return doubled / 2
end

-- Cuts a convex outline down to the part inside another convex outline, both counterclockwise.
local function clipOutline(outline: { number }, against: { number }): { number }
	local fromU: number, fromV: number = against[#against - 1], against[#against]
	for edge = 1, #against, 2 do
		if #outline < 6 then return {} end
		local toU: number, toV: number = against[edge], against[edge + 1]
		local directionU: number, directionV: number = toU - fromU, toV - fromV
		local kept: { number } = {}
		local lastU: number, lastV: number = outline[#outline - 1], outline[#outline]
		local lastSide: number = directionU * (lastV - fromV) - directionV * (lastU - fromU)
		for at = 1, #outline, 2 do
			local u: number, v: number = outline[at], outline[at + 1]
			local side: number = directionU * (v - fromV) - directionV * (u - fromU)
			if (side >= 0) ~= (lastSide >= 0) then
				local share: number = lastSide / (lastSide - side)
				table.insert(kept, lastU + (u - lastU) * share)
				table.insert(kept, lastV + (v - lastV) * share)
			end
			if side >= 0 then
				table.insert(kept, u)
				table.insert(kept, v)
			end
			lastU, lastV, lastSide = u, v, side
		end
		outline = kept
		fromU, fromV = toU, toV
	end
	return outline
end

local function groupByDirection(shapes: { Shape }, deadline: number): { [number]: { Face } }?
	local facesByDirection: { [number]: { Face } } = {}
	for owner: number, shape: Shape in shapes do
		if not shape.visible then continue end
		for _, unitCorners: { number } in Shapes.Faces[shape.kind] do
			local face: Face = buildFace(shape, owner, unitCorners)
			local stepX: number = math.round(face.normalX * DIRECTION_STEPS) + DIRECTION_OFFSET
			local stepY: number = math.round(face.normalY * DIRECTION_STEPS) + DIRECTION_OFFSET
			local stepZ: number = math.round(face.normalZ * DIRECTION_STEPS) + DIRECTION_OFFSET
			local direction: number = (stepX * DIRECTION_BASE + stepY) * DIRECTION_BASE + stepZ
			local faces: { Face }? = facesByDirection[direction]
			if faces then
				table.insert(faces, face)
			else
				facesByDirection[direction] = { face }
			end
		end
		if owner % SHAPES_PER_CLOCK_CHECK == 0 and os.clock() > deadline then return nil end
	end
	return facesByDirection
end

function ZFighting.Find(
	shapes: { Shape },
	shapeIndex: Nearby.Index,
	gapLimit: number,
	deadline: number,
	report: (fight: Fight) -> ()
): boolean
	local facesByDirection: { [number]: { Face } }? = groupByDirection(shapes, deadline)
	if not facesByDirection then return false end

	-- a fight nobody can see is not a fight, other parts may bury the whole overlap
	local function isBuried(first: number, second: number, x: number, y: number, z: number): boolean
		return Nearby.AnyAt(shapeIndex, x, y, z, function(id: number): boolean
			return id ~= first and id ~= second and shapes[id].opaque and Shapes.Contains(shapes[id], x, y, z)
		end)
	end

	local function compare(first: Face, second: Face): ()
		if first.owner == second.owner then return end
		local normalX: number, normalY: number, normalZ: number = first.normalX, first.normalY, first.normalZ
		local alignment: number = normalX * second.normalX + normalY * second.normalY + normalZ * second.normalZ
		if alignment < SAME_DIRECTION then return end

		local corners: { number } = first.corners
		local originX: number, originY: number, originZ: number = corners[1], corners[2], corners[3]
		local axisX: number = corners[4] - originX
		local axisY: number = corners[5] - originY
		local axisZ: number = corners[6] - originZ
		local axisLength: number = math.max(math.sqrt(axisX * axisX + axisY * axisY + axisZ * axisZ), 1e-12)
		axisX, axisY, axisZ = axisX / axisLength, axisY / axisLength, axisZ / axisLength
		local crossX: number = normalY * axisZ - normalZ * axisY
		local crossY: number = normalZ * axisX - normalX * axisZ
		local crossZ: number = normalX * axisY - normalY * axisX

		local function flatten(points: { number }): { number }
			local outline: { number } = table.create(#points // 3 * 2)
			for at = 1, #points, 3 do
				local x: number = points[at] - originX
				local y: number = points[at + 1] - originY
				local z: number = points[at + 2] - originZ
				table.insert(outline, x * axisX + y * axisY + z * axisZ)
				table.insert(outline, x * crossX + y * crossY + z * crossZ)
			end
			return outline
		end

		local firstOutline: { number } = flatten(corners)
		local secondOutline: { number } = flatten(second.corners)
		local overlap: { number } = clipOutline(firstOutline, secondOutline)
		if #overlap < 6 then return end
		local area: number = polygonArea(overlap)
		local smallerFace: number = math.min(polygonArea(firstOutline), polygonArea(secondOutline))
		if area <= smallerFace * MIN_SHARE_OF_FACE then return end

		local centerU: number, centerV: number = 0, 0
		for at = 1, #overlap, 2 do
			centerU += overlap[at]
			centerV += overlap[at + 1]
		end
		centerU /= #overlap / 2
		centerV /= #overlap / 2
		local centerX: number = originX + axisX * centerU + crossX * centerV
		local centerY: number = originY + axisY * centerU + crossY * centerV
		local centerZ: number = originZ + axisZ * centerU + crossZ * centerV
		local gap: number = math.abs(
			(second.corners[1] - centerX) * second.normalX
				+ (second.corners[2] - centerY) * second.normalY
				+ (second.corners[3] - centerZ) * second.normalZ
		)
		if gap > gapLimit then return end

		local liftX: number = normalX * gapLimit * 2
		local liftY: number = normalY * gapLimit * 2
		local liftZ: number = normalZ * gapLimit * 2
		local exposed: boolean =
			not isBuried(first.owner, second.owner, centerX + liftX, centerY + liftY, centerZ + liftZ)
		for at = 1, #overlap, 2 do
			if exposed then break end
			local u: number = centerU + (overlap[at] - centerU) * COVER_SAMPLE
			local v: number = centerV + (overlap[at + 1] - centerV) * COVER_SAMPLE
			exposed = not isBuried(
				first.owner,
				second.owner,
				originX + axisX * u + crossX * v + liftX,
				originY + axisY * u + crossY * v + liftY,
				originZ + axisZ * u + crossZ * v + liftZ
			)
		end
		if not exposed then return end

		report({
			first = shapes[first.owner],
			second = shapes[second.owner],
			area = area,
			gap = gap,
			x = centerX,
			y = centerY,
			z = centerZ,
		})
	end

	for _, faces: { Face } in facesByDirection do
		if #faces < 2 then continue end
		local index: Nearby.Index = Nearby.Build(faces, gapLimit)
		local finished: boolean = Nearby.EachPair(index, deadline, function(first: number, second: number): ()
			compare(faces[first], faces[second])
		end)
		if not finished then return false end
	end
	return true
end

return ZFighting
