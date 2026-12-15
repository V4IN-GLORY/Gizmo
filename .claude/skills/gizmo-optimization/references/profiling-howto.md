# Profiling how-to — operating `profile_scripts`, `sections`, and LibMP

Use this reference for measurement setup and LibMP details. See [candidate workflow](candidate-workflow.md) for decisions about targets, rollout, and rollback.

### Building fake data

`setup` is a Luau body that runs once and `return`s the function to hammer. It runs in the
**game VM** by default, so `require(game.ServerScriptService.Combat)` gives you the live module
with whatever state the game built — the same instance the game's own scripts hold.

Ways to get realistic arguments, most to least realistic:

1. **Capture real ones.** Server-side `gizmo.Remotes.WatchAll(game.ReplicatedStorage.Remotes)`,
   play for a few seconds (or drive input from a client timeline event), then
   `gizmo.Remotes.Shapes()` gives a real sample argument set per remote. Copy those into `setup`.
2. **Use what's in the world.** In Play Solo there's a player and a character:
   `local char = game.Players:GetPlayers()[1].Character`. Rigs in `ServerStorage` can be
   `:Clone()`d into Workspace inside `setup` (they live in the playtest only; nothing is saved).
3. **Build tables shaped like the real state.** Read the module with `vm = "game"` first
   (`return SomeModule.State`) to see the real shape, then construct one.
4. **Vary per call.** The function you return receives the call index: `return function(i) ... end`
   — use it to pick a different entity, different position, or rotate through a pool, so a cache
   inside the function doesn't turn your benchmark into a cache-hit benchmark.

```lua
-- a setup body that hammers a hit-resolve against a pool of dummies
local Combat = require(game.ServerScriptService.Combat)
local pool = {}
for i = 1, 8 do
    local rig = game.ServerStorage.Rigs.Dummy:Clone()
    rig:PivotTo(CFrame.new(i * 6, 5, 0))
    rig.Parent = workspace
    pool[i] = rig
end
local attacker = game.Players:GetPlayers()[1].Character
return function(i)
    Combat.ResolveHit(attacker, pool[(i % #pool) + 1], "Sword")
end
```

Things that will bite:

- **Side effects accumulate.** 500 `ResolveHit`s might kill every dummy on call 3 and then
  early-return for the other 497 — then you've profiled the early return. Reset in the function
  (`humanoid.Health = 100`) or pick data that doesn't saturate.
- **Yielding functions.** If the function yields (`task.wait`, `:WaitForChild`, a remote
  `InvokeClient`), the profiler scope ends at the yield and the call takes longer than a frame.
  You'll see small scopes and a long wall time. Use `gizmo.Bench.Run` for wall time on those, and
  profile the non-yielding sub-functions instead.
- **`vm = "plugin"`** gives a fresh module copy with none of the game's state. Only for pure
  functions. It does put `gizmo` in scope, if you want `gizmo.Bench` or `gizmo.Remotes` in `setup`.

### Hammering a block that is not a function

Most of the cost in a god-script is not in a function you can name. It is the **body of a per-tick
handler**, the **inside of a `for` over entities**, a section that closes over twenty upvalues and
early-returns the moment anything is nil. You still have to fire it — and you still have to fire it
at its real rate. Three routes, in order of fidelity. Try them in this order.

**1. `sections` on the live code — highest fidelity, use it whenever you can.** Bracket the lines in
the script Studio is showing; the real block runs with the real state at the real cadence, and you
just get a scope. Put a section *inside* a loop body for per-iteration cost, and *around* the loop
for the total, in the same call. Limits: the block has to occur naturally often enough to sample,
you cannot choose its rate, and a range containing an early `return` gives a scope that ends at the
return (so put the pair inside the branch instead).

**2. `autoSections` — when the hot thing is a named local function** inside the script. It becomes
`Script.fn` in the report. Never on a multi-thousand-line script (the rewrite goes back through the
plugin socket and can hang the bridge).

**3. Extract-and-hammer — when neither can reach it.** Copy the block into a `setup` body, rebind
its upvalues to real handles, stub what must not run six hundred times, and return it as the
function to hammer. This is a *reproduction*, not the real thing, and the whole procedure below is
about keeping it honest.

