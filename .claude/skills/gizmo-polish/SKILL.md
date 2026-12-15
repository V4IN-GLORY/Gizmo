---
name: gizmo-polish
description: Quality gates, juice (player feedback effects) and the critic panel for Roblox UI, HUDs, VFX and game feel. Use with gizmo-visual-loop for UI review, or alone when tuning player feedback.
---

# Polish: quality bar, juice and the critic panel

Build with gizmo-ui or gizmo-icons and review with gizmo-visual-loop. This skill supplies each pass's gates, feedback tuning and the critic panel.

## Running passes on your own

The user picks refs and direction, sees check-ins and signs off. Between check-ins you can run alone if every pass clears these gates. Only a pass that clears all of them is logged as kept. A failed gate tops the next fix list, above any critique.

| gate | how | fails when |
|---|---|---|
| code | repo verify script | anything red |
| layout | `mount_story audit=true` with the spec's limits (UI) | any FAIL |
| size sweep | smallest and largest size the mount code allows, plus a typical one | anything shifts, overlaps, blurs or changes proportion |
| value | grayscale copy | the main thing stops standing out |
| low end | phone-size, low-graphics copy | text under ~11px real, mushy detail, effects vanish |
| motion | filmstrip of every animated state | an effect hides info or reads as noise |
| every state | normal, urgent, empty, longest text, error, selected | a state nobody rendered |
| critic panel | below | lowest panel score under the target bar |

- **Big effects get shown before they're kept.** Motion covering much of the screen or firing often goes to the user as a clip or filmstrip, even if critics like it.
- **Don't invent style.** A colour, font or effect type the GDD or spec doesn't cover goes in Open questions for the next check-in.

## The quality bar

Full per-kind checklists (also given to critics): `references/quality-bars.md`.

| kind | must be true |
|---|---|
| UI / HUD | cold read names the right first thing; 3+ value steps; reads in grayscale; same look at min and max size; no generic tells (gizmo-visual-loop `references/ui-library.md`); motion only on change |
| VFX | readable at gameplay distance and low graphics; anticipation, peak, tail; contrasts with the scene; cleans itself up; within the particle budget |

## Juice

Every player action and state change answers back on more than one sense. Numbers: `references/juice-catalog.md`. The rules matter more:

1. **Strength matches importance.** Small (hover, tick, pickup) gets one channel. Medium (hit, open, state change) gets a few. Big (death, round end, scare) gets the full stack.
2. **Frequent means quiet.** Anything firing every second or more gets the smallest version.
3. **One main channel per event, one or two support.** Scale pop plus sound is a full button press.
4. **Never hide the info.** Text stays readable on every frame. Effects go on copies or layers behind.
5. **Every visual event has a sound**, pitch varied ±5–8%.
6. **VR never moves the camera.** Use haptics, vignette, world-space effects and audio.
7. **Horror runs on subtraction**: silence before the scare, a dying light, a delay slightly too long.
8. **Cheap.** One loop steps every tween and spring. Particles `Emit(n)` from pooled emitters. No `Instance.new` per frequent event.

## Critic panel

Prompts and dispatch recipes, word for word: `references/critic-panel.md`.

| critic | model | sees | gives |
|---|---|---|---|
| static A | Opus (native Agent tool) | stills, grayscale, phone copy, picked refs | gizmo-visual-loop's critique prompt, scores + topFix |
| static B | another family (Gemini 4 Neon, high thinking, via `delegate_task`) | the same files | the same prompt |
| motion | either | filmstrips of every animated state | per-frame readability, timing, noise, scores + topFix |
| restraint | either | stills + filmstrips | what to remove or tone down, ranked |

- **Different families on purpose**, since one model's critics share blind spots. Where they overlap is the signal. Where they differ, look yourself.
- **Merge by the lower score** per category. A spread of 3+ means look yourself before fixing.
- **Blind every time**: no intent, code or earlier scores, same prompt. One `scores.jsonl` line per critic with a `"critic"` field.
- **Restraint runs from the first pass with effects.** It's the only critic that rewards removal, and users agree with it most.
- **Critics only read image files.** Studio and Gizmo stay with the orchestrator. Some subagents (Gemini via Antigravity) have no Studio tools at all.

## Capturing

- **Stills:** frame `screenshot_ui` like the main ref, then `python -I scripts/pass-sheet.py compare <out> <renders...> --ref <main ref>` for grayscale, phone and side-by-side copies.
- **Size sweep:** mount at each size, screenshot, then `pass-sheet.py strip <out> <files...> --vertical`.
- **Motion:** make the effect deterministic (pass the clock in, or expose `Render(view, t)`), draw 6–10 frames, and `pass-sheet.py strip` them labelled with times. Live, use `run_timeline` with screenshots at fixed delays. `capture_video` fails when the place title doesn't match.
- Save under `refs/passes/` with the pass number.

## Lessons

- **Users cut effects more than they add them.** A chromatic rim scored well as a still, and in motion the user only kept the text glitch. Show motion early.
- **Show choices as pictures.** A font sheet (same text in 5–6 fonts) settled the font in one turn.
- **A public decal id isn't an image id.** `InsertService:LoadAsset` the decal and read `Decal.Texture`. Upload your own copy before launch.
- Sizing and gradient traps (fixed-pixel stage plus one `UIScale`, `UIGradient` multiplying, `UIAspectRatioConstraint` shrinking) are in gizmo-ui "Things that bite".

## Keep this current

When a loop finds what made the difference, write it here before handing back: a number into `juice-catalog.md`, a check into `quality-bars.md`, a wording into `critic-panel.md`, a gotcha into Lessons. Keep each lesson general to the whole kind of situation.
