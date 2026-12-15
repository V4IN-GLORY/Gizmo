--!strict

-- The broad one. Everything the narrow builders would have done is a snippet through here.
--
-- Where it runs is the server's business, not this file's: a call naming a live context is routed
-- to the copy of the plugin loaded into that DataModel, and this same code runs there. So the only
-- choice left here is which VM inside that DataModel -- the plugin's, or the game's own.

local Buffer = require(script.Parent.Parent.Log.Buffer)
local Env = require(script.Parent.Parent.Env)
local GameVm = require(script.Parent.Parent.Exec.GameVm)
local Inject = require(script.Parent.Parent.Exec.Inject)
local Libs = require(script.Parent.Parent.Exec.Libs)
local Serialize = require(script.Parent.Parent.Exec.Serialize)

local MAX_TIMEOUT = 60
local MAX_OUTPUT_LINES = 200
local MAX_OUTPUT_CHARS = 6000

type Result = {
	content: { { type: "text", text: string } },
	structuredContent: { [string]: any }?,
	isError: boolean?,
	postProcess: { [string]: any }?,
}

local Tool = {}

Tool.Definition = {
	name = "run_luau",
	description = "Runs Luau and returns what it returned plus anything it printed. Return plain "
		.. "values, not JSON: tables, Instances and datatypes print as Luau, lists of similar tables "
		.. "print as compact rows, and a repeated path prefix is named once (P1). context picks the "
		.. "DataModel: plugin is Studio's edit session, server and client are a live playtest (start "
		.. "one with the playtest tool first). vm = game shares the running game's require cache, the "
		.. "only way to see the state a module has built up. Helpers on `gizmo`: Find(roots?, "
		.. "classOrPredicate?) lists descendants, of the place's services by default; Rows(instances, "
		.. "{\"Name\", \"path\", \"lines\", label = function(instance)}) gives one row per instance, nil "
		.. "where a property is missing; Count(instances) counts by ClassName; Grep(scriptOrSource, "
		.. "luaPattern) returns \"line: text\" matches; Tool(name, args) calls another Gizmo tool. "
		.. "Example: return gizmo.Rows(gizmo.Find(nil, \"LuaSourceContainer\"), {\"path\", \"ClassName\", "
		.. "\"lines\"}). To get bytes onto disk without printing them, return { postProcess = { kind = "
		.. "\"file\", name = \"x\", ext = \"bin\", data = <base64 string> } } and the server writes "
		.. "~/.gizmo/files/x.bin (ext: bin, json, txt, csv, obj, glb, gltf, rbxm).",
	inputSchema = {
		type = "object",
		properties = {
			code = {
				type = "string",
				description = "Luau source. Runs as a function body, so `return` works and is how "
					.. "you get a value back.",
			},
			context = {
				type = "string",
				description = "Which DataModel. Defaults to plugin.",
				enum = { "plugin", "server", "client" },
			},
			player = {
				type = "integer",
				description = "Which test client, 1-based. Only meaningful with context client.",
				minimum = 1,
				maximum = 8,
			},
			vm = {
				type = "string",
				description = "plugin (default) or game. game shares the running scripts' require "
					.. "cache, so require(SomeModule) hands back the live one rather than a fresh "
					.. "copy. Needs a playtest, and the result is rendered to text on the game's "
					.. "side, so only the text comes back.",
				enum = { "plugin", "game" },
			},
			waitUntil = {
				type = "string";
				description = "Optional read-only Luau body. Return truthy when ready, then code runs once. Shares timeoutSeconds. Plugin VM only.";
			};
			format = {
				type = "string",
				description = "text (default) or json. json returns structuredContent {ok, value, logs, truncated?} for programmatic filtering.",
				enum = { "text", "json" },
			},
			timeoutSeconds = {
				type = "number",
				description = "Give up after this long. Defaults to 10, max 60.",
				minimum = 1,
				maximum = MAX_TIMEOUT,
			},
		},
		required = { "code" },
	},
	example = 'gizmo.run_luau({code: "return gizmo.Count(gizmo.Find(workspace))"})',
	tags = { title = "Run Luau", destructive = true },
	timeoutMs = 70000,
}

-- MessageOut lands one or two frames after the print that caused it, so the snippet's last lines
-- would be missing without waiting until a frame goes by with nothing new.
local OUTPUT_SETTLE = { minFrames = 3, maxFrames = 15 }

local function WaitForOutputToSettle()
	for frame = 1, OUTPUT_SETTLE.maxFrames do
		local writtenBefore: number = Buffer.written
		task.wait()
		if frame >= OUTPUT_SETTLE.minFrames and Buffer.written == writtenBefore then
			return
		end
	end
end

