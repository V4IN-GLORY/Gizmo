# The catalogue — how bad code is shaped, and what it costs

Companion to SKILL.md Steps 2 and 9. This is **generic on purpose**: every place has its own
names, its own framework, its own excuses, but the shapes repeat almost exactly. Read a hot script
against this list *before* you profile it. If you can name the shape you already know roughly what
it costs and what the fix is; the profiler is for the cases you cannot name.

Anything here that a script has two or more of is a rework candidate (Ground rules: propose, then
build). One of them, on a script that runs per entity per tick, is usually the whole pass.

Throughout: *entity* means whatever the script is cloned into or loops over — a character, an NPC, a
tool, a room, a UI row.

---

## 1. The god-script — one file, twenty unrelated jobs

**Tell.** A single script with thousands of lines that contains movement *and* combat *and* status
effects *and* visuals *and* sound *and* UI *and* physics queries *and* economy writes. Symptoms in
the file: a very high count of `:` + capitalised service names, sections that share nothing but a
tick, a function that is 1,000+ lines behind one timer gate, and a comment at the bottom like
"this has the most lines out of everything".

**Why it is terrible.** Every concern is welded to every other concern's cadence. The UI section
runs at the combat section's rate; the cosmetic section runs on the server because the combat
section is there. Nothing can be turned off, tested, moved to a client, or given to another
thread, because it is all one closure over the same locals. It is also the reason the file grows:
the cheapest place to put the next feature is wherever the loop already is.

**Price it.** Not a microsecond figure. Count the *concerns* and the *copies*: a script with 9
concerns cloned into 40 entities gives you 360 concern-instances to reason about. Then price each
concern separately (entries 3–8 below) and sum.

**The fix.** Split by concern, not by line count. Each concern becomes a module with one public
surface; the entity script becomes a thin wiring file that requires them and hands over the
handles it already has. Then each concern can move to its own cadence, its own owner (client,
Actor), its own data shape — which is where the actual performance comes from. See *Decoupling a
god-script* at the end.

**Risk.** Local upvalues are the coupling. Enumerate them first: everything a section reads from
the enclosing scope is either a parameter of the new module or a handle it is given at
construction. Do it concern by concern, not as one big-bang rewrite.

---

## 2. One copy of a script per entity

**Tell.** `lint_hotpaths`/`count_lines` show a script name with a high clone count, or a census of
the world shows N instances of the same Script. In a capture the `Script_<Name>` scope has an `n`
far above the frame count.

**Why it is terrible.** You pay N times for the script's *existence* before it does anything: N
copies of every connection, N closures, N tables, N copies of any module-level cache that would
have been shared. Every per-entity loop inside it becomes N² when it looks at its peers.

**Price it.** `N × (connections + per-tick body)`, and if any section loops over peers, that
section is `N²`. A census is one call: count the instances and their descendants.

**The fix.** One manager that iterates a table of entities. The entity carries data (or a handle);
the manager carries behaviour. Cache shared things once.

**Risk.** Anything that looked the entity script up by name (`entity.Brain`, `child.Script`)
breaks — grep for those references first and either keep a stub or fix the call sites.

---

## 3. State modelled as Instances

**Tell.** Flags, timers and counters that are `Folder`s, `BoolValue`s, `NumberValue`s,
`ObjectValue`s or `Accessory`s parented to the entity, read back with
`FindFirstChild("Stun")`, `FindFirstChild("Dead")`, `FindFirstChild("CD")`. Grep the entity for
`Instance.new("Folder"` and count its `ValueBase` children. The tell that seals it: the same
`FindFirstChild` name appears hundreds of times in one file.

**Why it is terrible.** Four costs at once. (a) Every flag is a real instance: allocation, tree
mutation, memory, and a GC object. (b) Every flag is **replicated to every client** when it is
created and destroyed, whether or not any client needed it. (c) Every read is a name lookup —
measured across real places, a table read is ~0.01 µs and `FindFirstChild` ~0.12 µs, so **~12×**,
and it is usually the single most-executed operation in the file. (d) It makes *every tree walk
anywhere in the game* more expensive, because the entity now has hundreds of descendants that
exist only to hold booleans. Characters in the wild carry 500+ descendants of which 100+ are
state and cosmetic instances.

