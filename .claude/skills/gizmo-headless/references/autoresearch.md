# Autoresearch on hrbx

The autoresearch skill (`~/.claude/skills/autoresearch`, tool `hc`) needs a scored command it can run
hundreds of times. hrbx is that command for Roblox: a try costs well under a second instead of a
Studio playtest. `scripts/hrbx_eval.py` turns an hrbx run into the line `hc` reads:

```
{"score": 9.82, "valid": true, "metrics": {"heap_growth_kb": 0}}
```

```bash
EVAL='python -I "<path-to-gizmo>/.claude/skills/gizmo-headless/scripts/hrbx_eval.py" --place <place> --bench <bench> --specs --repeats 3'
```

- `--bench x.luau` runs as command-bar code (`hrbx exec`) and returns `{score =, metrics =}` or
  `{valid = false, reason =}`.
- `--bench x.playtest.luau` runs as a playtest. Its last JSON line is the result, and a failed
  `test` makes the try invalid.
- `--specs` runs `hrbx test` first. A failing spec makes the try invalid, and the reason names the
  failing tests.
- The score is the median of `--repeats` runs, and `score_spread` lands in the metrics.
- Set `HRBX` before `hc init`. The evaluator reads it from the environment `hc` passes down.

## The setup every run shares

1. Put the frozen original next to the evaluator (`eval/oracle/...`) and map it into the place
   (a `ReplicatedStorage.Oracle` node). The bench checks every case against it before timing, so a
   faster wrong answer scores invalid.
2. `hc init ... --protect eval --protect <spec folder> --scope <src folder>`. Then the climb can't
   touch the oracle, the bench or the specs.
3. `--guard` holds whatever must not regress, written against the bench's metrics, e.g.
   `--guard "heap_growth_kb<=baseline*1.5"`.
4. Fill TASK.md with what's measured, what isn't (paste the timing table from SKILL.md) and what
   counts as cheating: special-casing the bench seed, editing the oracle, dropping a spec.
5. `hc baseline --repeats 3`. hrbx noise is usually under 1%, so epsilon ends up small.
6. When a climb finishes, confirm the winner in Studio with gizmo-optimization (`Profile.Compare`,
   then `try_scripts`) before `apply_fix`. The hrbx headline is the search score. The Studio number
   is the result you report.

## Use cases

| Goal | Bench | Score (direction) | Guards / validity |
|---|---|---|---|
| Faster pure-Luau hot function (targeting, pathing over a grid, inventory sort, damage calc, serializers) | `templates/bench.exec.luau` | µs per call (min) | oracle-equal on every case, specs pass, `heap_growth_kb` |
| Less bandwidth (state sync, per-frame remotes, attribute churn) | `templates/replication.playtest.luau` | bytes per player-second (min) | no new server errors. Add asserts that the client still sees the right state |
| Fewer replicated changes per round | replication template, score from `property_updates` or `remote_events_out` | count (min) | same playtest asserts as above |
| Memory leak / soak | playtest: spawn, play, `leave()` 20 players in a loop, read `gcinfo()` and instance count from `server.exec` | KB growth after N cycles (min) | `valid` only if all players fully left |
| Exploit hardening | playtest with one `test` per attack (spam, bad types, other players' ids, leave mid-purchase) | attacks rejected / total (max) | a second set of legit-flow tests must all pass, or the try is invalid |
| Bug burn-down | playtest with one `test` per open bug repro | failing repros (min, ceiling 0) | all specs pass |
| Startup cost | `hrbx exec PLACE --start` returning instances created and server errors by time T | instances or errors (min) | the game reaches its ready flag |

Keep the score on what hrbx measures truthfully. In a timing climb, a try whose hot loop gained
`Vector3`/`CFrame` method calls or Instance property reads gets a score that means nothing for
Roblox. Tell the planners so in TASK.md, and let `--expect` mechanism checks catch it.

## Worked run (2026-11-03)

`C:/Temp/hrbx-ar-demo`: `Targeting.FindNearest` over 200 targets, 50 seeded scenes with distance
ties, oracle plus 3 specs.

| # | Change | µs/call | Result |
|---|---|---|---|
| 0 | baseline: candidate table + `table.sort` per call | 44.43 (sd 0.17) | |
| 1 | single pass, strict `<`, tie-break dropped | — | invalid: `specs failed: breaks ties by lowest id` |
| 2 | single pass, squared distance via `offset:Dot(offset)` | 38.40 | +13.6%, heap growth 1432 → 0 KB |
| 3 | same, but component math instead of `:Dot` | 9.82 | +77.9% total |

Try 2 missed its prediction (predicted 8, got 38). That miss is how the `:Dot` cost in hrbx turned
up: 222 ns per call, a Rust callback. The same three versions in Studio: 21.70 → 5.97 → 6.43 µs.
Try 2 alone was the whole win (−72%), and try 3 was slightly *worse*. hrbx ranked the algorithm
change right and the engine-call swap backwards. That's why the Studio confirm step isn't optional,
and why the report's headline is the Studio number.