#### Extract-and-hammer, step by step

**Step 1 — list the closure's inputs.** Every identifier the block reads that it does not declare
itself is an upvalue, and most of them are handles you can get in `setup`:

| upvalue | how to bind it |
|---|---|
| the entity (`Character`, `Humanoid`, `Player`, a rig) | take a **live one** from the world — not a fresh dummy. The whole point is its real size and shape |
| a required module | `require` it; in the game VM you get the live module with the game's own state |
| a service or an asset folder | index it directly |
| a config table or constant list | read it off the live script's module if it is reachable; otherwise copy it verbatim from the source, which is fine because it is data, not logic |
| a flag or timer local (`lastbeat`, `HoldM1`, `Gripping`) | declare it in `setup` and set the value that drives the branch you care about |
| a value that must change per call | use the call index — `return function(i) ... end` — or you benchmark a cache hit |

**Step 2 — make it not error, and only as much as you have to.** A copied block errors because
something it expected is missing. Fix the cause, not the symptom:

- **a missing child** the block reads → create it on the throwaway entity with the name it looks for.
  `Instance.new("Folder")` named `"Stun"` costs nothing and unlocks the whole branch.
- **a missing asset** → any instance of the right class with plausible properties.
- **a remote or an effect** → leave it. It is part of the cost you are measuring.
- **something you must not repeat 600 times** → **stub it** with a local no-op: a DataStore write, a
  `Player:LoadCharacter()`, a `:Destroy()` of the thing the next iteration reads, a teleport, a
  purchase. Stubbing is correct here — and it biases the number *down*, so say so.
- **an early `return` that skips the expensive half** → drive the branch deliberately and **count
  it** (Step 3).
- **a `pcall` around the interesting part** → a copied block that throws is silently a cheap
  benchmark. Temporarily replace it with a direct call in the copy so the error surfaces.

**Step 3 — prove it ran the code you think it did.** This is the step everyone skips and the reason
"the numbers look impossibly small" is a gotcha in the main skill. Put a counter inside the copied
block and compare it with the calls the tool reports:

```lua
local ran, calls = 0, 0
return function(i)
    calls += 1
    -- ... copied block, with the expensive path driven by the state you set up ...
    ran += 1                       -- put this INSIDE the branch you care about, not outside
end
-- after the run: ran should equal calls (or the fraction you expect). If it is 0,
-- you profiled the early return. Change the setup, not the block.
```

**Step 4 — fire it at the real rate, with entity-sized data.** 5–20 calls/second for anything a
beat, a tick, a remote or a player drives (main skill, *targets*). If the block is a **loop body**,
the loop is the *multiplier*, so hammer the body and then multiply:

    per-call us x iterations per tick x rate x entities = ms/s

Or wrap the body in a `for` inside the returned function and measure the whole loop, which also
catches per-iteration allocation. Either way, watch the **hoisting trap**: if the original hoisted
something outside the loop (a lookup, a table, a position), your copy pays for it on every iteration
and will read as more expensive than the real code. Hoist it in the copy too, or say you did not.

**Step 5 — long blocks: plant them, do not paste them.** A `setup` string that is hundreds of lines
is fragile. Put the extracted block in a ModuleScript, plant it via `try_scripts` or the Step 10
timeline, and `require` it from a three-line `setup`. That also lets you hammer it from a
`run_timeline` event with `gizmo.Profile.Hammer`, which is where old-vs-new comparisons belong.

**Step 6 — the faithfulness ledger.** A copied block is a reproduction, and the report has to say so.
Give it a short table — it takes thirty seconds and it is the difference between a measurement and a
guess:

| what | real / stubbed / faked | which way it biases |
|---|---|---|
| the entity | real, live character with 538 descendants | — |
| `Collector:AddItem` | stubbed to a no-op | **under**-reads: the real call schedules a destruction |
| the branch | driven by setting `ShiverStacks = 1` | matches the real trigger |
| the cache | warm from the first call | **under**-reads: cold calls do real work |
| `FireAllClients` | left in | over-reads if clients are absent to receive it |

Then quote the figure with that caveat attached, and never present an extracted block as though it
were the live function.

### Sizing the load

