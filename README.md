<p align="center">
  <img src="assets/logo.png" alt="Gizmo" width="260" />
</p>

<h1 align="center">Gizmo</h1>

<p align="center">
  A fast, low-token Roblox Studio MCP bridge for AI coding agents.
  Named after one of my cats.
</p>

---

Gizmo hooks Claude Code (and any other stdio MCP client) straight into Roblox Studio so your agent can run Luau, inspect and screenshot UI, run live playtests, profile frame times, and debug both Edit mode and running server/client sessions.

Most Studio bridges either dump 20+ massive tool schemas into every prompt or force the model into slow one-call-at-a-time loops. Gizmo is built around saving tokens, cutting round-trips, and staying out of your way.

## Why Gizmo is fast and cheap on tokens

**One tool in context instead of twenty.**
In Code Mode (the default), Gizmo only exposes a single `execute` tool backed by an in-process QuickJS WASM sandbox. You don't burn thousands of input tokens on tool schemas the model isn't using, and the tool list stays byte-stable across Studio disconnects so your prompt cache never gets busted. Whenever the agent needs parameter docs for a specific tool, it calls `gizmo.help("playtest")` inside the sandbox.

**One round-trip instead of five.**
Instead of ping-ponging between the LLM and Studio for every tiny step, the agent writes a short async JS/TS snippet using `gizmo.*` bindings — chaining setup, `Promise.all` reads, `playtest({ action: "run" })`, assertions, and cleanup in a single call. Intermediate payloads stay inside the sandbox; only the final `return` value enters the conversation.

**Compact replies by default.**
Every noisy Studio output is trimmed before it hits context:
- `get_tree` collapses long runs of identical siblings into one line.
- `search_scripts` groups matches by script and merges overlapping context.
- `get_logs` deduplicates repeated log lines while preserving order and timestamps (`raw: true` if you want everything expanded).
- `run_luau` shares column headers and path prefixes across uniform table rows.
- Large Edit reads include a revision token (`ifRevision`) so follow-up checks return a short "unchanged" reply instead of resending the same text.

**Studio stays connected across restarts.**
Gizmo automatically spawns a tiny detached bridge daemon on `127.0.0.1:8791`. Restarting Claude Code, opening a second terminal, or switching sessions won't drop your Studio connection — new clients just proxy through the existing bridge immediately.

## Benchmarks

Gizmo was benchmarked head-to-head against Roblox Studio's official MCP and Chrrxs `@chrrxs/robloxstudio-mcp@3.7.0` on the same live Studio place using raw `claude-sonnet-5-5` (no skills, no slash commands, no local file access — every answer had to come from live Studio tool calls).

### How it's run and scored

- **Fairness:** non-relevant and destructive tools (asset generation, saving/closing places, Open Cloud uploads) are blocked on all three servers, and mutating/runtime tasks run serially so Studio isn't contended.
- **Strict oracles:** every task requires a single JSON object verified against exact ground-truth keys, strict booleans, and tight numeric tolerances (`1%` on the intense suite, `0.1%` on the 30-run suite) with zero errors.
- **Full accounting:** input tokens include `input_tokens + cache_read_input_tokens + cache_creation_input_tokens`, and timing uses Claude's reported `duration_ms` (excluding CLI startup/teardown).

### Intense 10-task suite (`h01`–`h10`, Sonnet 5.5)

These 10 tasks cover real end-to-end Studio workflows across three categories:

- **Deep read-only inspection & cross-referencing**
  - `h01-deep-audit` — traverse all `ModuleScript` descendants in `Packages`, total their lines, find the largest module and max nesting depth, and bucket `StyleRule` selectors by prefix.
  - `h02-style-xref` — cross-reference `StyleSheet` token attributes against `StyleRule` `TextColor3` properties and script source to count referenced vs. unreferenced tokens.
  - `h10-full-forensic` — aggregate part counts, volumes, lighting classes, style sheets, exported functions, and script line totals across 6 Roblox services in one report.
- **Edit-mode building, scripting & refactoring**
  - `h03-gate-pivot` — build a 3-part welded gate Model with a `PointLight`, `PivotTo` with a 90° Y rotation, verify rotated world coordinates and `GetBoundingBox()`, then clean up.
  - `h04-module-spec` — create a clamped stateful counter `ModuleScript`, `require()` it to test overflow, underflow, and snapshot isolation, then clean up.
  - `h05-refactor-audit` — seed 3 scripts with 8 deprecated Luau calls (`wait`, `tick`, `pairs`), count them, refactor all 3 in place to `task.wait`/`os.clock`/generalized iteration, verify 0 remain, then clean up.
  - `h06-ui-stylelink` — construct a `ScreenGui` with `UIListLayout`, `UIPadding`, `UICorner`, 3 ordered buttons, and a `StyleLink` wired to a `StyleSheet`, read back and verify, then clean up.