**Price it.** `(reads/s × 0.12 µs) − (reads/s × 0.01 µs)` for the lookups, plus
`instances churned/s × (~3–13 µs)` for creation, plus the replication of each one, plus the extra
descendant count multiplied by every tree walk in the game. A maintained presence table measured
14× cheaper than the equivalent `FindFirstChild` reads.

**The fix.** State in a table keyed by entity, owned by the manager (entry 2). Where something
outside the module must see it, publish at the boundary — one attribute, one signal, one
`CollectionService` tag — not one instance per flag. Keep durations as timestamps in the table
instead of instances deleted by a scheduler.

**Risk.** This is the cross-cutting one: the name is a contract with the rest of the codebase.
Scope it to one manager first, prove it there, and treat the rest of the codebase as later slices.

---

## 4. Polling instead of listening

**Tell.** A tick or beat body whose sections are all shaped `if Entity:FindFirstChild("X") then
… end` / `if value == Y then` / `if not alreadyThen do() end`. The giveaway: the thing being
polled **already has a signal elsewhere in the same file** — a `.Changed` connection, a
`ChildAdded`, a tag signal, a `Died`.

**Why it is terrible.** It converts a rare event into a permanent cost: the check runs every tick
forever so that the work can run once, rarely. It also scales with entities, and it hides the
condition from the reader, so nobody can tell what actually triggers the effect.

**Price it.** `(guard cost + any work the guard lets through) × rate × entities`. The guards are
usually the cheap part and the *work* is the expensive part — a poll that re-applies a visual
every tick is priced by the visual, not the check.

**The fix.** Subscribe to the signal; do the work on the transition. If a condition has no signal,
create one at the place that mutates it (a `BindableEvent`, an attribute, one call into the
manager) — do not poll.

**Risk.** Ordering. A poll runs in a fixed position in the tick; an event runs whenever it fires.
Name the change, and check nothing depended on "after the other section".

---

## 5. Re-deriving a constant per tick

**Tell.** `Instance.new`-style objects rebuilt inside a loop (`RaycastParams.new()`,
`OverlapParams.new()`, `Random.new()`, `TweenInfo.new()`), `GetDescendants()`/`GetChildren()`
called every tick to find something that only changes on an event, tables rebuilt per frame,
`require()` inside a function, constants recomputed from properties.

**Why it is terrible.** The value did not change; you paid for it again anyway. Tree walks are the
worst of these: a full descendant walk on a real character measures **~9–14 µs** and rebuilds a
list that was identical last tick. Repeated identical tree walks in one tick body are the most
common single waste in old Roblox code.

**Price it.** Take the primitive's measured cost and multiply by rate × entities. A 14 µs walk at
10 Hz across 12 entities is 1.7 ms/s from one line.

**The fix.** Hoist it out of the loop; cache it with a **named** invalidation point (the event that
changes it). Replace "walk everything and filter" with a query that filters engine-side, or with a
maintained set.

**Risk.** A cache with no invalidation. Name the table for what it holds and the line where it is
cleared.

---

## 6. Cosmetic work on the server

**Tell.** Tweens, `Sound:Play`, particle `:Emit`, `Transparency`, camera shake, hit markers,
blood, damage numbers, UI text, screen flashes — all in a server Script. Comments like "HANDLE THIS
ON THE CLIENT" are the author telling you.

**Why it is terrible.** The server pays frame time to compute something only clients can see, and
then pays again to replicate every property step to every client. It is the one class of work where
moving it costs *nothing* in fidelity and removes cost from both sides.

**Price it.** Server self time for the section, plus the replication: each replicated property
write × clients. A per-tick tween on 10 parts is 10 writes × N clients × rate.

**The fix.** The server decides and sends the *facts* once (`FireAllClients("Hit", {position,
material})`); each client renders its own particles, sounds and tweens at frame rate and with
interpolation. Server keeps gameplay-affecting state only.

**Risk.** Anything the server later *reads back* from the cosmetic (a part it checks, a flag it
sets) must stay authoritative. Split those deliberately.

---

## 7. Minting a resource per call

**Tell.** `Instance.new`, `:Clone()`, `TweenService:Create(...):Play()`,
`Humanoid:LoadAnimation`, `require`, `Random.new()`, `string.format` of a constant — inside a
function that runs per hit, per tick or per player action. Projectiles, VFX, hit markers and damage
numbers cloned per event.

