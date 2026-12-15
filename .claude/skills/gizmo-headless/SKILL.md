---
name: gizmo-headless
description: Run a Roblox game without Studio through headless-rbx (hrbx). Deterministic stepped playtests with many players, specs, exploit and remote-spam scenarios, network lag, replication byte counts, place diffs, and autoresearch climbs scored by hrbx, with every win confirmed back in Studio. Use for headless or CI playtests, deterministic repros, multiplayer or exploit tests, soak and leak tests, bandwidth work, or any optimization needing hundreds of measured tries.
---

# Headless Studio (hrbx)

hrbx is Studio's Play / Start Server with no window: real Luau 0.740, the full API, separate server and client peers with real replication, and time that only moves when you step it. It is a separate checkout (`<path-to-hrbx>` below) and is **not** part of Gizmo. Never vendor it in.

| Job | hrbx | Studio + Gizmo |
|---|---|---|
| Same repro every time | yes (stepped, `--seed`) | flaky timing |
| 8 players, lag, loss, spam | one process, seconds | many windows |
| Hundreds of measured tries | ~0.1–1 s each | minutes each |
| Replication bytes, remote and instance counts | exact | estimates |
| Plain Luau, Vector3, CFrame, `--!native` timing | close to Roblox | the truth |
| Instance call timing (properties, attributes, raycasts) | **5–20x off** | the truth |
| Visuals, real physics, mesh collision | no | yes |

## Setup

```bash
export HRBX="<path-to-hrbx>/target/release/hrbx.exe"
# after pulling the runtime: cargo build --release -p hrbx-cli, then re-apply references/local-patches.md
```

For interactive poking, register its MCP **per project**, since it binds one place: `claude mcp add hrbx -s local -- "$HRBX" mcp C:/Temp/hrbx/<game>.rbxl --edit` (45 tools). Scripted work is cheaper through the CLI.

## Getting a real game in

1. **Code:** `rojo build default.project.json -o C:/Temp/hrbx/<game>.rbxl` with real Rojo. hrbx's own Rojo loader fails on real projects.
2. **Studio-only content** (map, Lighting): Gizmo's `export_rbxm`, one call per service (`{ name = "<game>-Workspace", service = "Workspace" }`) or exact `paths`. Not robloxstudio's `export_rbxm`, which refuses services and can't tell duplicate names apart. Then merge:
   ```bash
   lune run .claude/skills/gizmo-headless/scripts/assemble-place.luau \
     C:/Temp/hrbx/<game>.rbxl C:/Temp/hrbx/<game>-full.rbxl \
     Workspace=$HOME/.gizmo/files/<game>-Workspace.rbxm Lighting=$HOME/.gizmo/files/<game>-Lighting.rbxm
   ```
   Roots already in the Rojo build are skipped, so disk code wins. Terrain voxels and service properties don't come across.
3. Run from a scratch folder like `C:/Temp/hrbx`. DataStores and logs land in `.hrbx/` there.
4. Boot check: `"$HRBX" run <game>-full.rbxl --time 10`. `Map is not a valid member of Workspace` means step 2 missed something.

## Commands

| Command | Use |
|---|---|
| `hrbx exec PLACE "--code=<luau>"` | command bar, returns JSON. Always the `--code=` form (code starting `--` parses as a flag) |
| `hrbx run PLACE --time S [--save OUT] [--fail-on-error]` | server scripts for S game seconds |
| `hrbx test PLACE [--filter P] [--reporter json]` | `*.spec` modules, exit 1 on failure |
| `hrbx playtest SCRIPT --place PLACE` | scripted multiplayer session, exit 1 if a `test` fails |
| `hrbx diff A B [--json]` | what a run changed, per instance |
| `hrbx serve PLACE --port N --control N` | real TCP server plus JSON-RPC control (see Safety) |