- **Live playtest runtime (server + client)**
  - `h07-runtime-replication` — start a 1-player playtest, set `Humanoid.WalkSpeed` and a custom attribute on the **server**, verify replication on the **client**, and stop playtest.
  - `h08-runtime-remote` — create a `RemoteEvent` and server `Script` in Edit mode, boot playtest, fire from the client, check both the returned value and server runtime logs, stop, and delete temporary instances.
  - `h09-runtime-physics` — place an anchored floor and unanchored drop part in Edit mode, boot playtest, wait on the server for physics to settle (`Y ≈ 13`), stop, and clean up.

**Totals across all 10 tasks:**

| Server | Pass | Input | Output | Raw Cost | Cold-Start Cost* | Claude `dur` | Turns | Calls | Errors |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Roblox Studio MCP | 10/10 | 1,752,035 | 18,576 | $0.7482 | $1.5681 | 168.8s | 71 | 61 | 0 |
| Chrrxs MCP 3.7.0 | 10/10 | 979,235 | 13,005 | $0.5118 | $1.0388 | 129.1s | 50 | 40 | 1 |
| Gizmo Classic (`6eca352`) | 10/10 | 225,286 | 9,358 | **$0.2742** | $0.4495 | 84.3s | 29 | 19 | 0 |
| **Gizmo Code Mode** | **10/10** | **143,988** | **8,328** | $0.3071 | **$0.3998** | **81.3s** | **20** | **10** | **0** |

- **Gizmo Code Mode vs Roblox Studio MCP:** **-91.8% input tokens (12.2× fewer)**, -55.2% output, -59.0% raw cost (2.4× lower) / **-74.5% cold-start cost (3.9× lower)**, -51.8% time (2.1× faster), **-83.6% calls** (10 vs 61).
- **Gizmo Code Mode vs Chrrxs MCP 3.7.0:** **-85.3% input tokens (6.8× fewer)**, -36.0% output, -40.0% raw cost (1.7× lower) / **-61.5% cold-start cost (2.6× lower)**, -37.0% time (1.6× faster), **-75.0% calls** (10 vs 40).
- **Gizmo Code Mode vs Gizmo Classic (`6eca352`):** **-36.1% input tokens**, -11.0% output, **-11.1% cold-start cost**, -3.6% time, **-47.4% calls** (10 vs 19).
- **\*Why raw cost favors Classic ($0.2742) over Code Mode ($0.3071) while cold-start cost favors Code Mode ($0.3998 vs $0.4495):** in sequential runs, Turn 1 inherits cross-run `cache_read_input_tokens` (`$0.10/M`) instead of paying cold 1h `cache_creation_input_tokens` (`$4.00/M`). Across the 10 tasks, Roblox received `210,228` warm Turn-1 tokens (`$0.8199` discount), Chrrxs received `135,135` (`$0.5270`), Classic received `44,959` (`$0.1753`, including full tool-schema hits on `h07`–`h09`), and Code Mode received `23,751` (`$0.0926`). Normalizing Turn 1 to cold cache (`+$3.90/M` on Turn 1 `cache_read`) puts **Gizmo Code Mode** lowest overall (`$0.3998` vs `$0.4495` Classic).

<details>
<summary>Per-task breakdown (Input · Raw / Cold Cost* · Output · Dur · Calls)</summary>

