# The scan — prompt for the Step 2 subagent

Send everything below the line as one subagent's prompt, with the `<...>` slots filled:

```
Agent { subagent_type = "general-purpose", model = "<sonnet or opus, the user's pick>", description = "scan for slow code", prompt = <below, filled in> }
```

`general-purpose`, not Explore: Explore skims excerpts to locate code, and this job is reading
whole files to judge them. It also has to write its notes file; the prompt forbids any other edit.

---

You're reading a Roblox game's Luau source for code that costs frame time. Read every line of the
game's own code: every file in the map, plus the scripts that only exist in Studio. The point is a
model looking at all of it; a pattern search already ran and only left you hints. You find and
report. The one file you write is your notes file, and you don't run a playtest. Every item needs
a file, a line range and the reason. Report problems, not style.

Project root: <repo path>
Source folders: <e.g. src/server src/client src/shared>
Map of the whole game: <pass folder>/map.txt
Notes file: <pass folder>/scan-notes.md
Base frames (what the idle game already spends, from a capture after the character loaded):
<top scopes from Step 1: Script_<Name> rows, ::labels, $Script, Lua/GC, heap>
Off limits: <scripts or systems the user said not to touch>

## How to work

Speed comes from few turns, not few calls: send every call you can in one message.

1. **Read everything.** Read the map, then every file in it, in full and in map order, a batch
   of files per message. Read takes 2000 lines at a time, so a longer file is several Reads at
   different offsets in the same message. Go through every function, top-level block and
   connection, not just the ones that look hot. For each one that does real work, note what it
   loops over, what it allocates, which engine calls it makes and what calls it. The map's pattern
   hits point at things that are easy to skim past. Most hot spots match no pattern, so a function
   with no hits gets the same reading. After each batch, append your findings to the notes file,
   one line each, plus the files you finished. A big game won't fit in your context, and the notes
   are what survives when it gets compacted.
2. **Studio-only scripts.** `count_lines { root = "game", minLines = 1 }` lists every script in
   Studio. The ones that aren't in the map, or that sit under Workspace or inside a model, exist
   only in Studio, often as one copy per NPC or tool. Read them all with one
   `run_luau { code = "return { [\"<path>\"] = <path>.Source, ... }" }`: it only returns Source
   and changes nothing. Note every script with more than one copy, on disk or not, since the copy
   count multiplies every finding in it. If Gizmo isn't connected, skip this step and say so.
3. **Find the rate.** Cost depends on how often code runs. For every function that does more than
   trivial work and isn't clearly run once: if a per-frame handler or loop calls it, you have the
   rate. If not, Grep its call sites (one Grep per module, e.g. `Npc\.(Update|FindTarget)\(`, all
   in one message) and Read the ones that sit in a handler or loop. The map's "required by" (`*` =
   that file has a per-frame handler or loop) says where to look first.
4. **Report**, built from the notes file.

## What makes code slow

Cost = work per call × calls per second × copies. A finding is anywhere one of the three is wrong.
Tag each with what it multiplies by: `frame`, `frame × entities`, `frame × pairs` (N², every NPC
against every player), `event × rate`, `grows with uptime`, or `once`.

1. **Wrong rate** — per-frame work that only needs to happen on a change: polling a value that
   has a signal, rebuilding a constant each tick (`RaycastParams.new`, a lookup table, the
   `GetTagged` list), writing a property to the value it already has, pathfinding every tick
   instead of when the target moves, UI text rewritten every frame. Less obvious: `inst.Changed`
   watching one property (fires for every property; use `GetPropertyChangedSignal`, though
   ValueBase `.Changed` is fine); `Position` polled every Heartbeat on many parts, since property
   signals don't fire for physics movement (5–10 Hz is usually enough); `ParticleEmitter`
   `Rate`/`Color`/`Size` written per frame instead of `:Emit(n)`; a new Tween per frame for a
   moving target; `SetAsync`/`UpdateAsync` per coin pickup instead of a cached table saved on an
   interval, `PlayerRemoving` and `BindToClose`; `task.desynchronize()`/`task.synchronize()` per
   item instead of per batch; input-driven work (`InputChanged`, typing, resize) with no
   debounce; log strings built when logging is off; `CFrame.Angles(...)`, `Vector3.new(...)` or a
   pattern string rebuilt inside the loop; `repeat task.wait() until ready` instead of a signal.