```lua
local alice = session.spawn("Alice", 1001)   -- in-process client with its own VM
session.step(1)                              -- or session.frames(n)
session.network(120, 0.05, 20)               -- latency ms, loss, jitter ms
alice:exec("return game.Players.LocalPlayer.PlayerGui.Main.Coins.Text")
alice:tap("E") alice:move({1, 0, 0}, 2) alice:moveTo({0, 3, 40}) alice:jump()
alice:gui("PlayerGui.Shop.Buy") alice:click("Workspace.Bell") alice:prompt("Workspace.Door.ProximityPrompt")
alice:fire(path, ...) alice:invoke(path, ...) alice:spam(path, 500, ...)
server.exec(code) server.get(path) server.set(path, prop, value) server.logs({ "error" })
session.stats() session.waitFor(fn, 2, "message") session.save("after.rbxl")
test("name", function() expectEq(actual, expected) end)
```

## Use cases

- **Debugging:** step to the frame before the bug, then `exec` the real module state (`require` hits that peer's cache). `run --save` plus `diff` shows what changed. `server.logs` gives stack traces.
- **Playtesting and bug fixing:** write the repro as a failing `test` in a playtest script, fix until it passes, keep it as a regression check next to the game's specs. Specs never ship.
- **Exploits:** `spam` a remote 500 times a frame, `invoke` with wrong types, `fire` at another player's objects, kick or remove players mid-action. Assert the server stayed sane.
- **Optimization:** hrbx *searches*, Studio *confirms*. Every speed win goes through gizmo-optimization (`Profile.Compare`, `try_scripts`, `apply_fix`). Good scores: replication bytes per player-second (`templates/replication.playtest.luau`), remote events, property updates, instances per round, heap and instance growth over a long soak, and pure-Luau µs per call (`templates/bench.exec.luau`). Long climbs: `references/autoresearch.md`.

## What timings mean

`--!native` scripts run through codegen and the rest in the interpreter, like Roblox. Vector3 and CFrame math time close to Roblox. Instance calls cost 5–20x more, and not by a fixed factor, so swapping one for another can rank backwards. Tables are cheaper than in Roblox, so allocation wins look smaller. Per-op table: `references/timings.md`.

- Time scores only rank changes to the *shape* of the work: fewer passes, no sort, less work per item. Never climb on Instance call swaps.
- Prefer count scores (bytes, remote calls, property updates, instances, errors). They're exact in both runtimes.
- Re-measure every timing win in Studio (gizmo-optimization Step 10) and report the Studio number.
- `gcinfo()` reads the live heap, not total allocations. Compare A vs B under the same harness only.

## Gotchas

- The local build carries patches (safeenv, codegen for `--!native` only, Vector3 fastcalls, raw metamethods, tagged CFrame). Re-apply them after pulling upstream and run their checks: `references/local-patches.md`.
- Check a client error against a Studio playtest before chasing it. hrbx still differs in places.
- A Rojo-only place has no map, so scripts indexing `workspace.Map` error at startup.
- Physics is basic: no torque, meshes collide as boxes, constraints unsolved. Don't trust physics-driven logic.
- Actors run on one thread (`task.desynchronize` is a no-op), so parallel Luau wins can't be measured.
- `loadstring` needs `ServerScriptService.LoadStringEnabled`, like Roblox.
- The lune merge may write a few default properties (`Anchored = false` in `diff`). Harmless.
- On Windows, autoresearch evaluators run in cmd. `--shell bash` may hit WSL bash with no `python`.

## Safety

Audited 2026-11-03: no build scripts, telemetry or outbound network unless asked, and Luau has no file access.
- `serve --control` opens JSON-RPC on 127.0.0.1 with **no auth and no Origin check**. Any local process or browser page can run `lua.exec` and `place.save` to any path. Only run it while using it.
- `serve --port` binds `0.0.0.0` (your LAN). Firewall it or skip `--port`.
- `--allow-http` makes real HttpService requests. Off by default.
- `hrbx verify-roblox` uploads a place version with your Open Cloud key. That's publishing, so ask first.
