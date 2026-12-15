# Measure and verify a performance candidate

Start here when a baseline or an explicit request has identified the target. Steps 0–5 are in [full-game sweep](full-game-sweep.md).

## Step 6 — zoom in: hammer it with LibMP

Two moves, usually one call each — and if you already know the function, one call total.

### Which function: `autoSections`

```json
{ "observe": { "seconds": 4 }, "autoSections": ["ServerScriptService.Combat"], "top": 30 }
```

Every named function in `Combat` gets a `debug.profilebegin("Combat.<name>")` scope for the
duration of the playtest (early returns handled; anonymous handlers skipped — name the function
you want seen). The observe then reports `::Combat.ResolveHit 3.02ms avg, worst frame 31ms`
instead of `$Script 40ms`. That's the whole "which function is it" step in one round-trip, under
real load. `autoSections` combines with `targets` and with `observe`; it restarts the playtest.

### How much and why: `targets` + `sections`

```json
{
  "targets": [
    { "label": "Combat.ResolveHit", "setup": "...", "calls": 600, "seconds": 2 }
  ],
  "sections": [
    { "script": "ServerScriptService.Combat", "fromLine": 88, "toLine": 104, "label": "ResolveHit.partScan" },
    { "script": "ServerScriptService.Combat", "fromLine": 110, "toLine": 131, "label": "ResolveHit.applyDamage" }
  ],
  "where": "server",
  "frameLimit": 128,
  "name": "combat-before"
}
```

Put **every** function from the script in the one call — up to 8 targets, each its own capture —
and every section you want. Ask for `top = 40` up front rather than a second call. Each target
reports calls made, **allocation per call** (`~11.2 KB allocated per call` — the number behind a
climbing heap), and the full capture report.

What happens, in order: sections and auto-instrumentation are written into the scripts' Source in
Studio; a playtest is started (or restarted); Studio's Source is put back the moment the test is
up; the load runs in the live context with every call wrapped in `debug.profilebegin(label)` and
`debug.setmemorycategory(label)`; LibMP snapshots the last `frameLimit` frames; the snapshot is
read and written to `~/.gizmo/profiles/<name>-<label>.gprx`.

### Running the measurement

`profiling-howto.md` has the how-to for everything in this step. Open it the first
time you write a `setup` or `sections` in a pass:

- **Building fake data** — `setup` returns the function to hammer, runs in the game VM so
  `require` gives the live module; real captured remote args beat invented ones; vary by call
  index so you don't benchmark a cache hit; reset side effects per call.
- **Hammering a block that isn't a function** — extract, make it run, prove it ran, plant it.
- **Sizing the load** — hammer at the game's real call rate, not 300/s, and rank by
  `per-call us x calls/s x live instances = ms/s`. `seconds` ≤ `frameLimit / 60`.
- **Capturing without costing frames** — rules for any LibMP code you write yourself.
- **Sections** — whole statements only, no early `return` inside, lines against Studio's Source.
- **Reading the report**, **Digging deeper** (LibMP snippets against `gizmo.Profile.Session()`
  and the API cheat sheet), **Measuring a slope**, **the Step 10 timeline**.

Reading a report, the parts that change a decision:

- Rank by **self** time; a big inclusive with small self is a container. Read **worst frame and
  p95**, not mean — then check what else filled that frame before blaming your function.
- Your labels come back as `::label`. `$Script` is un-labelled Luau: add sections. Check for a
  `Script_<Name>` row before deciding the capture has no script attribution.
- `Sleep` [Runtime] on top is headroom, not cost. `Lua/GC` with a climbing heap means the
  function allocates — fix the allocation, not the GC.
- Physics/Render/Network rows your load doesn't drive are the place's baseline. Note them; a
  script pass won't move them.
- `errored` in the load line means you profiled the error path. Fix `setup`, rerun.

## Step 7 — who else depends on it