**The call rate decides whether the result means anything.** A body the game fires 10x/s has to be
hammered at 10x/s. `calls: 600, seconds: 2` is 300/s, and at 300/s you are measuring a load the game
never produces: caches stay warm, the collector does not run inside the window, and a 40 us body reads
as 12 ms/frame in the report while really costing 0.4 ms/s. Size `calls` so `calls / seconds` is the
real cadence — 5–20/s for anything a beat, a tick, a remote or a player drives — and size the data
like the real thing (the whole 550-descendant character, the real model, real captured argument
shapes). Then convert every result the same way:

    per-call us x calls/s x live instances = ms/s

and rank the offenders by that ms/s. Per-call microseconds on their own do not tell you what to fix;
the ranked ms/s list does. Write that list down before you write any candidate.

The capture holds `frameLimit` frames, max 256. At 60 fps 128 frames is ~2.1s, 256 is ~4.3s.
Anything earlier is evicted and you'll be reading the tail of your load. So:

- `seconds` ≤ frames / 60. Default 2s with 128 frames is the right pairing. (The 60 is a
  playtest's frame rate; the edit DataModel runs far faster, which is why a capture taken there
  covers less wall time than you'd expect.)
- `calls / (seconds * 60)` is calls per frame; the tool computes it unless you set `perFrame`.
  20 calls per frame at 0.5ms each is 10ms per frame — visible, but not a lockup. If you want
  the "one call a frame, what does it cost" number instead, set `perFrame = 1` and lower `calls`.
- More frames means a bigger dump. Past ~4.5 MB it won't fit one socket message and the tool
  says so; lower `frameLimit` or raise `GIZMO_MAX_MESSAGE_MB` on the server.
- `warmup` (default 5) runs first so the first-call lazy init isn't in the numbers.

### Capturing without costing frames

A capture is work the game pays for, in the frame it happens. Get it wrong and the hitch you
measure is your own, or players feel your profiling. `profile_scripts` and `Profile.*` already
size and clean up their captures; these rules are for LibMP code you write yourself (a
`run_luau` snippet, a timeline event, a capturer left in the game). Each has a working example
in `references/examples/`.

- **The snapshot is one synchronous copy.** `CaptureToBufferSync()` copies the whole ring in one
  call, so the frame that calls it pays for every frame in the ring. Set the frame limit to what
  you'll read, before capturing: 16 for a periodic in-game check (`08`, `09`), 64 for a window
  you'll ship out (`10`), 128-256 only for a one-off deep dump where one hitch is fine. Changing
  the limit clears counter history, so set it once, up front.
- **Capture off between windows.** Recording costs every frame it's on. Keep the profiler on and
  `EnableCapture(false)`; for a window, `EnableCapture(true)`, `RunService.Heartbeat:Wait()` once
  per frame you want, `EnableCapture(false)`, then snapshot (`10`). Leave capture running only
  when you need frames from *before* the trigger (a spike you can't predict), and then keep the
  ring at 16 (`08`).
- **Never walk a capture in one frame.** A full iterator pass over 128 frames is a hitch of its
  own, from `server`, `client` and `plugin` alike, since they share the process. Open a session
  from the snapshot buffer, step the iterator a fixed number of times per `Heartbeat` (`09` does
  150), and don't take the next snapshot until the walk is done. From `run_luau`, open from a
  snapshot, never `OpenFromLiveData`.
- **In Studio, walk it after the playtest stops.** `CaptureToSlotSync(1)` stores the capture in
  slot 1 (of 4) without making a Luau buffer, and slots survive Play → Edit. Capture during the
  test, stop it, then `Session.OpenFromSlot(1)` in Edit mode, where nothing is running to hitch.
  `ResetSlot(1)` once the session is disposed.
- **Heavy analysis goes offline.** Write the buffer out as `.gprx` and walk it in Lute with the
  same API (`10` posts it to a Lute endpoint; `diff-captures.luau` compares two). Only the
  numbers come back into the game. `buffer.tostring` on a big dump allocates the whole thing
  again as a string, so keep the frame limit small, and pass
  `{ ContainerFormat = LibMP.Enums.ContainerFormat.Compressed }` to `CaptureToBufferSync` for
  anything you send over the network.
- **More than 256 frames is a stream, not a bigger ring.**
  `LibMP.Experimental.V1.StartMemoryStream(slot)` records for minutes into a slot; `StopStream()`,
  then open the slot on the next frame. The capture comes back in segments (the "long-capture
  segments" example in `references/libmp-guide.md`). On a live client, `SetMemTargetMB` lowers
  the profiler's memory use at the cost of history.
- **Slots, compression, streams and `SetMemTargetMB` are LibMP 1.1** (the 2026-10-08 release,
  bundled here). If `LibMP.Control.CaptureToSlotSync` is nil, the place has an older module: use
  the buffer path, and offer to swap the module for `LibMP.luau` from this skill (that's a change
  to the place, so ask).
- **Let it settle first.** `09` and `10` wait 5-10 s before the first capture, so join and load
  spikes don't fill the ring and get read as the steady state.
- **Clean up on every path.** Iterators, then the session, `:Dispose()`d, including the early
  return when `OpenFromBuffer` fails (every example does `if session then session:Dispose() end`).
  Turn capture off when you're done. `LibMP.GetMemUsed()` climbing means a leaked session or array.

### Sections — what they can and can't do

A section is `debug.profilebegin(label)` inserted **before** `fromLine` and `debug.profileend()`
inserted **after** `toLine`, in the Source Studio currently shows. Rules:

- Lines are 1-based and inclusive, against the Source **before** any instrumentation — several
  sections on one script are merged in one pass and can nest or sit side by side.
- Wrap **whole statements**. Ending inside an `if`/`for`/`function` body produces a syntax error
  and the playtest script fails to compile — you'll see it in `get_logs { context = "server" }`.
- Don't put a section around a range that can `return` early: the `profileend` is skipped. The
  engine closes open scopes when the thread yields or finishes, so it won't wedge the profiler,
  but the scope you read is wrong. Put the section *inside* the branch instead.
- A section inside a loop body gives you per-iteration scopes (`n` = iterations); around the loop
  gives one scope per call. Both are useful; the inner one tells you the per-iteration cost, the
  outer one the total. Do both in one call.
- A section across a yield gets split at the yield.
- Line numbers in error stack traces during the run are off by the number of inserted lines
  above them. Only during the run.
- The running playtest keeps the instrumented copies until it stops; Studio's Source is already
  back. That's harmless (they're just profiler calls) but it means a second `profile_scripts`
  without `sections` still shows the old labels until the playtest restarts.

### Ranking `prim.*` labels from a capture

To rank primitives from the capture yourself — one snippet, when the summary isn't enough:

```lua
-- self time per prim.* label across all threads, sorted
local session = gizmo.Profile.Session()
local tickToMs = session:FetchGlobalDesc().TickToMsCpu
local ids = session:FindTimerIds("::prim.*")
local total = {}
local iter = session:CreateLogIterator()
iter:Configure({ SkipGpuThreads = true, SkipEvents = true, EmitThreadFrameEnd = true, TimerIds = ids })
local state = iter:GetState()
iter:RewindTo(session:GetFrameIdMin(), session:GetFrameIdMax())
while iter:Step() do
    if state:IsExit() and not state:ThreadStackIsUnderflowed() then
        local el = iter:GetCurrentThreadStackElement(state:ThreadStackDepth())
        local name = session:FetchTimerDesc(state:TimerId()).TimerName
        local t = total[name] or { ms = 0, n = 0 }
        t.ms += (state:Timestamp() - el:EnterTimestampFrameLocal()) * tickToMs
        t.n += 1
        total[name] = t
    end
end
iter:Dispose(); session:Dispose()
local rows = {}
for name, t in total do table.insert(rows, string.format("%-14s %8.2fms  n=%-6d %.1fus/call", name, t.ms, t.n, t.ms / t.n * 1000)) end
table.sort(rows, function(a, b) return tonumber(a:match("([%d%.]+)ms")) > tonumber(b:match("([%d%.]+)ms")) end)
return table.concat(rows, "\n")
```

`TimerIds = ids` is what keeps this cheap — it walks the `prim.*` scopes only, not the whole log.
A `prim.*` label that nests inside another (`prim.Find` inside a `prim.Walk` filter) counts its
time in both; that is inclusive, and it is what you want for "what does this primitive cost the
frame", but say so when you quote the numbers.

### Reading the report

```
== Combat.ResolveHit ==
600 calls in 2.01s
capture: 128 frames over 2140ms -- CPU frame mean 16.7ms, p95 24.1ms, max 41.3ms (frame 87 / abs 12345)
Luau heap: 41.2 MB -> 47.9 MB (+6.7)

your labels (inclusive):
  ::Combat.ResolveHit        600 calls  total 1810.20ms  avg 3.02ms  max 9.80ms  worst frame 31.10ms (frame 87 / abs 12345)
  ::ResolveHit.partScan      600 calls  total 1602.11ms  avg 2.67ms  max 9.10ms  worst frame 28.00ms (frame 87 / abs 12345)
  ::ResolveHit.applyDamage   600 calls  total   96.40ms  avg 0.16ms  max 0.90ms  worst frame  2.10ms (frame 40 / abs 12298)

top 15 scopes by self time, all CPU threads (inclusive in brackets):
   1.  1590.30ms  ::ResolveHit.partScan   [Script]  (incl 1602.11ms)  n=600  max 9.10ms
   2.   402.10ms  Physics/stepWorld       [Physics] (incl 640.00ms)   n=128  max 8.20ms
   3.   210.55ms  $Script                 [Script]  (incl 2030.00ms)  n=1930 max 12.00ms
   4.   180.00ms  Lua/GC                  [Lua]     ...
   ...

slowest frames and what filled them (self time):
  frame 87 / abs 12345: 41.30ms -- ::ResolveHit.partScan 28.00ms, Physics/stepWorld 6.10ms, Lua/GC 3.20ms, ...
```

How to read it:

- **Self time** is what a scope spent *not* in a child scope. Inclusive is self + children. Rank by
  self; a parent with big inclusive and small self is just a container. Your function label's
  inclusive is the whole call; the section labels under it tell you which part.
- **Worst frame** is the number a player feels. 3ms average with a 31ms worst frame is a hitch,
  not a steady cost — look at what else is in that frame (the "slowest frames" list) before
  blaming the function: GC, physics, a replication burst, all land in the same frame.
- **Your labels come back as `::label`** — the engine files every `debug.profilebegin` scope
  under a `::` prefix. The report's "your labels" block matches them with or without it; when you
  search a session yourself, `FindTimerId("::ResolveHit.partScan", true)` is the exact name.
- **`Sleep` [Runtime] at the top of the self-time list** is the engine idling until the next
  frame — headroom, not cost. If it's the biggest thing, the load you sent wasn't heavy enough to
  matter at this frame rate. Ignore it and read the next rows; don't try to optimize it away.
- **`$Script`** is every un-labelled Luau scope — the engine can't tell you which script.
  Big `$Script` self time means there's hot code you haven't labelled yet. Add sections.
- **`Lua/GC` / `Luau/GC`** climbing with a rising heap delta means the function allocates. The fix is
  in the allocation, not in the GC.
- **Heap delta** over 2 seconds is a leak or churn. +6.7 MB for 600 calls is ~11 KB a call —
  look for tables/strings/instances created per call.
- **Frame ids**: `frame N` is the index in the capture, `abs M` is the engine's frame number. Use
  both when you tell the user; abs is what the MicroProfiler UI shows.
- **Physics/Render/Network groups** in the top list that have nothing to do with your load are
  the baseline cost of the place. Note them but don't chase them in a script pass; if
  `Physics/stepWorld` is 40% of every frame, that's a separate conversation about the map.
- `n=` is closed scope instances; scopes still open at a frame boundary count their time in that
  frame but not in `n`.
- `errored` in the load line means your fake data hit an error path — you profiled the error
  path. Fix `setup` and rerun.

### Digging deeper

The last capture stays in memory in the context that took it. `run_luau { context = "server" }`
(plugin VM — the default) gets these — and if you already know you'll want two of them, put both
in one snippet returning one table:

```lua
local session = gizmo.Profile.Session()          -- LibMP session over the last capture
local lib = gizmo.Profile.LibMP()                -- the LibMP module itself
local report = gizmo.Profile.Analyze(gizmo.Profile.LastBuffer, { labels = { "X" }, top = 40 })
return gizmo.Profile.Summarise(report)
```

Useful LibMP snippets against that session (everything on `session` is `:` calls; constructors are `.`):

```lua
-- the scope tree of one frame, one thread, indented -- what actually ran in the spike
local frameId = 87
local tickToMs = session:FetchGlobalDesc().TickToMsCpu
local iter = session:CreateLogIterator()
iter:Configure({ SkipGpuThreads = true, SkipEvents = true, EmitThreadFrameEnd = true })
local state = iter:GetState()
local lines = {}
iter:RewindTo(frameId, frameId)
while iter:Step() do
    if state:IsExit() and not state:ThreadStackIsUnderflowed() and not state:ThreadStackWasOverflowed() then
        local depth = state:ThreadStackDepth()
        local el = iter:GetCurrentThreadStackElement(depth)
        local ms = (state:Timestamp() - el:EnterTimestampFrameLocal()) * tickToMs
        if ms > 0.2 then
            local name = session:FetchTimerDesc(state:TimerId()).TimerName
            local thread = session:FetchThreadDesc(state:ThreadId()).ThreadName
            table.insert(lines, string.rep("  ", depth) .. string.format("%.2fms %s [%s]", ms, name, thread))
        end
    end
end
iter:Dispose()
session:Dispose()
return table.concat(lines, "\n")
```

```lua
-- every counter under Luau, last value -- memory by category
local out = {}
local cIter = session:CreateCounterIterator()
local cState = cIter:GetState()
cIter:Configure({ RootCounterIds = { session:FindCounterId("**/Luau") } })
while cIter:Step() do
    local id = cState:CounterId()
    local sample = session:FetchLastCounterSample(id)
    table.insert(out, string.rep("  ", cState:RelativeLevel()) .. session:FetchCounterDesc(id).CounterName
        .. " = " .. (sample and string.format("%.2f", sample.Value) or "-"))
end
cIter:Dispose()
session:Dispose()
return table.concat(out, "\n")
```

```lua
-- per-frame time of one timer across the capture, to see whether it's steady or spiky
local timerId = session:FindTimerId("ResolveHit.partScan", true)
local tickToMs = session:FetchGlobalDesc().TickToMsCpu
local perFrame = {}
local iter = session:CreateLogIterator()
iter:Configure({ SkipGpuThreads = true, SkipEvents = true, EmitThreadFrameEnd = true, TimerIds = { timerId } })
local state = iter:GetState()
iter:RewindTo(session:GetFrameIdMin(), session:GetFrameIdMax())
while iter:Step() do
    if state:IsExit() and not state:ThreadStackIsUnderflowed() then
        local el = iter:GetCurrentThreadStackElement(state:ThreadStackDepth())
        local f = state:FrameId()
        perFrame[f] = (perFrame[f] or 0) + (state:Timestamp() - el:EnterTimestampFrameLocal()) * tickToMs
    end
end
iter:Dispose()
session:Dispose()
return perFrame
```

LibMP cheat sheet, the parts you'll use:

- `LibMP.Control` — `:EnableProfiler(b)`, `:EnableCapture(b)`, `:SetFrameLimit(n ≤ 256)`,
  `:CaptureToBufferSync(params?) -> buffer`, `:CaptureToSlotSync(1..4, params?)`,
  `:SaveSlotToBuffer(slot)`, `:ResetSlot(slot)`, `:SetMemTargetMB(mb)`, `:ShowUI(b)` (Studio
  overlay), `:IsBackendReady()`.
- `LibMP.Session.OpenFromBuffer(buf)` / `.OpenFromSlot(slot)` / `.OpenFromLiveData()` /
  `.OpenFromFile(path)` (Lute only, `.gprx` or `.x.html`).
  Always `session:Dispose()`; iterators first.
- `session:GetFrameIdMin()/Max()`, `:FetchFrameDesc(id)` → `TickStartCpu, TickEndCpu, FrameAbsoluteId,
  IsIncomplete`; `:FetchGlobalDesc().TickToMsCpu` converts ticks to ms.
- `:FindTimerId(mask, caseSensitive)`, `:FindTimerIds("*physics*|*render*")`, `:FetchTimerDesc(id)`
  → `TimerName, GroupId`; `:FetchGroupDesc(id).GroupName`; `:FetchThreadDesc(id).ThreadName`.
- `:FindCounterId("**/Luau/heap")` (glob paths: `*` one level, `**` any depth, `name$` leaf,
  `a|b` union); `:FetchCounterSamples(id)` → `{ {FrameId, Value} }`; `:FetchLastCounterSample(id)`.
- `:CreateLogIterator()` → `:Configure({ StartFrameId, EndFrameId, SkipGpuThreads, SkipEvents,
  EmitThreadFrameEnd, ThreadIds, GroupIds, TimerIds, SkipTimerIds })`, `:RewindTo(a, b)`, `:Step()`,
  `:GetState()` (one view, read on every step: `IsEnter/IsExit/IsThreadFrameEnd/IsFrameBoundary`,
  `FrameId/FrameAbsoluteId/ThreadId/TimerId/Timestamp/ThreadStackDepth/ThreadStackIsUnderflowed/
  ThreadStackWasOverflowed`), `:GetCurrentThreadStackElement(level)` → `EnterTimerId/EnterTimestamp/
  EnterTimestampFrameLocal/EnterFrameId`.
- Scopes cross frames: use `EnterTimestampFrameLocal` (clamped to the frame start) and handle
  `IsThreadFrameEnd` for scopes still open — that's what `Profile.Analyze` does.
- `Fetch*` returns plain tables (use these). `Get*` returns views invalidated by the next call —
  don't hold them.
- Automatic script scopes are `$Script`; only `debug.profilebegin` labels carry your names. The
  old docs blamed that on scope labels being unreadable; 1.1 reads them (`Configure({
  TrackScopeLabels = true })`, `iter:GetCurrentScopeLabelCount()`, `:FetchCurrentScopeLabel(i)`),
  so check a `$Script` scope's labels for the script name before giving up on attribution.

Offline: the `.gprx` in `~/.gizmo/profiles/` opens in Lute (github.com/luau-lang/lute) with
`require("./LibMP").Session.OpenFromFile(path)` and the same API. Use it when the capture is
bigger than you want to hold in Studio, or to diff two captures side by side. `OpenFromFile`
also takes a MicroProfiler `.x.html` dump, so a capture the user saved from the MicroProfiler
menu works too.

### Measuring a slope (Step 4)

Run the sampler at three points about a minute apart; the slope in µs per second of uptime is the finding.

```lua
-- context = "server". Run this at three points, about a minute apart.
local RS = game:GetService("RunService")
local t, n = {}, 0
local c = RS.Heartbeat:Connect(function(dt) t[#t+1] = dt; n += 1 end)
while n < 120 do RS.Heartbeat:Wait() end
c:Disconnect()
table.sort(t)
local sum = 0
for _, v in ipairs(t) do sum += v end
return string.format("uptime=%.1f mean=%.3f p50=%.3f p95=%.3f",
  workspace.DistributedGameTime, sum/#t*1000, t[60]*1000, t[114]*1000)
```

Pricing one leaked item per frame — the `recovered` arm is what separates the per-item cost from the GC pulse of allocating them:

```lua
-- what does one leaked connection cost per frame?
local RS = game:GetService("RunService")
local function measure(frames)
  local t, n = {}, 0
  local c = RS.Heartbeat:Connect(function(dt) t[#t+1] = dt; n += 1 end)
  while n < frames do RS.Heartbeat:Wait() end
  c:Disconnect()
  table.sort(t)
  local s = 0
  for _, v in ipairs(t) do s += v end
  return s/#t*1000
end
local base = measure(60)
local conns = {}
for i = 1, 10000 do conns[i] = RS.Stepped:Connect(function() end) end
task.wait(0.6)
local loaded = measure(60)
for i = 1, 10000 do conns[i]:Disconnect() end
conns = nil
task.wait(0.6)
local recovered = measure(60)   -- must return to `base`, or you measured GC, not the connections
return string.format("base=%.2f +10k=%.2f recovered=%.2f", base, loaded, recovered)
```

### The Step 10 timeline — plant, hammer, compare, prove, in one call

```json
{
  "players": 1,
  "keepOpen": true,
  "events": [
    {
      "at": 0, "context": "server", "blocking": true, "label": "plant + hammer + compare + prove",
      "code": "local SS = game:GetService('ServerStorage')\n\n-- 1. the candidate, playtest-only\nlocal m = Instance.new('ModuleScript')\nm.Name = 'Combat_Candidate'\nm.Source = [==[\n... the whole module with the fix applied ...\n]==]\nm.Parent = SS\n\n-- 2. one setup body, both versions -- only the require differs\nlocal setup = [[\n  local pool = {}\n  for i = 1, 8 do\n    local rig = game.ServerStorage.Rigs.Dummy:Clone()\n    rig:PivotTo(CFrame.new(i * 6, 5, 0)); rig:SetAttribute('GizmoTest', true); rig.Parent = workspace; pool[i] = rig\n  end\n  local attacker = game.Players:GetPlayers()[1].Character\n  return function(i)\n    local target = pool[(i % #pool) + 1]\n    target.Humanoid.Health = 100\n    M.ResolveHit(attacker, target, 'Sword')\n  end\n]]\nlocal old = 'local M = require(game.ServerScriptService.Combat)\\n' .. setup\nlocal new = 'local M = require(game.ServerStorage.Combat_Candidate)\\n' .. setup\n\n-- 3. warm both, then the run that counts\ngizmo.Profile.Hammer({ { label = 'warm.old', setup = old, calls = 50, seconds = 0.5 }, { label = 'warm.new', setup = new, calls = 50, seconds = 0.5 } }, { dump = false, top = 1 })\nlocal text, failed, outcomes = gizmo.Profile.Hammer({\n  { label = 'ResolveHit.old', setup = old, calls = 600, seconds = 2 },\n  { label = 'ResolveHit.new', setup = new, calls = 600, seconds = 2 },\n}, { name = 'combat-compare', top = 12, labels = { 'ResolveHit.partScan', 'ResolveHit.applyDamage' } })\nctx.report = text\nlocal delta = gizmo.Profile.Compare(outcomes['ResolveHit.old'], outcomes['ResolveHit.new'])\nctx.delta = { text = delta.text, better = delta.better, perCall = delta.perCall, worstFrame = delta.worstFrame, allocation = delta.allocation }\n\n-- 4. same inputs into both: returns, errors, state, broken-argument probes\nlocal ok, equiv = gizmo.Game.Eval([[\n  local Equiv = require(game.ServerScriptService.__GIZMO_Equiv)\n  local Old = require(game.ServerScriptService.Combat)\n  local New = require(game.ServerStorage.Combat_Candidate)\n  local rig = game.ServerStorage.Rigs.Dummy:Clone(); rig.Parent = workspace\n  local attacker = game.Players:GetPlayers()[1].Character\n  local result = Equiv.Check(Old.ResolveHit, New.ResolveHit, function(i)\n    rig.Humanoid.Health = 100\n    return { attacker, rig, if i % 2 == 0 then 'Sword' else 'Axe' }\n  end, { n = 200, state = function() return { health = rig.Humanoid.Health, combo = Old.State.combo } end })\n  rig:Destroy()\n  return game:GetService('HttpService'):JSONEncode({ passed = result.passed, text = result.text })\n]])\nctx.equiv = if ok then game:GetService('HttpService'):JSONDecode(equiv) else { passed = false, text = 'eval failed: ' .. tostring(equiv) }\n\n-- 5. leave nothing behind: only what this run tagged, never by name\nfor _, rig in workspace:QueryDescendants('[$GizmoTest]') do rig:Destroy() end\nm:Destroy()"
    },
    {
      "at": 0.5, "context": "plugin", "label": "verify",
      "code": "local _, drift = gizmo.Tool('search_scripts', { drift = true })\nlocal _, logs = gizmo.Tool('get_logs', { context = 'server', severity = 'error', sinceSeconds = 60 })\nctx.drift = drift\nctx.serverErrors = if logs:find('^no log lines') then 0 else 1"
    }
  ],
  "assertion": "return ctx.delta.better and ctx.equiv.passed and ctx.serverErrors == 0 and ctx.drift:find('agree') ~= nil"
}
```