| Task | Roblox Studio MCP | Chrrxs MCP 3.7.0 | Gizmo Classic (`6eca352`) | Gizmo Code Mode |
|---|---|---|---|---|
| `h01-deep-audit` | `80,896i · $0.126 ($0.126*) · 1,039o · 8.1s · 2c` | `39,048i · $0.093 ($0.093*) · 1,027o · 6.9s · 1c` | `15,308i · $0.027 ($0.040*) · 729o · 5.6s · 1c` | **`14,221i · $0.040 ($0.040*) · 903o · 5.7s · 1c`** |
| `h02-style-xref` | `80,529i · $0.034 ($0.123*) · 791o · 6.3s · 2c` | `79,300i · $0.045 ($0.104*) · 1,495o · 11.1s · 3c` | `15,042i · $0.024 ($0.037*) · 515o · 4.4s · 1c` | **`13,778i · $0.024 ($0.035*) · 512o · 4.2s · 1c`** |
| `h03-gate-pivot` | `151,271i · $0.077 ($0.167*) · 2,161o · 15.8s · 7c` | `79,931i · $0.043 ($0.102*) · 1,267o · 9.6s · 3c` | `16,010i · $0.031 ($0.044*) · 932o · 6.5s · 1c` | **`14,609i · $0.030 ($0.040*) · 871o · 5.9s · 1c`** |
| `h04-module-spec` | `164,497i · $0.053 ($0.143*) · 1,558o · 12.9s · 5c` | `38,680i · $0.028 ($0.087*) · 617o · 4.7s · 1c` | `15,276i · $0.026 ($0.039*) · 589o · 4.4s · 1c` | **`13,936i · $0.025 ($0.035*) · 531o · 3.8s · 1c`** |
| `h05-refactor-audit` | `218,742i · $0.096 ($0.186*) · 3,042o · 24.0s · 8c` | `102,751i · $0.056 ($0.115*) · 1,858o · 14.7s · 5c` | `25,141i · $0.038 ($0.051*) · 1,280o · 9.2s · 2c` | **`14,647i · $0.032 ($0.042*) · 979o · 6.6s · 1c`** |
| `h06-ui-stylelink` | `188,292i · $0.085 ($0.174*) · 2,004o · 14.8s · 7c` | `161,384i · $0.063 ($0.122*) · 2,060o · 17.2s · 7c` | `32,037i · $0.035 ($0.048*) · 1,045o · 8.2s · 3c` | **`14,654i · $0.032 ($0.042*) · 945o · 5.8s · 1c`** |
| `h07-runtime-replication` | `191,035i · $0.052 ($0.141*) · 1,234o · 17.8s · 6c` | `158,286i · $0.048 ($0.107*) · 1,080o · 18.3s · 7c` | `15,356i · $0.014 ($0.042*) · 848o · 10.2s · 1c` | **`13,884i · $0.026 ($0.036*) · 584o · 12.9s · 1c`** |
| `h08-runtime-remote` | `279,154i · $0.091 ($0.180*) · 2,326o · 26.5s · 10c` | `140,449i · $0.049 ($0.108*) · 1,190o · 19.5s · 6c` | `43,282i · $0.030 ($0.059*) · 1,543o · 16.4s · 5c` | **`15,532i · $0.039 ($0.049*) · 1,321o · 16.5s · 1c`** |
| `h09-runtime-physics` | `316,266i · $0.107 ($0.196*) · 3,013o · 32.0s · 12c` | `140,210i · $0.050 ($0.108*) · 1,264o · 19.0s · 6c` | `32,184i · $0.017 ($0.046*) · 857o · 11.9s · 3c` | **`14,442i · $0.029 ($0.040*) · 786o · 14.0s · 1c`** |
| `h10-full-forensic` | `81,353i · $0.028 ($0.132*) · 1,408o · 10.4s · 2c` | `39,196i · $0.036 ($0.094*) · 1,147o · 8.0s · 1c` | `15,650i · $0.032 ($0.044*) · 1,020o · 7.5s · 1c` | **`14,285i · $0.030 ($0.040*) · 896o · 5.9s · 1c`** |

</details>

### Long multi-phase workflows (`L01`–`L02`, Code Mode vs Classic)

Code Mode's biggest edge shows up on multi-phase jobs where normal tool-calling spirals into 6–10 turns of context accumulation:

- **`L01-full-feature-lifecycle`** (5 phases, 12/12 facts) — Edit audit → create & refactor legacy script + `require` check → build physics rig + `RemoteEvent` + server script → boot live 1-player playtest verifying `WalkSpeed` replication, physics settling, remote echo, and server logs → stop playtest and clean up all 4 temporary instances.
- **`L02-multi-system-audit-ui-pivot`** (4 phases, 9/9 facts) — StyleSheet token cross-reference audit → build 5-button `ScreenGui` with `StyleLink` → build welded 3-part gate and 90° `PivotTo` → verify and clean up both.

| Task | Mode | Pass | Input | Output | Cost | Claude `dur` | Turns | Calls |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| `L01-full-feature-lifecycle` | Gizmo Classic | 12/12 | 94,254 | 3,173 | $0.0888 | 26.5s | 10 | 9 |
| `L01-full-feature-lifecycle` | **Gizmo Code Mode** | **12/12** | **17,065** | 3,866 | **$0.0836** | 30.4s | **2** | **1** |
| `L02-multi-system-audit-ui-pivot` | Gizmo Classic | 9/9 | 65,934 | 2,760 | $0.0654 | 20.2s | 6 | 5 |
| `L02-multi-system-audit-ui-pivot` | **Gizmo Code Mode** | **9/9** | **13,404** | **1,903** | **$0.0349** | **12.1s** | **2** | **1** |

Across both long workflows, Code Mode cuts input tokens by **-81.0%**, drops total tool calls from **14 → 2**, and cuts combined cost by **-23.2%** (up to **-46.6%** on `L02`).

### Core 10-task suite (`t01`–`t10`, 3 trials × 10 tasks = 30 runs)