Before writing a candidate, find everything the change can reach. Grep the repo for the module's
requires, every call of the function, the remotes and signals it fires, and the attributes and
instances it writes; start from the scan's CALLERS and the deep read's `callers` but don't trust either to be complete. For
each consumer, note what it relies on:

- **Returns**: shape, order, and whether it keeps a returned table (a reused scratch table breaks it).
- **Side effects and their order**: events fired, properties set, instances created, replication.
- **Timing**: anything that assumes it ran this frame, yielded, or didn't.
- **Errors**: callers that `pcall` it and branch on the message.
- **The other side of the wire**: a remote payload change touches every handler on the other side.

That list becomes Equiv's `state` function and generator (Step 10) and the risk line in the report
(Step 11). A consumer you can't see (another place, a plugin, a saved data shape) is a risk you
name, not one you assume away. If the only safe fix changes a consumer, it's a design change:
propose it with the list, don't build it in this loop.

## Step 8 — warn before anything large

A large change is explained to the user and agreed **before** you write it. Large is any of:
structural tier; more than one function or file; a changed data shape, remote payload, function
signature or module API; one system replaced by another (an event instead of a loop, a pool
instead of Clone/Destroy, a spatial hash, buffers, a flat grid); or more than ~40 changed lines.

Send this, then stop and wait:

```
**<Script> — <function>: proposed change (nothing written yet)**

What's wrong: exactly what the code does now, the lines, and what it costs, with the measured
numbers (e.g. "walks all 2,400 descendants of Map every Heartbeat to find doors, lines 40-58:
3.1 ms a frame, 19% of the worst frame").

What the new system does: how it works in plain words — what runs when, what it keeps, what it
replaces (e.g. "tags the doors once when the map loads and keeps them in a set that
CollectionService signals update; the Heartbeat reads the set").

What changes for the rest of the game: every caller and consumer from Step 7 and what it sees
differently, or "nothing".

Expected win and risk: the estimate, and what could break.

Files touched: the list.
```

A yes → Step 9. A no → ledger `status = "rejected"` with the reason, next item. Small local fixes
(moderate or micro tier, one function, no shape change) skip this step; they're still reported
and played before anything is applied (Steps 11-13).

## Step 9 — write the fix

Order of things to try, cheapest and safest first. Each one keeps behaviour identical when done
right; the note says what to watch.

1. **Do it less often.** Move per-frame work to an event (`:GetPropertyChangedSignal`,
   `.Changed`, `CollectionService` tag signals, `PlayerAdded`), or throttle to every N frames
   with an accumulator. Watch: things that relied on "eventually every frame" ordering.
2. **Hoist out of the loop.** Property reads (`part.CFrame`, `humanoid.Health`), service
   lookups, `GetDescendants`, `require`, `string.format` of constants, `Vector3.new` of constants.
   Watch: a property that the loop body itself mutates.
3. **Replace the tree walk.** `GetDescendants()` + `IsA` filter → `QueryDescendants("Class.Tag")`
   once, or `CollectionService:GetTagged` kept in a set updated by `GetInstanceAddedSignal`/
   `RemovedSignal`. Watch: instances added mid-frame.
4. **Replace the linear scan.** `table.find` / `for ... if v.Name ==` inside a hot path → a dict
   keyed by the thing you look up, built once and maintained. Watch: keys that change.
5. **Stop allocating.** Reuse a scratch table (`table.clear`), `table.create(n)` when the size is
   known, a `buffer` for dense numeric data, `string.format` once instead of `..` in a loop,
   `Vector3` math via the `vector` library. Watch: a reused table escaping to a caller who keeps it.
6. **Batch instance writes.** One `PivotTo` instead of per-part `CFrame`, `BulkMoveTo` for many
   parts, set `Parent` last when building. Watch: order-dependent replication (a client seeing
   the part before its properties).
