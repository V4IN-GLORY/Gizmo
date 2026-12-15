---
name: gizmo-optimization
description: Profile and verify performance changes in Roblox Studio with Gizmo. Use for frame spikes, slow scripts, stutter, or a request to measure and optimize a live place.
---

# Optimize a Roblox game with Gizmo

Find the workload that misses the target, measure it, and compare the smallest useful fix under the same conditions. Keep the behavior callers rely on. Use the full-game sweep only when the request needs discovery across systems.

## Focused pass

1. **Workload and target.** Use the place, flow, device or client count the user named. Ask only when a missing detail changes the load or the success condition. Read `optimization_ledger { action = "read" }` to reuse measurements and skip rejected fixes.
2. **Baseline under that load.** Idle measures idle cost. `profile_scripts` with `observe` when the flow is already running. If it needs setup, input or coordination, schedule those plus `gizmo.Profile.Observe` in one `run_timeline`, capturing once players and controllers are ready. Record flow, client count and capture settings. Unknown hotspots or startup problems: [full-game sweep](references/full-game-sweep.md).
3. **Rank and measure.** Self time, p95, worst frames. Check what else ran in a slow frame before blaming the named function. `count_lines` and `lint_hotpaths` shortlist scripts; the baseline says what's worth fixing. Read Rojo source from disk and trace every affected caller. `autoSections` when function labels are missing; `targets` and `sections` when you know what to measure.
4. **One candidate.** Prefer cutting how often or how much work runs. Trace return shapes, state, side-effect order, timing and errors. Changes crossing functions or files, altering data shapes or replacing a system get explained and agreed before writing. Compare in one `run_timeline`: stage in the playtest, warm both, `gizmo.Profile.Hammer` and `Compare`, check `gizmo.Equiv.Check`, drift and server errors. Same inputs and load for both. Report any difference.
5. **Hand over, then verify the real workload.** Report cost, change, before/after numbers, behavior and risk. All replacement scripts go in one `try_scripts` call for the user. Once approved, `apply_fix` with a game-VM check comparing old and new; it rolls back if the check, sync or server logs fail. Re-observe at the same load. Revert a candidate whose gain disappears under real load, and write the outcome to the ledger.

## Batching

- Up to eight known `targets`, plus `sections` and `autoSections`, in one `profile_scripts` call. Targets run in sequence. Instrumentation can restart a running playtest.
- Setup, events and assertions answering one question go in one `run_timeline` (blocking setup or `ctx:Await` for dependencies). Several facts from one DataModel: one `run_luau` returning a table.
- Keep separate: the baseline that picks a target, the comparison that judges a candidate, and approval to apply. Each changes what happens next.

## Example: two known targets

`setup` returns a closure that runs repeatedly in the game VM. Use real module, args and call rate.

```json
{
  "where": "server",
  "name": "inventory-before",
  "targets": [
    {
      "label": "Inventory.FindSlot",
      "setup": "local Inventory = require(game.ServerScriptService.Inventory)\nlocal items = { 'A', 'B', 'C' }\nreturn function() return Inventory.FindSlot(items, 'C') end",
      "calls": 120,
      "seconds": 2
    },
    {
      "label": "Inventory.CountSlots",
      "setup": "local Inventory = require(game.ServerScriptService.Inventory)\nlocal items = { 'A', 'B', 'C' }\nreturn function() return Inventory.CountSlots(items) end",
      "calls": 120,
      "seconds": 2
    }
  ]
}
```

## Readouts and prerequisites

- Collect worst frame, p95, per-call time, allocation per call and heap growth as relevant. `Profile.Compare` needs >15% better per-call time or worst frame, or >25% allocation, within its regression limits. Confirm the observed workload got better before keeping. Borderline results: [candidate verification](references/candidate-workflow.md#keep-it-only-if-the-game-feels-it).
- Check the target actually ran. Missing labels, errors or implausibly small timings mean setup or an early return broke the capture. Realistic inputs, reset mutated state, no external service calls in a hammer loop (profile local work alone or stub the effect).
- Profiling needs LibMP in the place; `installLibMP = true` inserts it (a place edit). Instrumentation and swaps need Studio's script injection permission. `apply_fix` needs Rojo syncing the target file.

## References

| Need | Reference |
|---|---|
| Whole-game discovery, startup, labeling, multi-client baseline, ranking | [Full-game sweep](references/full-game-sweep.md) |
| Input data, capture sizing, custom scopes, reading reports, full old-vs-new timeline | [Profiling how-to](references/profiling-howto.md) |
| Impact review, thresholds, candidate testing, apply and rollback, headless | [Candidate workflow](references/candidate-workflow.md) |
| Hot-path patterns and fixes | [Antipatterns](references/antipatterns.md) |
| Missing labels, failed sync, odd numbers | [Gotchas](references/gotchas.md) |
| LibMP API, profiler scopes, standalone example | [guide](references/libmp-guide.md), [API](references/libmp-api.md), [scopes](references/scopes/INDEX.md), [examples](references/examples/) |

Cross-context events: gizmo-timeline. Live module state: gizmo-debugging. Add newly verified pitfalls to the matching reference.