Covers 10 everyday inspection, editing, debugging, and runtime tasks run 3 times each on Sonnet 5.5. The suite runs against an older legacy UI sandbox fixture place—a static test place containing a sample `CyberpunkHUDRules` `StyleSheet`, a `ReplicatedStorage.Design` module, and a handful of seeded layout/runtime quirks—kept frozen so all three MCP servers are scored against the exact same live Studio hierarchy:

- `t01-tree` — list direct children of `ReplicatedStorage` (`{name, class}`) and count `StyleRule` children under `CyberpunkHUDRules`.
- `t02-scripts` — enumerate every `Script`, `LocalScript`, and `ModuleScript` across `ServerScriptService`, `StarterPlayer`, and `ReplicatedStorage` (skipping `Packages`) with exact line counts.
- `t03-code-search` — find every `function Design.<name>` declaration and its 1-based line number in `ReplicatedStorage.Design`, plus count exact `"StyleRule"` occurrences.
- `t04-lighting` — read `Lighting` properties (`ClockTime`, `Brightness`), post-processing values (`Atmosphere`, `SunRays`, `DepthOfField`), and direct children.
- `t05-style-rules` — inspect `StyleRule:GetProperties()` keys on `.Panel` and `.Tab.Active` under `CyberpunkHUDRules`.
- `t06-geometry` — compute `Baseplate` top Y, `SpawnLocation` bottom/top Y, the vertical gap between them, and `SpawnLocation.Enabled`.
- `t07-runtime-humanoid` — boot a 1-player playtest, read live server player count, `Humanoid` `RigType`, `WalkSpeed`, `MaxHealth`, and `Workspace.Gravity`, then stop.
- `t08-runtime-output` — boot a 1-player playtest, capture runtime server/client startup prints and the local player's `PlayerGui` children, then stop.
- `t09-edit` — create a 3-part anchored `Model` in `Workspace`, read back part count and `GetBoundingBox()` X size, delete it, and verify removal.
- `t10-debug` — read-only forensic investigation of three bug reports (floating spawn gap, `Shared.Hello` startup behavior, missing Edit-mode HUD) across `Workspace`, startup scripts, network remotes, `StarterGui`, `StyleSheet`s, and `Design` exports.

| Server | Pass | Input | Output | Cost (30 runs) | Calls | Errors |
|---|---:|---:|---:|---:|---:|---:|
| Roblox Studio MCP | 30/30 | 3,186,160 | 30,653 | $1.4376 | 97 | 2 |
| Chrrxs MCP 3.7.0 | 30/30 | 1,710,716 | 21,704 | $1.1367 | 64 | 0 |
| **Gizmo (`query`)** | **30/30** | **585,314** | **19,039** | **$0.8340** | **61** | **0** |

That's **-81.6% input tokens** vs Roblox Studio MCP and **-65.8%** vs Chrrxs MCP with 30/30 passes and zero errors.

### Large-scale 3D building + visual review (High Gothic Cathedral Citadel, Astra 6.3 Medium)

To stress-test heavy procedural 3D construction and multi-angle visual verification, **Gizmo Code Mode**, **Chrrxs MCP 3.7.0**, and **Roblox Studio MCP** were run head-to-head with identical `gpt-6.3-astra` (`reasoningEffort: medium`) agents on the 10-zone **Monumental High Gothic Cathedral Citadel** prompt (9 exterior zones + walkable vaulted interior, ~40k parts, 8 full reference screenshots + 32 tiled quadrants, and 8-angle visual review). Full protocol and prompt live in [docs/benchmark-cathedral.md](docs/benchmark-cathedral.md).

| Metric | **Gizmo Code Mode** | Chrrxs MCP 3.7.0 | Roblox Studio MCP | Gizmo vs Chrrxs | Gizmo vs Roblox |
|---|---:|---:|---:|---:|---:|
| **Model Calls (Steps)** | **18** | 21 | 26 | **-14.3%** | **-30.8%** |
| **Total Tokens** | **1,021,913** | 1,274,741 | 1,392,424 | **-19.8%** | **-26.6%** |
| **Uncached Input** | **64,570** | 74,628* *(86,788 norm.)* | 97,512 | **-25.6% norm.** | **-33.8%** |
| **Output Tokens** | **17,951** | 21,475 | 20,440 | **-16.4%** | **-12.2%** |
| **Peak Context** | **79,735 tok** | 86,728 tok | 97,437 tok | **-8.1%** | **-18.2%** |
| **API Cost (cold-start norm.)*** | **$1.6104** | $2.0199 *($1.9275 raw)* | $2.1075 | **-20.3%** | **-23.6%** |
| **Wall-Clock Duration** | **7m 17.7s** | 8m 29.2s | 8m 14.3s | **-71.5s (-14.0%)** | **-56.6s (-11.4%)** |
| **Visual Captures (8 angles)** | **2 `capture_view` sheets** | 12+ `capture_screenshot` | 20 `screen_capture` | **~6× fewer** | **10× fewer** |
| **Parts Generated** | 39,904 (1,934 models) | 38,469 (927 models) | 42,444 (1,496 models) | +3.7% | -6.0% |