7. **Cheaper primitives.** `WorldRoot:Raycast` with a tight `RaycastParams` and a filter list
   instead of a broad one; `GetPartBoundsInBox` with `OverlapParams.MaxParts`; `workspace:
   GetPartsInPart` avoided on complex meshes. Watch: results that differ at the edges.
8. **Spread it over frames with a time budget.** For work that arrives in lumps (a lazy load, a
   decode, a rebuild), run one coroutine resumed each `Heartbeat` that does steps until it has
   spent its budget (say 1 ms), then yields. A count budget ("2 loads per tick") isn't a frame
   budget when item costs vary. Watch: the largest single step that can't be split is your new
   worst frame, so the next lever is smaller items.
9. **Split it across Actors.** `Actor` + `task.desynchronize` for pure computation over many
   entities (pathing scores, LOS checks). The frame waits for every parallel phase to finish, so
   this only helps when the work is split across several Actors running at once. One job that
   can't be split costs the frame the same on an Actor as on the main thread; use 8 for that.
   Watch: anything touching instances must be inside `task.synchronize`. To check the join
   before building on it: an Actor that desynchronizes and busy-waits N ms per frame should push
   `Heartbeat` dt up by N.
10. **`--!native` and `--!optimize 2`** at the top of a hot module. Free for numeric loops; doesn't
   help instance-heavy code. Watch: nothing, but measure — sometimes it's zero.
11. **`pcall` in the wrong place.** Wrap the batch, not the element. Watch: an element that
    errors now aborts the batch — different behaviour, name it.

Keep the fix **local**: same file, same function, same signature. A fix that needs a new module,
a changed call site, or a different data shape is a design change; propose it, don't do it inside
this loop.

Write the candidate as the **whole module with the fix applied** — you'll paste it into the
timeline below as a long string. If the function depends on the module's private upvalues, the
whole-module copy is what makes those exist. If it depends on *live* state the game filled at
startup, read it from the live module in `setup` and pass it in.

### Match the developer, keep it readable

Write the candidate the way `style.md` says this developer writes: their names, casing, module
shape, comment density, annotations. A reviewer shouldn't be able to tell which lines are yours.

Skip a micro-optimization that makes the code hard to read — manual inlining, unrolled loops,
aliasing every global at the top, bit-packing ordinary state, cramming statements — unless it sits
in a measured hot loop and the win is real (≥ 10% of that function at the real call rate). If you
skip one, say so in the report with the number. An uglier fast version ships only when it really is
faster, with one line saying why.

### Leave a profiler label on what you changed

The candidate keeps a `debug.profilebegin`/`debug.profileend` pair around the hot section it
changed, so LibMP sees it by name — in the Step 10 benchmark, the Step 13 re-observe and every
later pass — instead of it vanishing into `$Script`. Name it `<Module>.<function>`, the same as
`autoSections` does, so numbers line up across passes. If the game already has labels there, keep
them.

```lua
-- wrong: concatenated label allocates a string every call; the early return skips profileend
debug.profilebegin("Doors." .. name)
if not enabled then
	return
end

-- right: static label, closed on every path, around the loop rather than inside it
function Doors.Update(dt: number)
	if not enabled then
		return
	end
	debug.profilebegin("Doors.Update")
	for door in openDoors do
		...
	end
	debug.profileend()
end
```

Only around genuinely hot sections (per frame, per entity, per remote fire), never across a yield
(the scope ends there), and never inside a loop that runs thousands of times a frame — a scope
costs about a function call. An unbalanced pair zeroes every label in the script; Equiv won't
catch that, so check the label shows up with `n > 0` in the Step 10 report.

### Structural rewrites: buffers and flat arrays, on request

These two are often the biggest wins and both change a data shape, so they're proposed first and
built only when the user asks (Step 0, question 3, or a yes in Step 8):

