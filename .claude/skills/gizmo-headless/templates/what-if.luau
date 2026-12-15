-- r-engine profile try what-if.luau
-- times each variant over growing sizes. a variant whose result differs from the first one fails the run

type Entry = { id: number, score: number }

return {
	title = "best entry: sort or single pass", -- CHANGE
	sizes = { 10, 100, 1000 },
	setup = function(size: number): { Entry }
		local random: Random = Random.new(1234) -- fixed seed so every variant sees the same input
		local entries: { Entry } = table.create(size)
		for entryIndex = 1, size do
			entries[entryIndex] = { id = entryIndex, score = random:NextInteger(1, 1_000_000) }
		end
		return entries
	end,
	variants = {
		{
			name = "sort",
			run = function(entries: { Entry }): number
				local sorted: { Entry } = table.clone(entries)
				table.sort(sorted, function(first: Entry, second: Entry): boolean
					if first.score == second.score then return first.id < second.id end
					return first.score > second.score
				end)
				return sorted[1].id
			end,
		},
		{
			name = "single pass",
			run = function(entries: { Entry }): number
				local best: Entry = entries[1]
				for _, entry in entries do
					if entry.score > best.score then best = entry end
				end
				return best.id
			end,
		},
	},
}
