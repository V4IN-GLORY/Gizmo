--!strict

-- Per-DataModel cache of reusable Luau libraries shipped from the Gizmo server.
-- Each library is compiled once per hash as `return function(gizmo) <src>\nend`,
-- executed under Inject.Run's timeout so a yielding library can't wedge Studio,
-- and exposed to every snippet as `gizmo.lib.<Name>`.

local Inject = require(script.Parent.Inject)

export type LibPayload = {
	hash: string,
	source: string,
}

type CacheEntry = {
	hash: string,
	source: string,
	value: any,
}

local DEFAULT_COMPILE_TIMEOUT = 10

local Libs = {}

local cache: { [string]: CacheEntry } = {}
local libTable: { [string]: any } = {}

Libs.Table = libTable

local function extractExports(value: any): { string }
	if type(value) ~= "table" then
		return {}
	end
	local keys: { string } = {}
	for key: any in value do
		if type(key) == "string" then
			table.insert(keys, key)
		end
	end
	table.sort(keys)
	return keys
end

function Libs.Define(name: string, hash: string, source: string, env: any): (boolean, any)
	local existing: CacheEntry? = cache[name]
	if existing and existing.hash == hash then
		return true, extractExports(existing.value)
	end

	local ok: boolean, produced: any = Inject.Run(source, env, DEFAULT_COMPILE_TIMEOUT)
	if not ok then
		return false, `lib {name}: {tostring(produced)}`
	end

	cache[name] = {
		hash = hash,
		source = source,
		value = produced,
	}
	libTable[name] = produced
	return true, extractExports(produced)
end

function Libs.Sync(incoming: { [string]: LibPayload }?, deleted: { string }?, env: any): (boolean, string?)
	if deleted then
		for _, name: string in deleted do
			cache[name] = nil
			libTable[name] = nil
		end
	end
	if not incoming then
		return true, nil
	end

	local names: { string } = {}
	for name: string in incoming do
		table.insert(names, name)
	end
	table.sort(names)

	for _, name: string in names do
		local payload: LibPayload = incoming[name]
		local ok: boolean, err: any = Libs.Define(name, payload.hash, payload.source, env)
		if not ok then
			return false, tostring(err)
		end
	end
	return true, nil
end

function Libs.Sources(): { [string]: { hash: string, source: string } }
	local out: { [string]: { hash: string, source: string } } = {}
	for name: string, entry: CacheEntry in cache do
		out[name] = { hash = entry.hash, source = entry.source }
	end
	return out
end

function Libs.Reset()
	table.clear(cache)
	table.clear(libTable)
end

return Libs