- **Buffers for expensive network traffic.** A remote fired often with tables of numbers,
  Vector3s, enums or short strings → a `buffer` with a fixed layout (`buffer.writeu16`,
  `writef32`, …) packed on one side and read on the other. Smaller payloads and no table
  allocation per fire. Every handler found in Step 7 changes with it. Measure before and after
  with the `Network` scopes and the remote's KB/s (`scopes/network.md`), not just script time.
- **Flattening nested loops.** Nested `for x … for z …` over `grid[x][z]` (world generation, chunk
  meshing, cellular automata, pathing grids) → one flat array indexed `(z - 1) * width + x`
  (`table.create(width * depth)`, or a `buffer` for numeric cells), neighbours by index offset,
  each cell's noise sampled once. An O(n²) all-pairs check → a spatial hash keyed by cell, so each
  entity only checks its neighbours. Watch: wrap-around at row edges, and every place that still
  indexes `grid[x][z]`.

When a top-ranked item has one of these, the report gives it as the structural option with its
expected win, next to the local fix you can make without asking.

## Step 10 — benchmark, compare, prove: one timeline

Planting, hammering old and new, comparing, proving equivalence and checking logs is **one
`run_timeline` call**. One server event (blocking) plants the candidate as `ServerStorage.<Name>_Candidate`, warms both
versions, runs `Profile.Hammer` on old and new with one shared `setup` body where only the
`require` differs, `Profile.Compare`s them, and runs `Equiv.Check` through `gizmo.Game.Eval`. A
plugin event right after reads `search_scripts { drift = true }` and the server error log. The
assertion is `ctx.delta.better and ctx.equiv.passed and ctx.serverErrors == 0` plus drift. The
full payload to copy is in `profiling-howto.md`, "The Step 10 timeline".

Tag everything `setup` spawns (`rig:SetAttribute('GizmoTest', true)`) and clean up with
`QueryDescendants('[$GizmoTest]')`, never by name — a name match can delete the game's own
instances.

The server event is `blocking` because `Hammer` yields for the whole load, so the plugin event's
`at = 0.5` just means "after it".

- `Equiv` in the game VM: `require(game.ServerScriptService.__GIZMO_Equiv)` on the server,
  `require(<LocalPlayer>.PlayerScripts.__GIZMO_Equiv)` on a client — GameVm installs it next to its
  bridge the first time a game-VM snippet runs. In the plugin VM it's just `gizmo.Equiv`.
- `Equiv.Check` copies the arguments before each version sees them, so a function that mutates its
  input can't leak into the other run. `state` is a snapshot taken after each call and diffed — put
  whatever the function is supposed to change in it. Probes (`arg 2: nil`, `arg 1: string instead
  of table`, "no arguments") compare how both versions fail; a differing *error message* on a probe
  is a real finding — usually acceptable, always reported.
- `Compare` reports ratios. `perCall 0.14` means the new version takes 14% of the time. `better`
  requires over 15% improvement in per-call time or worst frame, or over 25% in allocation.
  Regression limits are 5% for per-call time, 10% for worst frame, and 25% for allocation.
- The candidate goes in `ServerStorage` **inside the playtest**. Nothing is saved.
- Side-effect functions: `state` in `Equiv`, plus `gizmo.Remotes.WatchAll` before and
  `Remotes.Calls()` after each version if remotes are involved.
- **Reference is a saved output, not a fresh run** (a stored bake, a cached result): first
  recover the settings that produced it. Read them from the output, infer them (grid spacing from
  positions), or sweep one sample until it matches exactly. Only diff the whole output once one
  sample matches. Until then every difference is the settings, not the change. Suggest the
  producing code store its settings next to its output.
- **Two implementations of one spec disagree on a few cases** (a port, two backends): suspect the
  boundary rules each one takes from its own library defaults before blaming either. That's
  inclusive or exclusive range ends, start epsilons, tie-breaks. Make each one a named constant
  both sides use. Test data on a regular grid hits these "never happens" boundaries far more often
  than real data. Check the worst case element by element against an independent reference.
