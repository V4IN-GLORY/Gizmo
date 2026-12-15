# Hard suite: Gizmo-only runs (2026-12-15, Claude Opus 5.5 subagents)

Solver = fresh subagent, only `mcp__gizmo__execute`, no access to `assets/benchmarks/`. Score = hidden checker run afterwards.

| Task | Checker | Solver tokens | Tool calls | Duration | Notes |
|---|---:|---:|---:|---:|---|
| X01 multiplayer bug hunt | 3/3 | 110,925 | 23 | 9m 50.6s | early runs hit stale multiplayer servers (stop doesn't end test) |
