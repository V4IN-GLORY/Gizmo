--!strict
--!optimize 2

-- Compiles and runs a chunk of Luau in the plugin's own context.
--
-- `loadstring` isn't involved and doesn't need to be: a plugin has PluginSecurity in whatever
-- DataModel it's loaded into, so it can write a ModuleScript's Source and require it. That works
-- in the edit DataModel and in a playtest alike, with LoadStringEnabled off.
--
-- Fresh every call is the whole trick: `require` caches by instance, so reusing one would hand
-- back the first run's result forever no matter what the source says now.
--
-- The scratch folder lives in CoreGui, not the place. CoreGui isn't saved, so a crash mid-run
-- leaves nothing behind to commit and nothing for Rojo to fight with.

local RunService: RunService = game:GetService("RunService")
local CoreGui = game:GetService("CoreGui")

local FOLDER_NAME = "GIZMO_Exec"
local DEFAULT_TIMEOUT = 10

local Inject = {}

local scratch: Folder? = nil
local counter = 0

local function folder(): Folder
	local existing = scratch
	if existing and existing.Parent then
		return existing
	end

	-- First call of the session also sweeps: anything already here is an orphan from a plugin
	-- reload or a Studio crash, and nothing in it was worth keeping.
	local stale = CoreGui:FindFirstChild(FOLDER_NAME)
	if stale then
		stale:Destroy()
	end

	local created = Instance.new("Folder")
	created.Name = FOLDER_NAME
	created.Parent = CoreGui
	scratch = created
	return created
end

local INJECTION_DENIED = "Studio won't let Gizmo create scripts, so run_luau can't work. Open the "
	.. "Plugins ribbon, click Plugin Management, and allow script injection for Gizmo."

-- Returns a ModuleScript holding `source`, parented into `parent` or the scratch folder in CoreGui.
function Inject.Module(source: string, parent: Instance?): (ModuleScript?, string?)
	counter += 1
	local ok, created = pcall(function()
		local module = Instance.new("ModuleScript")
		module.Name = if parent then `__GIZMO_Chunk{counter}` else `chunk{counter}`
		module.Archivable = false
		module.Source = source
		return module
	end)
	if not ok then
		return nil, `{INJECTION_DENIED} ({created})`
	end

	local module = created :: ModuleScript
	module.Parent = parent or folder()
	return module, nil
end

-- Wrapping in a function is what lets a snippet with no `return` work at all -- a ModuleScript
-- body that returns nothing is a hard require error. The wrapper stays on line 1 so a syntax
-- error still reports the snippet's own line numbers.
local function wrap(source: string, parameters: string): string
	return `return function({parameters}) {source}\nend`
end

-- Compiles without running past the top level, and hands back the callable. Separating this from
-- running is what lets a timeline check its whole payload before the playtest starts, and compile
-- each event once instead of once per firing.
function Inject.Compile(source: string, parameters: string?): (((...any) -> ...any)?, string?)
	local module, refusal = Inject.Module(wrap(source, parameters or "gizmo"))
	if not module then
		return nil, refusal
	end

	local ok, chunk = pcall(require, module)
	pcall(function()
		module:Destroy()
	end)
	if not ok then
		return nil, tostring(chunk)
	end
	return chunk :: any, nil
end

-- Returns ok plus either the snippet's return value or the failure text. `env` is handed to the
-- snippet as its `gizmo` argument.
function Inject.Run(source: string, env: { [string]: any }?, timeout: number?, waitUntil: string?): (boolean, any)
	local chunk, refusal = Inject.Compile(source)
	if not chunk then
		return false, refusal
	end

	local predicate: ((...any) -> ...any)? = nil
	if waitUntil then
		local condition: ((...any) -> ...any)?, problem: string? = Inject.Compile(waitUntil)
		if not condition then return false, `waitUntil: {problem}` end
		predicate = condition
	end

	local limit: number = timeout or DEFAULT_TIMEOUT
	local startedAt: number = os.clock()
	local environment: { [string]: any } = env or {}
	local waiting: boolean = predicate ~= nil
	local function run(): any
		if predicate then
			while not predicate(environment) do
				RunService.Heartbeat:Wait()
			end
			if os.clock() - startedAt >= limit then error(`waitUntil timed out after {limit}s. Code did not run.`) end
			waiting = false
		end
		return chunk(environment)
	end

	local ok: boolean, produced: any = false, nil
	local done: boolean = false
	local thread: thread = task.spawn(function(): ()
		ok, produced = pcall(run)
		done = true
	end)

	-- A snippet that yields forever would otherwise wedge the plugin until Studio restarts. A
	-- tight loop with no yield still hangs everything, and nothing in Luau can preempt that.
	while not done and os.clock() - startedAt < limit do
		RunService.Heartbeat:Wait()
	end
	if not done then
		pcall(task.cancel, thread)
		if waiting then return false, `waitUntil timed out after {limit}s. Code did not run.` end
		return false, `the snippet was still running after {limit}s and was cancelled`
	end

	return ok, produced
end

return Inject