**Why it is terrible.** These allocate, and — worse — several of them **accumulate**. A
deprecated per-call animation loader mints a new track every call and the engine caps a humanoid at
64 tracks, after which it *silently refuses to play anything* (verify the cap empirically in your
engine version; a measured 70 calls produced 70 distinct retained tracks). Instance churn means
tree mutation, replication and GC. Tween churn means a new tween object and a new connection per
call.

**Price it.** `calls/s × per-call µs` for the CPU, plus `retained objects` for the memory and the
eventual hard limit. The hard limit is usually the real bug — it does not slow the game down, it
breaks a feature.

**The fix.** Create once, reuse: a pool for projectiles and VFX, a cached handle per distinct
asset, a cached tween re-targeted instead of rebuilt. Invalidate on the event that actually
changes the thing, and key caches weakly by owner so a destroyed owner does not leak.

**Risk.** Reused objects carry state. Reset every property you rely on, and make sure nothing keeps
a reference to a pooled object after it is returned.

---

## 8. Unbounded loops, immortal threads, growing connection counts

**Tell.** `while task.wait() do` / `while true do` with **no** `break` and **no** lifetime
condition. Guards that are always true (`if entity then` — an upvalue stays truthy after
`Destroy()`; you want `entity.Parent`). `:Connect(` inside a tick body or a loop with no matching
`Disconnect`. Loops that `continue` past the only `task.wait()`.

**Why it is terrible.** These do not cost a lot — they cost *forever, more*. Each is a coroutine
the scheduler resumes every frame for the life of the server, holding its closure's references
alive. A per-use loop is a rate: every activation adds another permanent one. Servers die of this
at 40 minutes of uptime, not at 4 seconds, which is exactly why a short profile misses it.

**Price it.** `(loops created per use × uses) × per-resume cost × frame rate`, plus retained
memory. Then state the consequence in uptime: "this eats a frame budget after N minutes".

**The fix.** Give every loop a lifetime (`while self.Parent do`), hoist the one loop out of the
per-item case (one loop writing N things, not N loops writing one thing), and disconnect on the
same event that created the connection.

**Risk.** Changing an exit condition changes behaviour if something relied on the loop outliving
its object. That is usually the bug, but name it.

---

## 9. The duplicated family

**Tell.** The same 20–60 line block repeated per weapon, per skill, per race, per item, per UI row —
differing only in constants and asset names. Measure it: the share of lines that appear as
duplicated short windows. Anything above roughly a tenth of the file is a family, not a copy.

**Why it is terrible.** Every copy is *also* on the hot path, so you fix the performance bug 60
times, and the 61st copy is the one you miss. Every copy has drifted slightly, so behaviour is
inconsistent in ways nobody can enumerate. And the file becomes unreadable, which is why it keeps
growing.

**Price it.** `copies × per-copy cost`. 60 copies of a 12 µs call at 3/s is 2.2 ms/s from one
mistake.

**The fix.** Data plus one implementation. The variants become a table of constants; the
implementation reads it. This is a *readability* win that happens to be a performance win, which is
the best kind.

**Risk.** Drift. Diff two or three copies against each other before collapsing them — the
differences are either data (move to the table) or bugs (name them).

---

## 10. Guards re-typed at every site

**Tell.** `if Entity:FindFirstChild("Stun") then return end` and eleven friends, repeated at 40
call sites, in slightly different orders, with `task.wait() return` sprinkled in by copy-paste.

**Why it is terrible.** Each guard is a lookup, and the list is a *rule* that now lives in 40
places. It is the main reason a hit path costs more than the hit does.

**Price it.** `sites × guards × lookup cost × rate`. Cheaper to fix than most entries here, and it
removes a whole class of "why did that work there and not here" bugs.

**The fix.** One predicate — a table of state names and one function that evaluates it — plus an
early return. Sites become one line.

**Risk.** Spot the sites where the order actually differs; those are behavioural, not cosmetic.

---

## 11. Dead code and disabled features still in the file

**Tell.** `--[[ … ]]` blocks covering hundreds of lines, commented-out connections at the top of
the file, folders named `useless*`, `old*`, `test*`, `backup*`, `wip*`, unreachable code after a
`return`, and feature flags nobody remembers. Also: a disabled block *inside* a hot loop, which
makes every reader and every static tool overestimate the cost.