*\*Chrrxs inherited `12,160` cached tokens on Step 1 (`$0.0924` warm-prefix discount); Gizmo and Roblox started cold (`0` cached).*

On the **pure code-generation slice alone** (excluding reference inspection and visual review), all three are much closer — **$0.8517** (Gizmo) vs **$0.8744** (Chrrxs) vs **$0.9024** (Roblox), with Gizmo using **-58% to -60% fewer uncached input tokens** (`6,632` vs `15,739` / `16,713`) — because ~75% of build-only cost is raw Luau output tokens (`$40/M`) that don't depend on the MCP transport. Once visual verification and iteration kick in, Gizmo's contact sheets and single-call linting open up the full **-20.3% to -23.6% cost** and **-19.8% to -26.6% token** lead.

<details>
<summary>Cathedral benchmark reference &amp; Gizmo native <code>capture_view</code> contact sheets (39,904 parts, 8 angles in 2 calls)</summary>

**Reference target (4 of 8 reference screenshots):**

![Cathedral reference target](assets/benchmarks/cathedral/reference.jpg)

**Gizmo Code Mode v3 — native `capture_view` sheet 1 (Overview, Forecourt, West Facade, Left Elevation):**

![Gizmo v3 exterior capture_view contact sheet](assets/benchmarks/cathedral/gizmo-exterior.jpg)

**Gizmo Code Mode v3 — native `capture_view` sheet 2 (Skybridge, Rear Chevet, Interior Gallery, Vaulted Nave):**

![Gizmo v3 interior capture_view contact sheet](assets/benchmarks/cathedral/gizmo-interior.jpg)

</details>

## Where Gizmo shines — and where it doesn't

### Where Gizmo shines most
- **Multi-step Studio inspection, auditing, and refactoring:** Cutting 5–10 tool turns down to 1 Code Mode `execute` call saves **80–93% of input tokens** and halves wall-clock time (`h01–h10`, `L01–L02`, `t01–t10`).
- **Live playtest & server/client verification:** `playtest({ action: "run" })` and `run_timeline` run server + client Luau, capture logs, assert replication/physics, and stop in a single round-trip.
- **Multi-angle 3D visual review & scene linting:** `capture_view` stitches up to 6 custom exterior/interior camera angles into one high-res JPEG contact sheet (2 calls instead of 20 `screen_capture` calls on the Cathedral benchmark), and `gizmo.Scene.Lint(root)` audits bounds, part counts, collisions, floating parts, buried parts, and z-fighting (flickering surfaces) in one shot, lists repeated mistakes once with a count, and says what it skipped.
- **Iterative modular Luau sessions:** `define({ name, source })` / `define({ libs })` persists reusable Luau libraries per place as `gizmo.lib.<Name>`, avoiding helper re-emission across turns, while automatic 8k output caps + `gizmo.out(id)` spill storage keep context lean.

### Where the edge narrows (agentic trade-offs)
- **One-shot procedural generation from scratch:** When an agent spends most of its budget emitting 15k+ tokens of new Luau (output tokens at `$40/M` = ~75% of cost) and only calls Studio once, the MCP transport barely moves the needle — Gizmo's build-only edge narrows to ~5–6% (`$0.85` vs `$0.90` on the Cathedral code-gen slice).
- **Clients with their own local JS sandbox (e.g. Codex):** When the host client already buffers multi-turn code in local memory before sending one payload to Studio, Code Mode's local-batching advantage is partially duplicated by the client until the agent starts querying, linting, or visually reviewing Studio state.
- **Trivial single-call tasks:** On a 1-step lookup or tiny edit where there's no multi-turn loop to collapse, Code Mode's JS wrapper can add a few extra output tokens compared to a direct single tool call (passing `{ luau }` directly without `code` avoids this).

## Simple setup

You need **Node 20+**, **git**, and **Rojo 7.7** on `PATH` (if you use Rokit, run `rokit install` first).

**1. Clone and build**

```bash
git clone https://github.com/V4IN-GLORY/Gizmo
cd Gizmo
npm ci
```

`npm ci` compiles `server/dist`, builds `Gizmo.rbxmx`, and installs the optional OpenPencil icon renderer in one shot.

**2. Add it to Claude Code (or any stdio MCP client)**

```bash
claude mcp add gizmo -- node "<path-to-repo>/server/dist/index.js"
```

Start a session once so Gizmo generates a local auth token, then print it:

```bash
npm --prefix server run token
```

**3. Drop the plugin into Studio**