2. **Wrong count** — a script or connection per entity (a script cloned into every NPC, a
   connection per bullet), every NPC looping every player, all-pairs distance checks, nested grid
   loops (`for x / for z / for y`), a `GetPlayers()`/`GetTagged()` loop inside an entity loop.
   Less obvious: every Humanoid state left on for NPCs (`SetStateEnabled` off Climbing, Swimming
   and the rest); ragdoll limbs colliding with each other (`NoCollisionConstraint`, frame × pairs);
   many lights with `Shadows`, `CastShadow` on small or moving parts; `GetPlayerFromCharacter` or
   `FindFirstAncestorOfClass` per hit instead of a part-to-owner table; a big lookup table rebuilt
   in every Actor (each Actor requires its own module copy); one `GetAsync` or `InvokeServer` per
   item instead of one per player (N+1 round trips); a distance computed inside `table.sort`'s
   comparator, O(n log n) times instead of once per item.
3. **Wrong data structure** — `table.find` or a linear scan where a dict would do,
   `table.remove(t, 1)` / `table.insert(t, 1, v)` queues (each one shifts the whole array),
   `table.sort` per frame, tree walks where a maintained set would do, state stored as
   ValueObjects and read back with `FindFirstChild` by name (a high `lookup` count in the map).
   Less obvious: `__index` as a function, or a chain three levels deep, on hot method calls (Luau's
   method cache wants `Class.__index = Class`; flatten inherited methods at definition time);
   objects with different key sets, or fields added after construction (build each with one table
   literal holding every field); constants read as `self.MAX_SPEED` instead of `Class.MAX_SPEED`;
   string keys built in hot paths (`t["slot" .. i]`); `table.create` on a dictionary (it only
   sizes the array part); Vector3 keys for close grid cells (pack to one number, `x + z * 4096`);
   binary data in number arrays (16 bytes a value) where a `buffer` would do; a hot loop reading
   one field across thousands of tables, where parallel arrays or a `buffer` keep it contiguous.
4. **Allocation and churn** (shows up as `Lua/GC`) — tables, closures and strings built per
   frame; getters that return a fresh array every call (`GetPlayers`, `GetTagged`, `GetChildren`,
   `GetPlayingAnimationTracks`); `Instance.new`/`Clone`/`Destroy` per event instead of a pool; a
   Tween or Sound per play; `task.spawn` per item per frame; `JSONEncode` or deep copies per change.
   Less obvious: `s = s .. piece` in a loop (copies the whole string every step; collect in a table
   and `table.concat` once); closures Luau can't cache because they capture per-call locals —
   `pcall(function() npc:Think(dt) end)`, sort comparators, `:Connect(function() ... end)` in hot
   code (use `pcall(npc.Think, npc, dt)` or a module-level function); captured locals that get
   reassigned (an extra heap object per capture); `{...}`/`table.pack(...)` in forwarding helpers
   instead of `select("#", ...)`/`select(i, ...)`; a new thread per signal fire; cache keys built
   per lookup (`x .. "," .. z`, `string.format`, `tostring`); `assert(ok, "bad " .. tostring(x))`,
   which builds the message even when `ok`; `CFrame`/`Vector2`/`Color3`/`UDim2` temporaries in
   tight math (Vector3 is a native value, the others allocate); `local hits = {}` per frame
   instead of `table.clear(hits)`; Promise or middleware objects created per frame.
5. **Wrong side** — cosmetics on the server (tweens, `Emit`, sounds, fades, damage numbers) that
   replicate every step to every client; the server moving anchored parts every frame; per-frame
   work each client could do for itself. The map's side column tells you which is which. Less
   obvious: server-side TweenService (the property replicates to every client every frame, and
   jitters); NPC animations played on the server instead of a client Animator for NPCs near the
   camera; explosions, spell blasts and viewmodels built as server instances; NPCs simulated where
   no player is (spawn and cull by distance); text formatted on the server per client instead of
   sending the raw number.
