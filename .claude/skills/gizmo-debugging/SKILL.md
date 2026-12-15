---
name: gizmo-debugging
description: Debug Roblox runtime state and review server-side remote handlers with Gizmo. Use for live module state, traffic observation, security audits, and timing a function under load.
---

# Debugging the running game

Live debugging needs a playtest: `playtest { action = "start" }`, or a `run_timeline` with server or client events starts its own. Source review can start from the edit session or project files.

## A module's real state

The plugin's VM has its own `require` cache. `require(SomeModule)` from the plugin builds a **fresh copy**, so it looks newly initialised and hides what the game accumulated. `gizmo.Game` runs against the game's own cache:

```lua
local ok, state = gizmo.Game.Require("ServerScriptService.Combat.StateModule")

local ok, text = gizmo.Game.Eval([[
    local Effects = require(game.ReplicatedStorage.Modules.Effects)
    return { active = Effects.Active, count = #Effects.Queue }
]])
```

Or `run_luau { context = "server", vm = "game", code = "..." }`. Only text comes back, since functions can't cross VMs. **`vm = "plugin"` (default) for anything touching instances**, `vm = "game"` for "what does this module hold right now".

## Remote traffic

```lua
gizmo.Remotes.WatchAll(game.ReplicatedStorage.Remotes)
-- later event
ctx.traffic = gizmo.Remotes.Report()
```

- **RemoteEvent** is observed: an extra `OnServerEvent` listener can't change behaviour.
- **RemoteFunction** is hooked: it has one callback, so the watcher sits in front and calls through. `gizmo.Remotes.Stop()` restores it.
- `WatchAll` catches remotes made later. `Watch(remote)` does one, `Calls()` gives the raw list, `Clear()` empties it.
- Watch server-side to see what clients send, client-side to see what the server pushes.

## Reviewing remote handlers

For security audits or changing a server-side handler:

1. Find `OnServerEvent` and `OnServerInvoke` in the project and its remote router. Read each handler and follow its validators and services. Studio-only source: `search_scripts` per binding pattern, grouped together; `drift = true` to tell the Studio copy from Rojo's.
2. Check what the server verifies before changing state: permission and ownership, input type and bounds, server-owned currency or progression, rate limits on costly or state-changing actions. Trace shared validation once and check each caller reaches it before the effect.
3. Report handler and location, the missing or misplaced rule, affected state and the fix. Say what was outside the review. Verify fixes with the project's handler or validator tests: allowed requests pass, rejected ones leave state unchanged.

Platform guidance: [client-server boundary](https://create.roblox.com/docs/scripting/security/client-server-boundary).

## Timing a function under load

```lua
local report = gizmo.Bench.Run(function()
    Combat.ResolveHit(dummyA, dummyB)
end, { times = 2000, perFrame = 50, warmup = 20 })
ctx.hit = gizmo.Bench.Summarise(report)
```

- Options `{ times, seconds, perFrame, args, warmup }`. `perFrame` yields between batches like real load.
- Report: `calls, errors, firstError, totalMs, meanMs, minMs, maxMs, p50Ms, p95Ms, p99Ms, elapsedSeconds`. **Read p99, not mean**; a p99 forty times the median is the hitch.
- Bench says how long, not where or what else ran. For that, `profile_scripts` (gizmo-optimization).

## Without Studio

Same-frame repeats, several players or network delay reproduce faster offline with [gizmo-headless](../gizmo-headless/SKILL.md), if r-engine is installed. Write the repro as a failing playtest, then fix it here against the real engine.

## Output and errors

`get_logs { context = "server" }` reads the live server's output buffer, including your scripts' errors. Timelines fold each context's output into their notes.
