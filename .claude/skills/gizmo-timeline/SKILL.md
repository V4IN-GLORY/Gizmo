---
name: gizmo-timeline
description: Writing run_timeline payloads for Gizmo: Luau across Studio, a live server and live clients on one clock, shared ctx state, tool calls mid-run, real input and assertions. Use for anything needing a running game, timing, or more than one context.
---

# Timelines

`run_timeline` plays one JSON payload across Studio, a live server and live clients. One call starts a playtest, runs code everywhere, collects into a shared table and judges the result. Prefer one timeline with ten events over ten `run_luau` calls.

Any mistakes / changes to the workflow of the timeline or caveats must be noted down to prevent any future issues, if any other Gizmo related skill is loaded in conjunction with this, you must also note down mistakes or changes to prevent issues and improve the workflow.

## Shape

```json
{
  "players": 1,
  "duration": 1,
  "events": [
    { "at": 0,   "context": "plugin", "blocking": true, "code": "..." },
    { "at": 0.2, "context": "server", "code": "..." },
    { "at": 0.5, "context": "client", "player": 1, "code": "..." }
  ],
  "assertion": "return ctx.stunned == false"
}
```

- `at` is seconds from start. `duration` is extra time held **after** the last event, not a total.
- Each `code` is a function body with `ctx`, `input` and `gizmo` in scope. `return` works.

| context | runs in | for |
|---|---|---|
| `plugin` | Studio's edit DataModel | script source, the edit session |
| `server` | live playtest server | player state, server modules, remote handlers |
| `client` | a live test client | input, UI, local effects, sending remotes like a player |

Plugin-only payloads start no playtest. Any server or client event starts one if none is open, and stops it after unless `"keepOpen": true` or one was already running.

## ctx

Held by the Gizmo server; every read and write is a round trip. Pull a value into a local if you use it twice.

```lua
-- wrong: races, reads nil about half the time
if ctx.ready then ... end

-- right: a miss returns nil and is noted in the report
if ctx:Await("ready", 2) == nil then return end
```

`ctx:Note("text")` adds a report line, `ctx:Snapshot()` copies the table. Don't name keys `Await`, `Note` or `Snapshot`.

## Assertion

Runs in Studio **after** every context finishes, with `ctx` and `gizmo`. Return `true` to pass. With none, the run passes unless a context failed.

## gizmo library

- `gizmo.Tool(name, arguments)` calls any Gizmo tool from any context, returns `ok, text`. E.g. a client event asking the server: `gizmo.Tool("run_luau", { context = "server", code = "..." })`.
- `gizmo.Render(canvas, name)` writes a Canvas to PNG (only the server has a filesystem).
- `gizmo.Game.Require(path)` reads the module the *running* server holds (gizmo-debugging). `gizmo.Remotes`, `gizmo.Exploit`, `gizmo.Bench` live there too; `gizmo.Profile` is in gizmo-optimization. Also `gizmo.Canvas`, `gizmo.Style`, `gizmo.Serialize`.

## input (client only)

Drives the real input path, so keybinds, ContextActionService and UI see it like a person. Calling a handler directly skips where the bug usually is.

```lua
input:Tap("W", 0.4)              -- always released
input:Hold("LeftShift")          -- released at teardown
input:Click(640, 400)            -- "left" | "right" | "middle"
input:Drag(100, 100, 300, 200)
input:Type("hello")
input:Scroll(640, 400, -3)
```

Any can throw (topbar click, core-bound `Escape`, button already down). Failures go to notes and the run continues.

## blocking

Events normally fire and move on. `"blocking": true` makes the schedule wait. Use it for setup at `at: 0` only; a long blocking event pushes everything after it.

## Example: permanent stun

```json
{
  "players": 1,
  "duration": 4,
  "events": [
    { "at": 0, "context": "server", "blocking": true, "code":
      "local p = game.Players:GetPlayers()[1]\nrepeat task.wait() until p.Character\nctx.ready = true" },
    { "at": 0.3, "context": "client", "code":
      "ctx:Await('ready', 5)\ninput:Tap('Q')" },
    { "at": 0.5, "context": "server", "code":
      "local ok, state = gizmo.Game.Require('ServerScriptService.Combat.StateModule')\nctx.rightAfter = state" },
    { "at": 3.5, "context": "server", "code":
      "local ok, state = gizmo.Game.Require('ServerScriptService.Combat.StateModule')\nctx.later = state\nctx.walkSpeed = game.Players:GetPlayers()[1].Character.Humanoid.WalkSpeed" }
  ],
  "assertion": "return ctx.walkSpeed > 0"
}
```

## Limits

- One playtest per Studio window. 200 events per payload.
- `ctx` values cross as JSON. Instances and functions don't survive; render with `gizmo.Serialize.Render(value)`.
- All events compile before the clock starts, so a syntax error stops the run up front.
- Several players with network delay, or frame-exact repeats: use a [gizmo-headless](../gizmo-headless/SKILL.md) playtest if r-engine is installed.
- Multiplayer (players >= 2) caveat, seen 2026-12-15: the edit window stays `EditModeActive`, so `playtest stop`/`status` and the end-of-timeline stop see nothing and the test server keeps running. The next timeline silently reuses it, with old scripts and old state (check `time()` on the server). End it from a server event: `task.delay(0.3, function() game:GetService("StudioTestService"):EndTest("done") end)`. That closes every peer, so `run_timeline` throws "FAIL -- a context failed"; the full report text is in the error message.
- `duration` must cover long-running events: the report is taken when it ends, and writes from events still running after that are lost. Rendered ctx values over ~300 chars are truncated, so pack results into one short string key.