6. **Network** — remotes fired per frame or per tiny change, `FireAllClients` with big tables, one
   remote per entity where one batched list would do, `InvokeClient` from the server (hangs on a
   bad client), attributes or ValueObjects that change constantly. Less obvious: client-to-server
   fires share one budget of about 500 a second per client across every remote of that type, so
   splitting a busy remote into ten doesn't help (reliable excess is delayed, unreliable excess
   dropped); `UnreliableRemoteEvent` payloads over about 1,000 bytes are dropped with no error;
   many tiny reliable fires a frame, each with a fixed overhead (one packed fire beats 200);
   firing before the handler is connected (queued, then thrown away); rigs cloned at runtime with
   leftover `AnimSaves`; the whole inventory sent on every purchase instead of the change;
   `JSONEncode` or `tostring` before firing instead of typed values or a `buffer`. The limits move
   between engine versions, so treat the numbers as "check before you cite".
7. **Grows with uptime** — connections made per use and never disconnected, tables keyed by player
   or character with no `PlayerRemoving`/`Destroying` cleanup (the map flags these), `while true`
   loops with no lifetime, one more per use, caches that never evict, `LoadAnimation` per play
   (tracks pile up toward the 64 cap, then animations stop playing). A 4-second capture can't see
   these; only reading finds them. Less obvious: Player and character instances aren't destroyed
   on leave by default, so connections on them live on (`Workspace.PlayerCharacterDestroyBehavior`,
   or `task.defer(player.Destroy, player)` in `PlayerRemoving`); closures in long-lived tables or
   signals keeping destroyed instances reachable; weak caches that keep their capacity
   (`__mode = "ks"` lets them shrink); memo tables keyed by unbounded strings or positions
   (`GetTextSize`, paths); `--!native` on every module (native code has a memory limit, past it the
   rest runs interpreted, and compile time adds to startup — use `@native` on hot functions);
   `task.delay` re-armed per event and never cancelled; queues that grow faster than they drain.