Copy `Gizmo.rbxmx` from the repo root into your Roblox Studio plugins folder and restart Studio:

- **Windows:** `%LOCALAPPDATA%\Roblox\Plugins\`
- **macOS:** `~/Documents/Roblox/Plugins/`

**4. Connect**

Click **Gizmo → Panel** in Studio's Plugins toolbar, paste the token, and hit **Connect** (port defaults to `8791`). Ask your agent to run `gizmo.status()` and you're live.

> Want to update later? Use the **Updates** section right inside the Studio panel to pull server updates and hot-reload `Gizmo.rbxmx` without touching the plugins folder again.

**5. Optional: use the skills in your own game**

Agents only see `.claude/skills/` while working inside this repo. To use the guides in your own project, copy the `gizmo-*` folders into that project's `.claude/skills/`, or into `~/.claude/skills/` to have them everywhere. Gizmo works without them. `gizmo-icons` still runs its script from your Gizmo clone.

**6. Optional: meshes for fine detail**

Gizmo builds with parts by default. Small details and natural shapes usually look better as meshes, so before a scene build, agents list what will be parts and what will be meshes, and ask if that's fine. They are made as EditableMeshes in Studio and uploaded through AssetService, only after you say yes. Nothing extra to install.

## How it's laid out

- `server/` — MCP server, QuickJS Code Mode sandbox, detached bridge daemon, auth, UI rasterizer, and updaters.
- `src/plugin/` — Responsive dockable Studio panel, WebSocket/HTTP bridge, playtest & timeline runner, and Luau tools.
- `openpencil-headless/` — Optional standalone MCP server for SVG/icon work.
- `.claude/skills/` — Workflow guides (`gizmo-*`) for building, UI, styling, timelines, debugging, optimization, and headless testing.

## Modes & CLI flags

Code Mode is on by default, and you can switch anytime with `GIZMO_MODE`:

| `GIZMO_MODE` | What you get |
|---|---|
| `code` *(default)* | One `execute` tool running JS/TS in QuickJS with `gizmo.*`, `gizmo.status()`, and `gizmo.help()`. Lowest token usage and fastest multi-step workflows. |
| `hybrid` | `execute` alongside direct core tools. |
| `classic` | Every individual tool exposed directly to the MCP client. |

Handy CLI flags:
- `node server/dist/index.js --bridge` — run only the persistent bridge daemon.
- `node server/dist/index.js --stop-bridge` — stop a running bridge daemon cleanly.

In `classic` mode, you can also set `GIZMO_QUERY_MODE` per client (`query` default, `baseline`, `helpers`, or `defer`).

## What tools are inside

Every tool is callable as `await gizmo.<name>(args)` in Code Mode (or directly in Classic Mode):

| Tool | What it does |
|---|---|
| `status` / `gizmo_status` | Connected Studio places, bridge owner PID, and token path. |
| `query` | Single-call structured Edit-mode query across roots (`class`, `fields`, `exclude`, `scope`, `count`). |
| `run_luau` | Runs Luau in Edit mode or a live playtest server/client, returning structured JSON values and capped prints (`gizmo.Make`, `gizmo.Scene.Lint`, `gizmo.lib`, `gizmo.state`). |
| `define` / `libs` | Persist reusable Luau module(s) per place as `gizmo.lib.<Name>` across turns (`{ name, source }` or batch `{ libs }`). |
| `capture_view` | Captures 1–6 preset or custom 3D camera angles (exterior or interior) into a single high-res labeled JPEG contact sheet (Windows and macOS). |
| `get_tree` | Indented instance tree under one or more roots, collapsing repeated siblings. |
| `search_scripts` | Luau pattern search across scripts, plus optional `drift: true` Studio-vs-disk diff. |
| `count_lines` | Script line counts (largest first) with a hot-loop indicator. |
| `get_logs` | Buffered Studio Output since plugin load. |
| `export_rbxm` | Saves instances to `~/.gizmo/files/<name>.rbxm` for use outside Studio, like headless runs. |
| `print` | Prints to Studio Output. |
| **UI** · `gizmo-ui`, `gizmo-styling`, `gizmo-visual-loop`, `gizmo-polish`, `gizmo-icons` | |
| `mount_story` | Mounts a UI Labs `*.story` into `StarterGui.GizmoStory`, with optional audit and screenshot. |
| `screenshot_ui` | Renders a `ScreenGui` or `GuiObject` to PNG (`rur-native` when installed, built-in rasterizer fallback). |
| `audit_ui` | Checks a mounted UI tree against spacing, stroke, corner, typography, and alignment rules. |
| `inspect_style` | Explains which `StyleSheet` rules matched (or missed) an instance. |
| `upload_image` | Uploads a PNG to Roblox via Open Cloud and returns its `rbxassetid://`. |
| **Playtesting & Debugging** · `gizmo-timeline`, `gizmo-debugging` | |
| `playtest` | Start, stop, inspect, or run a one-shot `action: "run"` playtest with server/client Luau and logs in one call. |
| `run_timeline` | Batched multi-peer test across Studio, server, and clients on a shared clock with `ctx:Await(...)` and assertions. |
| **Performance** · `gizmo-optimization` | |
| `profile_scripts` | MicroProfiler captures: real-load baselines and/or hammering specific functions. |
| `lint_hotpaths` | Static check for frame-time hazards (tree walks, Heartbeat allocations, polling loops). |
| `try_scripts` | Playtest with swapped script source before writing anything to disk. |
| `apply_fix` | Writes a fix to the Rojo source file, re-runs your playtest check, and reverts if it fails. |
| `optimization_ledger` | Per-place log of what has been profiled, tried, and shipped. |

