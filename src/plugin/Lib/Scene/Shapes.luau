--!strict
--!native
--!optimize 2

-- Reads parts into plain numbers once, so the checks never touch an Instance in their inner loops.
-- Works on live parts and on plain tables with Position and Size, which is how the specs use it.

export type Kind = "block" | "wedge" | "cylinder" | "ball" | "other"

export type Shape = {
	part: any,
	kind: Kind,
	look: string,
	opaque: boolean,
	visible: boolean,
	x: number,
	y: number,
	z: number,
	r00: number,
	r01: number,
	r02: number,
	r10: number,
	r11: number,
	r12: number,
	r20: number,
	r21: number,
	r22: number,
	halfX: number,
	halfY: number,
	halfZ: number,
	minX: number,
	minY: number,
	minZ: number,
	maxX: number,
	maxY: number,
	maxZ: number,
}

local CYLINDER_SIDES = 24
local INVISIBLE_FROM = 0.99

local KIND_BY_SHAPE: { [string]: Kind } = {
	Block = "block";
	Wedge = "wedge";
	Cylinder = "cylinder";
	Ball = "ball";
}

local function cylinderCap(side: number): { number }
	local points: { number } = {}
	for step = 0, CYLINDER_SIDES - 1 do
		local angle: number = side * step * 2 * math.pi / CYLINDER_SIDES
		table.insert(points, side)
		table.insert(points, math.cos(angle))
		table.insert(points, math.sin(angle))
	end
	return points
end

-- flat faces per kind, as corners in units of half the part's size, counterclockwise seen from outside
local FACES: { [Kind]: { { number } } } = {
	block = {
		{ 1, -1, -1, 1, 1, -1, 1, 1, 1, 1, -1, 1 },
		{ -1, -1, -1, -1, -1, 1, -1, 1, 1, -1, 1, -1 },
		{ -1, 1, -1, -1, 1, 1, 1, 1, 1, 1, 1, -1 },
		{ -1, -1, -1, 1, -1, -1, 1, -1, 1, -1, -1, 1 },
		{ -1, -1, 1, 1, -1, 1, 1, 1, 1, -1, 1, 1 },
		{ -1, -1, -1, -1, 1, -1, 1, 1, -1, 1, -1, -1 },
	};
	wedge = {
		{ -1, -1, -1, 1, -1, -1, 1, -1, 1, -1, -1, 1 },
		{ -1, -1, 1, 1, -1, 1, 1, 1, 1, -1, 1, 1 },
		{ -1, -1, -1, -1, 1, 1, 1, 1, 1, 1, -1, -1 },
		{ 1, -1, -1, 1, 1, 1, 1, -1, 1 },
		{ -1, -1, -1, -1, -1, 1, -1, 1, 1 },
	};
	cylinder = { cylinderCap(1), cylinderCap(-1) };
	ball = {};
	other = {};
}

local Shapes = {}

Shapes.Faces = FACES

local function kindOf(part: any): Kind
	if typeof(part) ~= "Instance" then
		return KIND_BY_SHAPE[part.Shape or "Block"] or "other"
	end
	if part:FindFirstChildWhichIsA("DataModelMesh") then return "other" end
	if part:IsA("WedgePart") then return "wedge" end
	if not part:IsA("Part") then return "other" end
	return KIND_BY_SHAPE[part.Shape.Name] or "other"
end

function Shapes.Read(part: any): Shape
	local x: number, y: number, z: number = part.Position.X, part.Position.Y, part.Position.Z
	local r00: number, r01: number, r02: number = 1, 0, 0
	local r10: number, r11: number, r12: number = 0, 1, 0
	local r20: number, r21: number, r22: number = 0, 0, 1
	if part.CFrame then
		x, y, z, r00, r01, r02, r10, r11, r12, r20, r21, r22 = part.CFrame:GetComponents()
	end

	local halfX: number, halfY: number, halfZ: number = part.Size.X / 2, part.Size.Y / 2, part.Size.Z / 2
	local extentX: number = math.abs(r00) * halfX + math.abs(r01) * halfY + math.abs(r02) * halfZ
	local extentY: number = math.abs(r10) * halfX + math.abs(r11) * halfY + math.abs(r12) * halfZ
	local extentZ: number = math.abs(r20) * halfX + math.abs(r21) * halfY + math.abs(r22) * halfZ
	local transparency: number = part.Transparency or 0

	return {
		part = part,
		kind = kindOf(part),
		look = `{part.Color}|{part.Material}|{part.MaterialVariant}|{transparency}|{part.Reflectance}`,
		opaque = transparency <= 0,
		visible = transparency < INVISIBLE_FROM,
		x = x,
		y = y,
		z = z,
		r00 = r00,
		r01 = r01,
		r02 = r02,
		r10 = r10,
		r11 = r11,
		r12 = r12,
		r20 = r20,
		r21 = r21,
		r22 = r22,
		halfX = halfX,
		halfY = halfY,
		halfZ = halfZ,
		minX = x - extentX,
		minY = y - extentY,
		minZ = z - extentZ,
		maxX = x + extentX,
		maxY = y + extentY,
		maxZ = z + extentZ,
	}
end

function Shapes.WorldPoint(shape: Shape, unitX: number, unitY: number, unitZ: number): (number, number, number)
	local localX: number = unitX * shape.halfX
	local localY: number = unitY * shape.halfY
	local localZ: number = unitZ * shape.halfZ
	return shape.x + shape.r00 * localX + shape.r01 * localY + shape.r02 * localZ,
		shape.y + shape.r10 * localX + shape.r11 * localY + shape.r12 * localZ,
		shape.z + shape.r20 * localX + shape.r21 * localY + shape.r22 * localZ
end

-- Meshes and unions count as not containing anything, because their real surface isn't readable.
function Shapes.Contains(shape: Shape, x: number, y: number, z: number): boolean
	local offsetX: number, offsetY: number, offsetZ: number = x - shape.x, y - shape.y, z - shape.z
	local localX: number = shape.r00 * offsetX + shape.r10 * offsetY + shape.r20 * offsetZ
	local localY: number = shape.r01 * offsetX + shape.r11 * offsetY + shape.r21 * offsetZ
	local localZ: number = shape.r02 * offsetX + shape.r12 * offsetY + shape.r22 * offsetZ
	if math.abs(localX) > shape.halfX or math.abs(localY) > shape.halfY or math.abs(localZ) > shape.halfZ then
		return false
	end

	local kind: Kind = shape.kind
	if kind == "block" then return true end
	if kind == "wedge" then return localY * shape.halfZ <= localZ * shape.halfY end
	if kind == "cylinder" then
		local radius: number = math.min(shape.halfY, shape.halfZ)
		return localY * localY + localZ * localZ <= radius * radius
	end
	if kind == "ball" then
		local radius: number = math.min(shape.halfX, shape.halfY, shape.halfZ)
		return localX * localX + localY * localY + localZ * localZ <= radius * radius
	end
	return false
end

return Shapes