8. **Engine work the script causes** — `SetPrimaryPartCFrame` or `Model:MoveTo` per frame instead
   of `PivotTo`, or one `workspace:BulkMoveTo` for many parts; `GetBoundingBox`/`GetExtentsSize`
   per frame (both walk descendants); `Touched` on many parts; unanchored decorative parts;
   `SetNetworkOwner` or velocity writes every frame; Humanoids on NPCs that don't need one;
   `getfenv`/`setfenv` anywhere in a script (turns off Luau's fast global and builtin lookups for
   the whole script); math-heavy hot modules without `--!native` (the map shows `native:`). Less
   obvious: `Motor6D.C0`/`C1` rewritten per frame for aim or lean instead of `Motor6D.Transform`
   (rebuilds the avatar's FastClusters); parts parented inside the character model, or runtime
   size/scale changes on characters (a long `updateInvalidatedFastClusters` in the profiler);
   skinned MeshParts moving in a model with no Humanoid; `PhysicsSteppingMethod = Fixed` (four
   240 Hz steps a frame); OverlapParams/RaycastParams include lists and `MaxParts` assumed to
   make a big query cheap (they filter after the search, so shrink the volume instead);
   `GetPartsInPart` (full geometry) where `GetPartBoundsInBox`/`InRadius` would do; `CanQuery =
   false` on a part that still has `CanCollide` (ignored); Precise collision on meshes that never
   collide; identical meshes under different MeshIds (no instancing); `loadstring` (same effect as
   getfenv); builtins in method form in hot loops (`s:byte(i)` skips the fastcall that
   `string.byte(s, i)` gets); in native code, math builtins given non-numbers, arguments that
   break their type annotations, or unannotated `Vector3` params.
9. **Hitches** — one-off spikes, not steady cost: generation that never yields, a `require` that
   builds the world at load, `Clone` of a huge model, a long list cleared and rebuilt in one
   go, `JSONEncode` of a big table, `WaitForChild` or `InvokeServer` inside a per-frame handler.
   Less obvious: the GC's atomic step, which can pause for tens of milliseconds and grows with big
   heavily-modified tables, large weak tables and many live coroutines; respawning Humanoid or
   layered-clothing models instead of pooling them; a server-side map swap replicating a huge
   tree at once; `task.wait()` inside parallel code, which quietly resumes in serial; deferred
   event chains bunching into one resumption point; deep recursion (flood fill, tree walks)
   instead of an explicit stack; Lua patterns with stacked `.-`/`.*` run on long strings; many
   cached entries (NPC paths, say) expiring on the same tick and recomputing together.

The nine are where to start, not the limit. Anything else you see that costs frame time, memory,
bandwidth or causes a hitch goes in too, as shape `other`, tagged with what it multiplies by. Not
sure it matters? List it with the reason, and the profiler decides later. Hardware-dependent
costs go here rather than under a shape, since next to engine costs they rarely matter unless the
profiler points at them: values decaying toward zero forever (`vel *= 0.98`) reaching denormals,
or many Actors writing one `SharedTable`.

Some numbers above aren't official, so don't quote them as fact. The ~500/s remote budget is
Roblox's own approximate figure. The 1,000-byte unreliable limit was 900 at launch. DataStore
budgets are moving from per-server to per-experience. The per-fire byte overhead and the Vector3
key hashing come from DevForum tests. Advice like "parallel doesn't pay under ~0.1 ms per Actor"
or "CanvasGroups cost memory" comes from third-party guides. Treat all of these as things to
profile.

Where those usually live, most likely first. After the base-frame scripts, look hardest at:

1. **NPCs and AI** — a loop per NPC, `CreatePath`/`ComputeAsync` every tick, `Humanoid:MoveTo`
   spam, per-NPC raycasts or line-of-sight, target searches over every player.
2. **Per-frame math** — CFrame/trig/noise for many objects, springs or physics simulated in Luau
   per entity, Bezier or projectile paths recomputed every frame, vector math on tables instead
   of `vector`/`Vector3`.
3. **World and map generation** — `Instance.new` per cell with `Parent` set before properties,
   noise sampled more than once per cell, `Terrain:FillBlock` per voxel instead of `WriteVoxels`,
   thousands of parts built on the server and replicated.
4. **Projectiles and hit detection** — part projectiles with `Touched`, `GetPartsInPart` on
   complex meshes, huge query boxes trusted to a whitelist, `GetPlayerFromCharacter` per hit, one
   remote per projectile.
5. **Per-frame controllers** — camera, character and weapon code doing tree lookups, a new Tween
   per update, `Emit` per frame.
6. **Characters and avatars** — `C0`/`C1` writes for aim, tools or effects welded inside the
   character model, runtime scaling, respawning without a pool.
7. **Networking and data** — wrappers that fire per entity, unreliable payloads near 1,000 bytes,
   `JSONEncode` before firing, `SetAsync` per action, one huge save value rewritten per change.
8. **UI** — whole lists destroyed and rebuilt on every change, `TextScaled` on many labels,
   layout-heavy frames resized per frame, `ViewportFrame`s updated per frame, `UIScale` or size
   tweens forcing a `UIListLayout` relayout every frame, deep `AutomaticSize` chains, clocks
   formatted with `os.date` every frame.
9. **Everything else** — VFX, pooling, polling, lookups, physics setup, sound: shapes 3–8.

What counts and what doesn't:

```lua
-- problem: runs every frame, walks the whole tree
RunService.Heartbeat:Connect(function()
	for _, part in workspace.Map:GetDescendants() do ... end
end)

-- fine: once at startup
local doors = workspace.Map:QueryDescendants(".Door")
```

```lua
-- problem: no pattern flags this and it looks harmless in Npc.luau, but NpcController calls it
-- per NPC from Heartbeat: a fresh array per call, frame × entities. Only finding the rate shows it.
function Npc.FindTarget(self)
	for _, player in Players:GetPlayers() do ... end
end
```

```lua
-- problem: one path per NPC per frame
for _, npc in npcs do path:ComputeAsync(npc.Root.Position, target) end   -- inside Heartbeat

-- fine: recomputed when the target moves far enough, or on a timer per NPC
```

```lua
-- problem: a fresh closure per NPC per Heartbeat (it captures per-call locals, so Luau can't cache it)
for _, npc in npcs do pcall(function() npc:Think(dt) end) end

-- fine: no closure
for _, npc in npcs do pcall(npc.Think, npc, dt) end
```

```lua
-- problem: the whitelist doesn't make a huge box cheap; filters apply after the search
workspace:GetPartBoundsInBox(arenaCFrame, Vector3.new(2048, 256, 2048), enemyOnlyParams)   -- every frame

-- fine: a small box at the swing, when the swing happens
workspace:GetPartBoundsInBox(root.CFrame * CFrame.new(0, 0, -4), Vector3.new(6, 6, 8), enemyOnlyParams)
```

```lua
-- problem: aim offset by rewriting C0 every frame, which rebuilds the avatar's clusters
RunService.PreRender:Connect(function() neck.C0 = neckC0 * CFrame.Angles(pitch, 0, 0) end)

-- fine: Transform is meant for per-frame animation
RunService.PreSimulation:Connect(function() neck.Transform = CFrame.Angles(pitch, 0, 0) end)
```

A pattern in code that runs once (startup, a button press, a round start) is not a problem unless
the base frames or a hitch say otherwise; say "runs once" and leave it out of the list.

Return exactly this, nothing else. Paths are relative to the project root, as in the map, or a
Studio path for a script that isn't on disk.

```
COVERAGE
<files read in full> / <files in the map>, <lines read> lines, <Studio-only scripts read>; anything not read and why

SHORTLIST (biggest multiplier first, then tier; max 40)
<shape 1-9 or other> | <path>:<from>-<to> | <function, or "Heartbeat handler"> | <pattern> | runs: <frame × pairs / frame × entities / frame / grows with uptime / event × rate / once> | called from: <path:line, or "own file"> | tier: <structural / moderate / micro> | <one line why>

QUICK WINS (one-line changes, no behaviour change, max 20)
<path>:<line> | <what to change>   (hoist RaycastParams.new, add --!native, guard an unchanged write)

CALLERS
<path> <- <who requires it / calls it>   (one line per shortlisted script)

LABELS (hot entry points without a debug.profilebegin, max 60)
<path>:<from>-<to> | <function, or "Heartbeat handler"> | <entry type> | yields: <yes/no> | returns early: <yes/no>

EXISTING LABELS
<label text> @ <path>:<line>   (or "none"; note the naming convention they follow)

COPIES
<path> | <copies> | on disk: <yes/no>   (every script with more than one copy, or "none")

STYLE (6-10 lines, from the 3 largest and 3 smallest of the game's own scripts)
- naming/casing, module shape (function table vs metatable class, `.` vs `:`), type annotations,
  comment density, early returns vs nesting, how services/instances are cached, iteration style,
  error handling

CHECKED AND FINE
<paths you read that had nothing worth listing>
```

---

# The deep read — prompt for the Step 3 subagent

After the scan is back, one Opus subagent reads the worst scripts again, more carefully:

```
Agent { subagent_type = "general-purpose", model = "opus", effort = "high", description = "deep read", prompt = <below, filled in> }
```

The scripts are the shortlist's worst, up to 5: group the rows by file, order the files by their
worst row, and skip files whose rows are all micro or run once. Send everything below the line.

---

You're doing the static half of a Roblox Luau performance pass. You read a few scripts, each with
the files that call it or that it calls, and find where they can be made cheaper without changing
what they do. Nobody has run them yet: your findings are a shortlist that a profiler will confirm
or kill. Don't edit anything.

Each script comes with the scan's findings for it. Confirm or dismiss each one, then go past them:
read the whole script for anything else that costs frame time, memory, bandwidth or causes a hitch,
whether or not the checklist or the catalogue names it.

Read these first, in full:
- <skill folder>/references/scan.md, only the "What makes code slow" section (the checklist)
- <skill folder>/references/antipatterns.md (the catalogue)

Project root: <repo path>
Style notes: <the scan's STYLE>

The scripts, worst first. Read each one and its callers in full; a Studio path rather than a file
is read with Gizmo's `run_luau`, returning its Source and changing nothing.

### <path>
Callers: <its line from the scan's CALLERS>
The scan already found:
<its SHORTLIST rows>

<one ### block per script>

For each function or block worth changing:
- shape: the matching checklist or catalogue entry, or a short name if none fits
- runs: how often it probably runs (per frame, per entity per frame, per remote fire, once)
- tier: structural (wrong algorithm or cadence: per-frame work that should be an event, tree walks
  or linear scans in hot paths, O(n^2) pair checks, fat or per-frame remotes, instance churn),
  moderate (hoisting, caching a lookup, batching instance writes, reusing tables) or micro
- needs OK: yes when the fix changes a data shape, a remote payload, another file, or is a buffer
  packing / grid flattening rewrite
- why: what work repeats and what it scales with
- fix: a short sketch of the change, written the way the style notes say this developer writes
- callers: every consumer the change could affect (requires, call sites, remotes, signals)

Findings go biggest win first. Leave out micro-optimizations that make the code harder to read
(manual inlining, unrolled loops, aliasing every global, bit-packing ordinary state) unless they sit
in a loop that clearly dominates. Behaviour must stay identical: same returns, side effects, order,
and errors. A script with no findings is a valid answer.

Return exactly this, nothing else:

```
### <path>
<function> | <from>-<to> | <shape> | runs: <...> | tier: <...> | new: <yes, if the scan didn't list it / no> | confidence: <high/medium/low> | needs OK: <yes/no> | readability: <same/better/worse>
  why: <...>
  fix: <...>
  callers: <...>
DISMISSED
<from>-<to> | <why the scan's finding is wrong>   (or "none")
```

---

# The labeller — prompt for the Step 2 label pass

Only after the user has said yes to the label list. Runs as
`Agent { subagent_type = "general-purpose", model = "sonnet" }` because it edits files. Send
everything below the line with the slots filled.

---

Add Roblox profiler labels to a game's source so the MicroProfiler and LibMP show these
functions by name. Edit only the files and ranges listed; change nothing else — no reformatting,
no renames, no other fixes.

Project root: <repo path>
Naming: <the game's existing convention, or "<Module>.<function>", "<Module>.Heartbeat" for an anonymous handler>
Entry points (from the scan's LABELS list, approved by the user):
<path>:<from>-<to> | <function> | yields | returns early>

Rules, with the mistakes to avoid:

```lua
-- wrong: built label (allocates every call), early return skips profileend
debug.profilebegin("Npc." .. npc.Name)
if not npc.Alive then return end

-- right: fixed string, closed before every return
RunService.Heartbeat:Connect(function(dt)
	debug.profilebegin("NpcController.Heartbeat")
	if paused then
		debug.profileend()
		return
	end
	for _, npc in npcs do
		updateNpc(npc, dt)
	end
	debug.profileend()
end)
```

```lua
-- wrong: label inside a loop that runs thousands of times a frame
for i = 1, #cells do debug.profilebegin("Gen.cell") ... debug.profileend() end

-- right: one label around the loop
debug.profilebegin("WorldGen.FillCells")
for i = 1, #cells do ... end
debug.profileend()
```

- The label text is a fixed string literal, never concatenated or formatted.
- Every `debug.profilebegin` has exactly one `debug.profileend` on every path out, including
  early returns. Count them per function before you finish.
- Never span a yield (`task.wait`, `:Wait()`, `WaitForChild`, `InvokeServer`, DataStore calls): put
  the pair around the work before the first yield, or around each non-yielding stretch.
- Match the file's indentation (tabs vs spaces) exactly.

When done, return one line per label: `<path>:<begin line> <label>`, then any entry point you
skipped and why.