- `keepOpen: true` because you'll likely run a second timeline; `try_scripts` restarts it anyway.

Numbers to weigh, in this order: worst frame, p95 frame time, per call, allocation per call, heap
growth. If `Compare` says "no meaningful change", it isn't worth the risk of any change. Say that.

## Step 11 — report

Written for the user, not for you. Plain words, no jargon they'd have to look up, the numbers
inline. Shape:

```
**ServerScriptService.Combat — ResolveHit**

What's slow: the part scan on lines 88–104 walks every descendant of the target rig on every hit
to find hitboxes. That's ~2.7ms a call, and with a few players swinging it was the biggest thing
in the worst frames (28ms of a 41ms frame).

Fix: tag hitbox parts once when a rig spawns (CollectionService "Hitbox") and read
GetTagged inside ResolveHit instead of GetDescendants + IsA. Same parts come back, same order
they're found in the rig. 14 lines change, all inside ResolveHit.

Numbers (600 calls, 2s, same fake data; baseline under real play had ResolveHit at 28ms of the
41ms worst frame):
  old  avg 3.02ms/call   worst frame 31.1ms   11.2 KB allocated per call
  new  avg 0.41ms/call   worst frame  6.8ms    0.4 KB allocated per call

Behaviour: Equiv.Check passed — identical returns and state over 200 inputs and 9 broken-argument
probes. One thing you should know: the old code warned "no hitboxes" via warn()
on every miss; the new code warns once per rig. Not a gameplay change, but it's a change.

Risk: rigs created without the tag won't register hits. Everything that creates a rig goes through
Spawner.Make, so tagging there covers it — but if there's a path I couldn't see, that's the hole.

Nothing is changed yet. I've started a playtest with the new version in — swing at a few dummies,
try a hit on a dead target, whatever you'd normally do. Hit Stop when you're done and the original
is back; tell me it's fine and I'll write it to Combat.luau.
```

Every report has those six parts: what's slow (with lines), the fix, before/after numbers, the
behaviour statement (including "identical" and every deviation however small), the risk, and the
offer. If you found a bug on the way — even one you didn't fix — it goes in a seventh line.

## Step 12 — let the user play the candidate

The Step 11 report goes out first. Then, in the same reply, start the playtest that runs the fix:

```json
{ "scripts": [ { "script": "ServerScriptService.Combat", "source": "...the whole module with the fix..." } ] }
```

`try_scripts` writes the replacement into Studio for the few seconds the playtest takes to boot,
then puts the original back; the playtest keeps the swapped copy. The place isn't marked changed
in any way that survives, nothing reaches disk, and Rojo never sees it. Every script the fix
touches goes in the one call. If a playtest is already up, it's restarted — say so.

Then **stop and wait**. Tell the user what to try: the specific flows that go through the
changed function, plus whatever the error-path check in Step 10 covered. Ask them to hit Stop (or
say so, and you call `playtest { action = "stop" }`) when they're done — that's the revert.

- **They say it's fine** → Step 13, `apply_fix`. Only now is anything changed.
- **They find a break** → the playtest gets stopped, the original is everywhere, and you have a
  bug report against the candidate. Fix it, back to Step 10, new `try_scripts`.
- **They don't answer** → nothing happened. That's the point.

## Step 13 — apply, re-measure, keep or revert

Only after the user has played it and said yes.

```json
{
  "script": "ServerScriptService.Combat",
  "source": "...the whole module with the fix...",
  "check": "local Equiv = require(game.ServerScriptService.__GIZMO_Equiv)\nlocal Old = require(game.ServerStorage.__GIZMO_Previous_Combat)\nlocal New = require(game.ServerScriptService.Combat)\n... same generator as Step 10 ...\nlocal r = Equiv.Check(Old.ResolveHit, New.ResolveHit, gen, { n = 100 })\nreturn if r.passed then true else r.text"
}
```