**Why it is terrible.** It is parsed, shipped, replicated and reviewed. It misleads every
measurement (a lint count over dead code is not a finding) and every human. It is also the
cheapest possible win: deleting it cannot break anything that was not already broken.

**Price it.** Zero runtime cost, negative engineering cost. Delete it and say so.

**The fix.** Delete. If it might come back, it is in version control — that is what version control
is for.

**Risk.** Confirm it is actually unreachable first: read the control flow rather than counting
connections above an early `return`.

---

## 12. Nesting instead of early returns

**Tell.** Indentation that reaches 10–15 levels. A function whose closing `end`s are hundreds of
lines from their openings.

**Why it is terrible.** It is a correctness hazard, not just a style one: you cannot see where a
block ends, which is exactly how an unbalanced profiler scope or a misplaced guard survives review.
It also hides which section is which, so nobody can reason about cadence per section.

**Price it.** Indirect, but real: this is the shape that makes an instrument lie (entry 15) and
makes a guard error silently.

**The fix.** Invert the condition and return early; keep each section flat.

**Risk.** None. This is always safe and always worth doing in code you are already editing.

---

## 13. Writing to replicated properties that did not change

**Tell.** `v.Enabled = true`, `v.Value = x`, `part.CFrame = …`, `v.Transparency = 1` executed
every tick on every affected instance, with no comparison against the current value.

**Why it is terrible.** Each write marks the property dirty; the replication layer and the physics
update then do work per write, per client. Writing the same value 240 times a second for a value
that changed once is pure overhead — and it is invisible in a Lua profile because the cost lands in
the engine.

**Price it.** `writes/s × instances × (write cost + replication cost)`. The measured Lua-side write
is small (~0.1 µs); the replication and property-changed dispatch are the reason to care.

**The fix.** `if v.Enabled ~= true then v.Enabled = true end`. One comparison against a property
read is cheaper than the write. Where the whole loop exists only to re-assert a constant, set it
once at the place that creates the thing.

**Risk.** Something may depend on the periodic re-assert (a property that gets flipped elsewhere).
Check who else writes it; if someone does, fix *them* rather than re-asserting here.

---

## 14. Per-entity events where one batch belongs

**Tell.** `FireAllClients`/`FireClient` inside a loop over entities or effect parts. One remote per
particle, per blood droplet, per damage number. Several remotes that are really one event with a
discriminant.

**Why it is terrible.** Each call is serialisation plus a packet, and each one crosses the network
per client. A loop that fires 20 remotes per hit is 20 packets per hit per client.

**Price it.** `calls × clients` packets; compare with one call carrying a table. The CPU is rarely
the issue — the bandwidth and the client-side receive cost are.

**The fix.** Batch the tick's changes into one event with a list. Merge remotes that share a
handler into one with a discriminant.

**Risk.** Payload size. A batch that grows with entity count needs a cap or a diff.

---

## 15. The instrument that lies

**Tell.** `debug.profilebegin`/`profileend` pairs that do not sit at the same block depth — a
`profileend` inside an `if` whose `profilebegin` is outside it. Labels that are *registered* but
record nothing. A label name that does not describe the range it actually covers ("Sun checking"
that also wraps everything else, or that only ever opens for one branch). Any `return`, `break`
or error between a begin and its end.

**Why it is terrible.** You will draw conclusions from it. A leaked scope corrupts the scope stack
for that thread, which can zero out **every** label in the script; a mis-nested pair is worse than
no instrumentation because it *looks* like measurement. A label whose range changes with a branch
means the same name means two different things in two runs.

**Price it.** Diagnostic, not runtime: it costs you the entire pass if you trust it.

**The fix.** Keep every pair balanced at one depth, put the pair inside the branch, and let the
name describe exactly the range. When a label registers but records nothing, suspect the nesting
before you suspect the code.

**Risk.** None — but say it in the report. A profiler defect you fixed is a finding.

---

## 16. The 1 Hz forever foreground poll

**Tell.** `while task.wait(1) do` / `while task.wait(0.5) do` near the top level of a server
script, running a physics query, a DataStore read or a scan, for the whole life of the server, for
a condition that changes once an hour. Also a `while true do` whose `continue` skips the wait.

