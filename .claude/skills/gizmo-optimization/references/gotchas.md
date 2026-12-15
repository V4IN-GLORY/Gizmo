# Profiler and playtest gotchas

Open this reference when a result looks wrong.

- **Worst frame is nowhere near your label** → the spike is physics, GC, rendering or another
  script. Say so; don't optimize the thing you were asked about if it isn't the thing.
- **The game hitches every time you capture** → the snapshot or the walk landed in one frame. See
  "Capturing without costing frames" in the howto.

- **Observe shows nothing script-shaped** → nobody was playing during the window, or the load
  driver hadn't started yet. Put the `Observe` a second after the `Wander` events begin.
- **`autoSections` broke the script** → the instrumenter misread a body start (an exotic return
  type annotation, say). `get_logs` shows the compile error; fall back to hand `sections` for that
  script and tell me the construct.
- **`apply_fix` says the sync never landed** → the Rojo plugin isn't connected. It already reverted
  the file; connect Rojo and call it again.
- **Equiv reports differing error messages on probes only** → the two versions fail the same
  inputs differently (`attempt to iterate over nil` vs `attempt to get length of nil`). Behaviour
  change on bad input; usually fine, always in the report.
- **No labels in the report** → the function never ran (setup errored, check the load line), the
  label has a typo, the capture evicted it (load longer than frameLimit), or the scope was in a
  context you didn't capture (`where`). In Play Solo server and client are one DataModel, so
  `where = "server"` sees both.
- **`$Script` dominates** → un-labelled Luau. Add sections, or the cost is in a script you haven't
  looked at yet: use `get_logs` and `search_scripts` for other `Heartbeat` connections.
- **Heap climbs every run and never drops** → leak. Connections not disconnected, tables keyed by
  instances that are gone, `Clone()` without `Destroy()`. Profile the *cleanup* path too.
- **LibMP won't load** → wrong version for this Studio build (`IsBackendReady()` false), or it was
  pasted into a script with script analysis on and Studio truncated it. Get the release file.
- **Capture too big** → lower `frameLimit`, or fewer threads' worth of work in the frame (stop
  other test clients).
- **`sections` failed with a syntax error** → the range ended mid-block. `get_logs` shows the
  script's compile error with the (shifted) line.
- **Playtest restart lost state** → the user had something set up in a running playtest and
  `sections` or `try_scripts` restarted it. Warn before either when a playtest is already up.
- **Two Studio windows** → playtest DataModels attach to whichever window's plugin connected
  last, so `where = "server"` can point at the wrong window's test and the first window's socket
  can drop when a test starts. One Studio window while profiling.
- **Studio's copy of the script isn't the one on disk** → `search_scripts { drift = true }` before
  you read lines for `sections`; line numbers must match what Studio has.
- **The function is a method on an object** → `setup` builds or fetches the object and returns a
  closure: `return function() obj:Method(args) end`.
- **Time is in a yield** → profiler scopes end at yields. `gizmo.Bench.Run` for wall time; profile the
  non-yielding pieces separately.
- **Numbers look impossibly small** → the function early-returned on your fake data. Check the
  section labels inside it ran (`n` > 0).
- **`vm: "game"` fails with `payload must be a ModuleScript`** → the game-VM bridge is unavailable
  in this build. Use `context = "server"` / `"client"` with the default plugin VM instead: instance
  reads, property reads/writes and `os.clock()` micro-benchmarks all work there. What you lose is
  the shared `require` cache and the game’s `_G` — a `_G.X` read in that context returns nil even
  when the game has set it, so never conclude "this global is nil, so that line errors every frame"
  from there.
- **`run_luau` cancels at 10 s unless you pass `timeoutSeconds` (max 60)** → "the snippet was still running after 10s and was cancelled".
  Split long measurements — sample 6 s twice rather than 12 s once — and return the uptime with the
  numbers so the halves still line up on the same x-axis.
- **The Output window is flooded** → a place that logs continuously (missing assets, failed
  animations) buries `print` before `get_logs` can read it, and `run_luau` returns only ~400
  characters. Return a compact `string.format` of the four numbers you need; do not plan to print a
  report and read it back.
- **A sampling loop trips the repeat guard** → calling `run_luau` with a near-identical body several
  times gets flagged as repeating a call. Vary the snippet per sample (frame count, label) and it
  passes.
- **A warning that you are repeating a tool call may be spurious** → it is worth checking the
  arguments actually differed before abandoning a working sampling loop.
- **Labels registered but `enter=0 exit=0`** → an unbalanced `debug.profilebegin`/`profileend` pair
  (begin outside a time gate, end inside). It corrupts the scope stack and zeroes every label in
  that script. Grep for a begin and its matching end sitting at different indent levels.
- **`FindTimerId` returns `0` when it finds nothing, and `0` is truthy in Luau** →
  `FindTimerId(x) or fallback` silently takes the `0`. Compare against `0` explicitly; IDs start at 1.
- **Scope-label timer names do not carry the `::` prefix, but Studio's own UI labels do** →
  filtering `TimerName` on `sub(name,1,2) == "::"` returns `::DevConsoleMaster`,
  `::PlaceAnnotationsGui` and friends while missing every label the script defines. Match the text.
- **LibMP spikes the game from `plugin` as well as `server`** → the plugin VM shares the process, so
  a full-capture walk lands in the same frame graph. `context` is not a safe harbour: set the frame
  limit to 8 before capturing, or let `profile_scripts` summarise it.
- **`$Script` is not the only script scope — you usually get the real names.** Some LibMP builds
  report `Script_<ScriptName>` per script (self and inclusive time, `n`, worst frame), which is the
  fastest way to rank scripts and far better than guessing from the source. Look for a `Script_`
  row *before* concluding the capture has no script attribution, and read `n` as well as time: a
  name that aggregates many clones of one script tells you the script is instantiated more than
  once — check how many copies are live before optimising the code inside a single one.
- **The Developer Console pollutes every capture** → `::DevConsoleMaster`, `::Commit` (up to 15 ms),
  `Typesetter::shape` and `fillGuiVertices` all appear in the top rows. Ask for it to be closed
  before capturing — but do ask for its Scripts tab: **Activity %** and **Rate (/s)** per script are
  the fastest ranking available and no Gizmo tool exposes them.
- **`prim.*` labels sum to more than the script's self time** → they nest (`prim.Find` inside a
  `prim.Walk` filter) and each counts its inclusive time. That is the right number for "what does
  this primitive cost the frame"; say it is inclusive when you quote it.
- **A shipped `debug.profilebegin` label built with `..`** → the concatenation allocates a string
  per call and costs more than the scope it labels. Labels that stay in the code are literals only.
- **Capture left running after a hand-written `Observe`** → `EnableCapture(false)` was never
  called, and every frame since has been paying for a ring buffer nobody reads. Check it before
  measuring the next arm.
- **Worst frame is nowhere near your label** → your function isn't the problem; the spike is
  physics, GC, rendering, or a different script. Say so; don't optimize the thing you were asked
  about if it isn't the thing.
- **The game hitches every time you capture** → the snapshot or the walk is landing in one frame.
  Smaller frame limit, capture off between windows, walk spread over frames, walk a slot in Edit
  mode, or take it to Lute. See "Capturing without costing frames" in `profiling-howto.md`.