`apply_fix` writes the file Rojo syncs the script from, waits for Studio to pick it up, restarts
the playtest with the **previous** version planted as `ServerStorage.__GIZMO_Previous_<Name>`, runs
`check` in the game VM, and reads the server error log. `check` returning anything but `true`, an
error, a sync that never lands, or a logged server error → the old file is written back and the
reply starts with `NOT applied:` and why. On success the playtest stays up running the applied
code — tell the user to play it once more.

### Keep it only if the game feels it

Then re-observe the same flow under the same load as the Step 4 baseline — same timeline, same
player count, with the item's label in `labels` so its own row comes back. If the real-load
numbers don't show the win (worst frame and p95 within ~10%, and the item's ms/s not down by at
least a third), it doesn't earn its risk: write the previous source
back with `apply_fix` (the file as it was before the apply; git has it too) and tell the user. A
benchmark win the game doesn't feel isn't a win.

Either way, write the ledger with the real-load numbers:

```
optimization_ledger { action = "write", script = "ServerScriptService.Combat", entry = { status = "applied", summary = "tag hitboxes once, GetTagged in ResolveHit", worstFrameBefore = 31.1, worstFrameAfter = 6.8, perCallBefore = 3.02, perCallAfter = 0.41 } }
```

`status = "reverted"` with both sets of numbers when the re-observe sent it back; `"rejected"` and
the reason for fixes that never got applied; `"profiled"` with the numbers for scripts you measured
and found fine, so nobody profiles them again next week. Then back to Step 5: re-rank.

## Then

After the ledger write, one of three things, and say which:

- **Continue** to the next item on the re-ranked list on your own, if the intake answer was "work
  the list" — and to the next *flow* if the current one is clean: exploration isn't finished
  until every flow you found has a capture. Say which one and why. Group independent items into
  one call: one `profile_scripts` with both scripts' targets, one timeline whose `Hammer` call
  carries four targets.
- **Ask** where to go next when what's left measures within noise, the target is met, or the
  baseline says the cost is engine-side (physics, rendering, replication) and a script pass won't
  move it.
- **Pause** after every Step 8 proposal, every `try_scripts` and every `apply_fix`. Always. The
  checks are not a substitute for a human deciding on a large change or playing the game with the
  new code in.

## Searching headless first

When a fix needs many measured tries (a hot pure-Luau function, replication bytes, a leak), search in hrbx
with gizmo-headless and autoresearch, then bring the winner back here from Step 10. hrbx times Roblox
datatype work (even Vector3 `.X` reads) 5-20x too slow, so its time scores only rank changes to the
shape of the work. Counts (bytes, remote calls, property updates) carry over exactly.

## Keeping this skill current

When a pass turns up a pitfall this file doesn't cover, a mistake it should have stopped, or a
step the loop is missing, edit the skill before you move to the next script. Not at the end of
the session, not "later".

- Put it where it'll be read when it matters: the step it changes, the matching section of
  `profiling-howto.md` for how-to detail (capture cost goes in "Capturing without
  costing frames"), or `gotchas.md` for "a wrong-looking result means X" — and the
  short list below only if it changes a decision. Not a new section at the bottom.
- Write what happened and what to do instead, with the number you measured. If an existing rule
  turned out wrong, fix or delete it instead of adding a second one beside it.
- Tell the user in one line what you added.

**LibMP itself:** track `main` of github.com/Roblox/libmp, not releases — main gets commits that
never get a release. `gh api repos/Roblox/libmp/commits?per_page=10` against the "Build timestamp"
header in `LibMP.luau`. On new commits, rebuild `LibMP.luau` from main (`src/README.md`), refresh
`libmp-api.md` / `libmp-guide.md` (from `docs/`) and `examples/` (from
`examples/luau/`), then reread "Capturing without costing frames" and the cheat sheet against
what changed, any changes that could affect the workflow are to be updated in the repo.