**Why it is terrible.** Permanent cost for a rare condition; a physics query a second per entity
adds up across entities and never stops; a DataStore read every ten seconds consumes request budget
for a monthly rollover.

**Price it.** `per-iteration cost × 86,400 iterations/day`. For network calls, convert to the
request budget rather than milliseconds.

**The fix.** Drive it from the event, or check cheaply (a timestamp comparison) and only do the
expensive thing when the cheap check says so. Give the loop a lifetime.

**Risk.** Genuinely periodic work (a decay, a heartbeat) belongs on a timer — do not remove the
cadence, remove the *wasted* iterations.

---

## 17. The load-time monolith

**Tell.** A `require`d module that builds tables, scans services, clones templates and connects
everything at load. A script whose top level does minutes of work before its first frame.

**Why it is terrible.** It is a join-time hitch and a memory floor for every server, and it makes
the first tick of the game the most expensive one. It also hides failures: an error at the top
kills everything below it while anything above keeps running.

**Price it.** Load wall time × servers, plus the memory.

**The fix.** Build on first use, not on require; build per entity on demand, not per server up
front.

**Risk.** Initialisation order dependencies — which is exactly the coupling entry 1 describes.

---

## Decoupling a god-script — the recipe

The win here is not tidiness; it is that a decoupled concern can change *cadence*, *owner* and
*data shape* independently, and those three are where the orders of magnitude live.

1. **List the concerns** by asking "what would break if I deleted this section?" Movement, combat
   resolution, status/duration, targeting, visuals, audio, UI, economy, persistence. Name them.
2. **List the coupling**: every upvalue each concern reads. That list *is* the interface.
3. **Pick the concern with the highest priced win** — not the easiest one. Almost always status
   state (entry 3) or the per-tick re-derivation (entry 5), because they are read by everything.
4. **Extract it with the same cadence first.** One module, same rate, same behaviour, proven
   equivalent. This is the step that makes the rest safe.
5. **Then change its cadence / owner / data shape**, one axis at a time, measuring after each.
6. **Leave the wiring file thin.** It should look like a table of requires and a table of
   subscriptions. If it still has a 1,000-line function in it, you moved code without decoupling.

Do it concern by concern, on one entity type first, with the same scripted load before and after
each step. A god-script is not refactored; it is *dismantled*, and each piece has to pay for the
effort of removing it.

---

## Cadence changes: the weakest fix, and when they are legitimate

Slowing something down is the cheapest edit and the easiest way to look like you did something.
Treat it as a **last resort with a named cost**, not a technique:

- It is legitimate when the *spec* only needs "eventually" — a decay, a UI refresh, a proximity
  check whose tolerance is seconds. Then say "this body needs to run at N Hz because X" and prove
  the latency is invisible.
- It is legitimate when it is a *side effect of a rework* — once the work is event-driven, its
  cadence is "when it changes", which is both faster and more correct.
- It is **not** legitimate as a substitute for fixing the shape. If the section polls for something
  that has a signal, throttling the poll makes the same mistake cheaper — and it is still there,
  still O(entities), still wrong at 3× the player count. It is also the fix most likely to be
  reverted by the user, because it *feels* like the effect got laggier.
- It always costs something: reaction latency, and the "eventually every frame" ordering that other
  code may have relied on. Name it in the report like any other behaviour change.

The order of preference, best first: **remove the work → do it on the event → do it once for the
batch instead of per entity → move it to another owner (client / Actor) → change the data shape →
throttle.** Throttling is last on purpose.

---

## Ranking the reworks

Once several entries above are on the table, rank by:

1. **What it multiplies by.** Per-tick × per-entity beats per-tick × 1. Uptime-scaling beats
   everything at scale. `ms/s per entity × entities` is the number to compare.
2. **Whether it unblocks other fixes.** A presence table (entry 3) makes entries 4, 5 and 10 cheap
   afterwards; that compounding is real and should be priced in.
3. **Whether the engine is already complaining.** A hard limit in the log (a track cap, a memory
   ceiling, a DataStore budget warning) is a bug today, not a cost tomorrow.
4. **The size of the edit only as *risk*, never as merit.** A 2,000-line restructure that removes
   two thirds of a per-entity tick is the goal, not the exception.

And the report has to say which of these you did *not* do and why, with the number — "left alone,
measured at 0.24 ms/s per entity, below the floor" is a finding. "Looked fine" is not.