Running multiple Studio windows at once? In Code Mode use `gizmo.place("place_name")` (in Classic Mode tools are prefixed like `testing_zone__run_luau`).

## Configuration

Gizmo keeps its token, cache, images, and ledgers in `~/.gizmo/` (`%USERPROFILE%\.gizmo\` on Windows). Pass env vars when adding the MCP server, e.g.:

```bash
claude mcp add gizmo -e GIZMO_PROJECT="D:/MyGame/default.project.json" -- node "<path-to-repo>/server/dist/index.js"
```

| Env var | Default | What it does |
|---|---|---|
| `GIZMO_MODE` | `code` | `code`, `hybrid`, or `classic`. |
| `GIZMO_PORT` | `8791` | Bridge port (match in the Studio panel). |
| `GIZMO_NO_DAEMON` | off | `1` disables auto-spawning the detached `--bridge` daemon. |
| `GIZMO_TIMEOUT_MS` | `30000` | Per-tool timeout (ms). |
| `GIZMO_CODE_TIMEOUT_MS` | `120000` | Timeout for a Code Mode `execute` run (ms). |
| `GIZMO_MAX_MESSAGE_MB` | `8` | Max single WebSocket message size. |
| `GIZMO_DISABLED_TOOLS` | — | Comma-separated tool names to hide. |
| `GIZMO_QUERY_MODE` | `query` | Classic-mode query setting (`query`, `baseline`, `helpers`, `defer`). |
| `GIZMO_LIST_OFFLINE` | off | `1` keeps listing tools for closed places. |
| `GIZMO_HOME` | `~/.gizmo` | State directory for token, cache, images, and ledgers. |
| `GIZMO_PROJECT` | nearest `default.project.json` | Rojo project path for drift checks and `apply_fix`. |
| `GIZMO_PLUGINS_DIR` | Studio plugins folder | Where plugin updates write `Gizmo.rbxmx`. |
| `GIZMO_GIT` | `git` / standard Windows paths | Explicit `git.exe` path if your MCP host has a bare `PATH`. |
| `RUR_NATIVE_BIN` | `rur-native` in `~/.gizmo/bin` or `~/.rokit/bin` | Optional native UI rasterizer. |
| `ROBLOX_API_KEY` | `~/.gizmo/roblox-api-key` | Open Cloud key (assets read/write) for `upload_image`. |
| `ROBLOX_GROUP_ID` | — | Upload image assets under a group instead of your user. |

## Icons & headless testing

- **Icons:** `.mcp.json` registers `openpencil-headless/` (`~/.gizmo/design` by default, or `OPENPENCIL_MCP_ROOT`). Batch-rasterize SVGs at 4096px with `node server/scripts/icons.mjs spec.json`, then upload with `upload_image`.
- **Headless testing:** [r-engine](https://github.com/Anime-Vanguards/r-engine) (by the Anime Vanguards team) runs playtests and specs without opening Studio. It's a separate, optional install (GPL-2.0). Put it on your `PATH` and see `.claude/skills/gizmo-headless/SKILL.md`.

## Troubleshooting

Run `gizmo.status()` first — it shows who owns the bridge port, which places are connected, and where the token file lives.

- **No sessions connected:** Check the Studio panel. `refused` means a mismatched token or old plugin build; `connecting` forever means nothing is listening on that port; `not connected` means Connect hasn't been clicked.
- **Stale bridge:** Run `node server/dist/index.js --stop-bridge` and let the next MCP call spawn a fresh one.
- **Updates say `not a git clone` or `git not on PATH`:** Install from a git clone rather than `npx`, and set `GIZMO_GIT` if your MCP client strips `PATH`.

## Writing a custom tool

The Gizmo server has no hardcoded list of plugin tools — the Studio plugin loads every `ModuleScript` under `src/plugin/Tools/` automatically and registers them on connect. You don't need to touch any TypeScript. Once loaded, your tool immediately works in both Code Mode (`await gizmo.<name>(args)` + `gizmo.help("<name>")`) and Classic Mode.

### 1. Add a `ModuleScript` in `src/plugin/Tools/`

Each tool module exports a `Definition` table and a `Run(arguments)` function. For example, `src/plugin/Tools/ListTagged.luau`:

```luau
--!strict

local CollectionService = game:GetService("CollectionService")

local Tool = {}

Tool.Definition = {
	name = "list_tagged",
	description = "Lists full paths of all instances carrying a CollectionService tag.",
	inputSchema = {
		type = "object",
		properties = {
			tag = { type = "string", description = "The CollectionService tag to search for." },
		},
		required = { "tag" },
	},
	outputSchema = {
		type = "object",
		properties = {
			count = { type = "integer" },
			paths = { type = "array", items = { type = "string" } },
		},
	},
	tags = { title = "List Tagged", readOnly = true, idempotent = true },
}

function Tool.Run(arguments: { tag: string? })
	local tag = arguments.tag
	if type(tag) ~= "string" or tag == "" then
		return {
			content = { { type = "text", text = "tag must be a non-empty string" } },
			isError = true,
		}
	end

	local paths: { string } = {}
	for _, instance in CollectionService:GetTagged(tag) do
		table.insert(paths, instance:GetFullName())
	end
	table.sort(paths)

	local summary = if #paths > 0 then table.concat(paths, "\n") else `(no instances tagged "{tag}")`
	return {
		content = { { type = "text", text = `{#paths} instance(s) with tag "{tag}":\n{summary}` } },
		structuredContent = { count = #paths, paths = paths },
	}
end

return Tool
```

### 2. Schema, tags & return rules

- **`name`**: 1–64 chars matching `[A-Za-z0-9_-]`, unique across tools.
- **`inputSchema`**: Must have `type = "object"` at the root (or `{}` if the tool takes no arguments). `required` must be a list (`{ "tag" }`), not a string. Give every nested object its own `type` and `properties` — Luau encodes a bare `{}` as `[]`.
- **Argument validation**: The server forwards arguments untouched, so validate inputs in `Run` and return `{ content = { { type = "text", text = "..." } }, isError = true }` for recoverable errors.
- **Return shape**: Return `{ content = { { type = "text", text = "..." } } }` (plus optional `structuredContent` if you declared `outputSchema`). While prototyping, returning a plain string works too — it's wrapped in a text block automatically. Keep all returned values JSON-encodable (no raw `Instance` references).
- **`tags`** *(optional)*: `title`, `readOnly`, `destructive`, `idempotent`, `external`. Misspelled tags are rejected loudly. Setting `idempotent = true` also enables automatic server-side `retryKey` deduplication.
- **`timeoutMs`** *(optional)*: Overrides the default 30s timeout for long-running tools.
- **Built-in helpers**: Tools can require `script.Parent.Parent.Path` (`Path.Resolve("Workspace.Map")`) to resolve dotted instance paths, or `script.Parent.Parent.Bridge` (`Bridge.Invoke(name, args)`) to call other tools across edit/server/client contexts.

See [Print.luau](src/plugin/Tools/Print.luau) for a minimal annotated template and [docs/protocol.md](docs/protocol.md) for advanced features (`tool/progress`, `place/revision`, `postProcess`, and multi-context routing).

### 3. Build, reload & test

Rebuild `Gizmo.rbxmx`:

```bash
npm --prefix server run build:plugin
```

Then copy `Gizmo.rbxmx` into your Studio plugins folder (or click **Update** in the Gizmo panel in Studio). For faster iteration while developing, run `rojo serve`, right-click **ServerStorage → Gizmo** in Studio, and pick *Save as Local Plugin*.

Verify your tool registers and runs without launching an agent:

```bash
npm --prefix server run probe
# gizmo> list
# gizmo> call list_tagged {"tag": "Spawn"}
```

Once connected, agents can call it directly (`await gizmo.list_tagged({ tag: "Spawn" })` in Code Mode).

## Developing

```bash
cd server
npm run build        # or: npm run watch
npm run probe        # interactive CLI stand-in for an MCP client
npm run inspect      # official MCP Inspector
npm run fake-plugin  # Node stand-in plugin for testing bridge traffic
```

See [AGENTS.md](AGENTS.md) for agent usage habits.

## License & credits

[MIT](LICENSE). Bundled third-party code keeps its own license: [LibMP](https://github.com/Roblox/libmp) and its examples (MIT, with the Apache 2.0, BSD and MPL 2.0 parts listed at the top of `LibMP.luau`).

Headless Roblox testing support (`gizmo-headless`) integrates with [r-engine](https://github.com/Anime-Vanguards/r-engine), built and maintained by the **Anime Vanguards** team (GPL-2.0, installed separately by the user).