local function capLoggedLines(logged: { { severity: string, text: string } }): ({ string }, boolean)
	if #logged == 0 then
		return {}, false
	end

	local raw: { string } = table.create(#logged)
	for _, entry in logged do
		table.insert(raw, `  [{entry.severity}] {entry.text}`)
	end

	local truncated = false
	local kept: { string } = raw
	if #raw > MAX_OUTPUT_LINES then
		truncated = true
		local headCount = math.floor(MAX_OUTPUT_LINES * 0.6)
		local tailCount = MAX_OUTPUT_LINES - headCount
		local dropped = #raw - MAX_OUTPUT_LINES
		kept = {}
		for i = 1, headCount do
			table.insert(kept, raw[i])
		end
		table.insert(kept, `  …(+{dropped} lines dropped; use get_logs for full output)`)
		for i = #raw - tailCount + 1, #raw do
			table.insert(kept, raw[i])
		end
	end

	local joined = table.concat(kept, "\n")
	if #joined > MAX_OUTPUT_CHARS then
		truncated = true
		local half = math.floor(MAX_OUTPUT_CHARS * 0.6)
		local tail = MAX_OUTPUT_CHARS - half
		local omitted = #joined - MAX_OUTPUT_CHARS
		return {
			`{string.sub(joined, 1, half)}\n  …(+{omitted} chars dropped; use get_logs for full output)\n{string.sub(joined, #joined - tail + 1)}`,
		}, true
	end

	return kept, truncated
end

function Tool.Run(arguments: {
	code: string?,
	vm: string?,
	timeoutSeconds: number?,
	waitUntil: string?,
	format: string?,
	_libs: { [string]: Libs.LibPayload }?,
	_libsDeleted: { string }?,
	_defineLib: { name: string, hash: string, source: string }?,
}): Result
	-- Server-initiated library definition/compile check
	local defineLib = arguments._defineLib
	if type(defineLib) == "table" and type(defineLib.name) == "string" and type(defineLib.source) == "string" then
		local okDef, exportsOrErr = Libs.Define(defineLib.name, tostring(defineLib.hash or ""), defineLib.source, Env.Proxy)
		if not okDef then
			return { content = { { type = "text", text = tostring(exportsOrErr) } }, isError = true }
		end
		local payload = { ok = true, value = { name = defineLib.name, exports = exportsOrErr }, logs = {} }
		return {
			content = { { type = "text", text = `defined lib {defineLib.name}` } },
			structuredContent = payload,
		}
	end

	-- Sync any updated/new libraries shipped by the server before executing the snippet
	if arguments._libs ~= nil or arguments._libsDeleted ~= nil then
		local okSync, syncErr = Libs.Sync(arguments._libs, arguments._libsDeleted, Env.Proxy)
		if not okSync then
			return { content = { { type = "text", text = tostring(syncErr) } }, isError = true }
		end
	end

	local code = arguments.code
	if type(code) ~= "string" or code == "" then
		return { content = { { type = "text", text = "code must be a non-empty string" } }, isError = true }
	end

	local waitUntil: string? = arguments.waitUntil
	if waitUntil ~= nil and (type(waitUntil) ~= "string" or waitUntil == "" or arguments.vm == "game") then
		return { content = { { type = "text", text = "waitUntil needs a Luau body and the plugin VM" } }, isError = true }
	end

	local timeout = math.clamp(arguments.timeoutSeconds or 10, 1, MAX_TIMEOUT)
	local cursor = Buffer.written

	local ok: boolean
	local rendered: string
	local produced: any = nil
	local directive: { [string]: any }? = nil

	if arguments.vm == "game" then
		ok, rendered = GameVm.Run(code)
		produced = rendered
	else
		ok, produced = Inject.Run(code, Env.Proxy, timeout, waitUntil)
		-- A snippet asks for work on the Gizmo server -- writing a Canvas recording out as a PNG, or
		-- its own bytes out as a file -- by returning a table with a postProcess field. It rides back untouched.
		directive = if ok and type(produced) == "table" then produced.postProcess else nil

		if directive then
			rendered = `a {tostring(directive.kind)} job for the Gizmo server to finish`
		elseif ok then
			rendered = Serialize.Render(produced)
		else
			rendered = tostring(produced)
		end
	end

	WaitForOutputToSettle()
	local logged = Buffer.Since(cursor)
	local cappedLines, logsTruncated = capLoggedLines(logged)

	local parts = { if ok then `returned: {rendered}` else `error: {rendered}` }
	if #cappedLines > 0 then
		-- Studio logs everything to one place, so a noisy game script can land in here too.
		table.insert(parts, `output during the run:\n{table.concat(cappedLines, "\n")}`)
	end

	local structured: { [string]: any }? = nil
	if arguments.format == "json" and not directive then
		structured = {
			ok = ok,
			value = if ok then Serialize.ToJsonValue(produced) else tostring(produced),
			logs = cappedLines,
		}
		if logsTruncated then
			(structured :: { [string]: any }).truncated = true
		end
	end

	return {
		content = { { type = "text", text = table.concat(parts, "\n\n") } },
		structuredContent = structured,
		isError = not ok,
		postProcess = directive,
	}
end

return Tool
