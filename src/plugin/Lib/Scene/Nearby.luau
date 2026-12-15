--!strict
--!native
--!optimize 2

-- Finds boxes that touch without comparing every box to every other one. The cell size comes from the
-- boxes themselves, so a one stud prop and a whole map cost about the same per box.

export type Box = {
	minX: number,
	minY: number,
	minZ: number,
	maxX: number,
	maxY: number,
	maxZ: number,
}

export type Index = {
	boxes: { Box },
	margin: number,
	cellSize: number,
	originX: number,
	originY: number,
	originZ: number,
	cells: { [number]: { number } },
	wide: { number },
	isWide: { [number]: boolean },
	firstCellX: { number },
	firstCellY: { number },
	firstCellZ: { number },
}

local CELLS_PER_AXIS = 100000 -- cubed, this still fits a whole number in a double
local MAX_CELLS_PER_BOX = 512
local PAIRS_PER_CLOCK_CHECK = 4096

local Nearby = {}

local function cellKey(cellX: number, cellY: number, cellZ: number): number
	return (cellX * CELLS_PER_AXIS + cellY) * CELLS_PER_AXIS + cellZ
end

function Nearby.Build(boxes: { any }, margin: number): Index
	local minX: number, minY: number, minZ: number = math.huge, math.huge, math.huge
	local maxX: number, maxY: number, maxZ: number = -math.huge, -math.huge, -math.huge
	local sideTotal: number = 0
	for _, box: Box in boxes do
		minX, minY, minZ = math.min(minX, box.minX), math.min(minY, box.minY), math.min(minZ, box.minZ)
		maxX, maxY, maxZ = math.max(maxX, box.maxX), math.max(maxY, box.maxY), math.max(maxZ, box.maxZ)
		sideTotal += math.max(box.maxX - box.minX, box.maxY - box.minY, box.maxZ - box.minZ)
	end

	local span: number = math.max(maxX - minX, maxY - minY, maxZ - minZ) + 2 * margin
	local averageSide: number = sideTotal / math.max(#boxes, 1)
	local index: Index = {
		boxes = boxes,
		margin = margin,
		cellSize = math.max(averageSide, margin * 2, span / (CELLS_PER_AXIS - 2), 1e-3),
		originX = minX - margin,
		originY = minY - margin,
		originZ = minZ - margin,
		cells = {},
		wide = {},
		isWide = {},
		firstCellX = table.create(#boxes),
		firstCellY = table.create(#boxes),
		firstCellZ = table.create(#boxes),
	}
	local cellSize: number = index.cellSize
	local reach: number = margin / 2

	for id: number, box: Box in boxes do
		local fromX: number = (box.minX - reach - index.originX) // cellSize
		local fromY: number = (box.minY - reach - index.originY) // cellSize
		local fromZ: number = (box.minZ - reach - index.originZ) // cellSize
		local toX: number = (box.maxX + reach - index.originX) // cellSize
		local toY: number = (box.maxY + reach - index.originY) // cellSize
		local toZ: number = (box.maxZ + reach - index.originZ) // cellSize
		index.firstCellX[id], index.firstCellY[id], index.firstCellZ[id] = fromX, fromY, fromZ
		if (toX - fromX + 1) * (toY - fromY + 1) * (toZ - fromZ + 1) > MAX_CELLS_PER_BOX then
			table.insert(index.wide, id)
			index.isWide[id] = true
			continue
		end
		for cellX = fromX, toX do
			for cellY = fromY, toY do
				for cellZ = fromZ, toZ do
					local key: number = cellKey(cellX, cellY, cellZ)
					local cell: { number }? = index.cells[key]
					if cell then
						table.insert(cell, id)
					else
						index.cells[key] = { id }
					end
				end
			end
		end
	end
	return index
end

local function touching(first: Box, second: Box, margin: number): boolean
	return first.minX <= second.maxX + margin
		and second.minX <= first.maxX + margin
		and first.minY <= second.maxY + margin
		and second.minY <= first.maxY + margin
		and first.minZ <= second.maxZ + margin
		and second.minZ <= first.maxZ + margin
end

-- Visits every touching pair once. Returns false when the deadline cut it short.
function Nearby.EachPair(index: Index, deadline: number, visit: (first: number, second: number) -> ()): boolean
	local boxes: { Box } = index.boxes
	local margin: number = index.margin
	local firstCellX: { number } = index.firstCellX
	local firstCellY: { number } = index.firstCellY
	local firstCellZ: { number } = index.firstCellZ
	local pairsUntilCheck: number = PAIRS_PER_CLOCK_CHECK

	for key: number, cell: { number } in index.cells do
		for position: number, first: number in cell do
			local firstBox: Box = boxes[first]
			local cellX: number, cellY: number, cellZ: number = firstCellX[first], firstCellY[first], firstCellZ[first]
			for otherPosition = position + 1, #cell do
				local second: number = cell[otherPosition]
				if not touching(firstBox, boxes[second], margin) then continue end
				-- a pair can share many cells, only the first one they share reports it
				local sharedKey: number = cellKey(
					math.max(cellX, firstCellX[second]),
					math.max(cellY, firstCellY[second]),
					math.max(cellZ, firstCellZ[second])
				)
				if sharedKey == key then visit(first, second) end
			end
			pairsUntilCheck -= #cell - position + 1
			if pairsUntilCheck > 0 then continue end
			pairsUntilCheck = PAIRS_PER_CLOCK_CHECK
			if os.clock() > deadline then return false end
		end
	end

	for _, wideId: number in index.wide do
		local wideBox: Box = boxes[wideId]
		for id: number, box: Box in boxes do
			if id == wideId or (index.isWide[id] and id < wideId) then continue end
			if touching(wideBox, box, margin) then visit(wideId, id) end
		end
		if os.clock() > deadline then return false end
	end
	return true
end

-- True when any box that could hold the point passes the test.
function Nearby.AnyAt(index: Index, x: number, y: number, z: number, test: (id: number) -> boolean): boolean
	local cellX: number = (x - index.originX) // index.cellSize
	local cellY: number = (y - index.originY) // index.cellSize
	local cellZ: number = (z - index.originZ) // index.cellSize
	local cell: { number }? = index.cells[cellKey(cellX, cellY, cellZ)]
	if cell then
		for _, id: number in cell do
			if test(id) then return true end
		end
	end
	for _, id: number in index.wide do
		if test(id) then return true end
	end
	return false
end

return Nearby
