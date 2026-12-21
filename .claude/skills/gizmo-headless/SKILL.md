---
name: gizmo-headless
description: Run a Roblox game without Studio through r-engine. Deterministic playtests with a real server and several clients, specs, exploit and remote-spam scenarios, network delay, leak checks, profiling, comparing Luau variants, and scored optimization loops, with every win confirmed back in Studio. Use for headless or CI playtests, deterministic repros, multiplayer or exploit tests, or any optimization needing hundreds of measured tries.
---

# Headless runs (r-engine)

[r-engine](https://github.com/Anime-Vanguards/r-engine) (by the Anime Vanguards team) runs Roblox Luau offline: instances, services, a server and real clients with replication between them, on a clock that only moves frame by frame. The same run gives the same output every time. It's a separate, optional install (GPL-2.0), so don't copy its code or binary into a project.

| Job | r-engine | Studio + Gizmo |
|---|---|---|
| Same repro every time | yes | timing varies |
| Several players, delay, remote spam | one process, usually under a second | many windows |
| Hundreds of measured tries | yes | minutes each |
| Script cost | an estimate of a client's, with its error band printed | the truth |
| Looks, sound, terrain collision, pathfinding, text filter, packet loss | no | yes |

## Setup

Get `r-engine` on `PATH` from its [releases](https://github.com/Anime-Vanguards/r-engine/releases) (Windows x64, Linux x64, macOS arm64) and check `r-engine --version`. Written against 0.29.0. If a flag is refused, read that version's [docs/cli.md](https://github.com/Anime-Vanguards/r-engine/blob/main/docs/cli.md).

## Getting a game in

1. **Code:** `--rojo default.project.json` mounts the project straight from disk. No build needed.
2. **Studio-only content** (a map, Lighting): Gizmo's `export_rbxm` with the file named after the service, like `{ name = "Workspace", service = "Workspace" }`. Then add `--snapshot ~/.gizmo/files/Workspace.rbxm`. A file with any other name is skipped with a warning. Export again when the map changes, and after switching games, since the file keeps that name.
3. **Boot check:** the place's own scripts on a server and one client, no harness:
   ```bash
   r-engine run --rojo default.project.json --run-context loopback --physics on --seconds 10
   ```

A game with no Rojo project can be saved from Studio as a file and loaded with `--snapshot game.rbxl`.

## Commands

| Command | Use |
|---|---|
| `r-engine run --harness H.luau --run-context server` | server only. `Context.Join()` lets a player in |
| `r-engine run --harness H.luau --run-context loopback` | server plus a real client, remotes both ways |
| `... --client-profile '[{"identity":{"userId":41}},{"identity":{"userId":93}}]'` | one real client per entry |
| `... --latency 6` | frames each message takes, each way (6 is 100 ms at 60 fps) |
| `... --physics on` | characters, touches, contacts. Off by default |
| `... --profile all --profile-out <dir>` | work per function and line, allocations, heap |
| `r-engine profile diff <before> <after>` | what changed between two profiles |
| `r-engine profile try variants.luau` | compare implementations over growing sizes |

A harness returns `function(Context)`, or `{ Server = ..., Client = ... }` in loopback. `Context` also fails or delays DataStore and teleport requests (`OnRequest`), seeds saved data (`SetClientProfile`), spies on methods (`Replace`) and lists live threads and connections (`Census`).

Copy a template and change the marked parts:

- `templates/playtest.luau`: boots the game's scripts on both sides, then plays and asserts.
- `templates/specs.luau`: runs every `*.spec` module.
- `templates/what-if.luau`: variants for `profile try`.

## Reading a result

stdout is one JSON summary: `status`, `errors`, `output` (every line with its time and side) and `loopback` message counts.

- Exit 1 means the harness itself failed. **An error in a game script still exits 0**, so check `errors` too.
- **A harness cut off by `--seconds` also exits 0**, sometimes with status `ok`, so its last asserts never ran. Print a line at the end and check it's in `output`.
- `unemulated` lists members r-engine doesn't simulate that the run used. Don't trust anything that depends on them. `--unemulated error` makes them raise. It doesn't list everything: pathfinding just answers `NoPath`.

## Use cases

- **Debugging:** write the repro as a failing playtest, fix until it passes, keep it next to the game's specs. Specs never ship.
- **Exploits:** spam a remote, send wrong types, act on another player's objects, leave mid-action (`Context.Leave`). Assert the server's state stayed right.
- **Saving:** make a DataStore call slow or fail through `OnRequest` and check nothing is lost or duplicated.
- **Leaks:** join and leave players in a loop and compare `Context.Census` before and after.
- **Optimization:** search here, confirm in Studio. Every speed win goes through gizmo-optimization (`Profile.Compare`, `try_scripts`, `apply_fix`), and the Studio number is the one you report. For long loops see [references/search-loop.md](references/search-loop.md).

## Gotchas

- With a harness, the game's scripts don't start on their own, so remotes have no handlers and `InvokeServer` never returns. The playtest template starts them.
- A Rojo-only run has no map, so scripts indexing `workspace.Map` fail at startup.
- There's no device input. Call the function or fire the remote the input would.
- Spring, rope and rod constraints only work with `--physics-solver nextgen`.
- Meshes are boxes to overlap queries and to raycasts with physics off.
- With physics on, moving characters add to the message counts.
- HTTP requests never leave the machine. DataStores live in memory for that run only.
- Check a surprising result against a Studio playtest before chasing it.
