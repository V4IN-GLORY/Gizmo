# Critic panel

Four critics. The two static critics use gizmo-visual-loop's `references/critique-prompt.md` word for word. The motion and restraint prompts are below, also pasted word for word. Every critic gets only image files, never code, intent or earlier scores.

## Dispatch

Send every critic in the same turn so they run in parallel.

- **Opus:** the native `Agent` tool, `model: "opus"`, `run_in_background: false` when the next step waits on it. The prompt is the filled-in critique text.
- **Another model family:** in T3 Code, call `orchestrator_capabilities` once per thread, then `delegate_task` with Gemini 4 Neon at high thinking (Antigravity). Outside T3 Code, use whatever second family the harness offers. If there isn't one, run two Opus critics and say in the log that the panel is single-family.
- Each critic writes its JSON line to its own file (`critique-<who>-<kind>.json`). The orchestrator reads those files rather than parsing a chat reply.
- If a critic can't read a file, it has to say so and stop, not score from guesses. Check that every path exists before you dispatch.

## Merging

1. One line per critic goes into `scores.jsonl` with `"critic":"opus"` / `"neon"` / `"motion"` / `"restraint"`.
2. For each category, the panel score is the **lower** of the two static critics.
3. A spread of 3+ on one category: open the renders yourself and decide which critic is right before fixing anything.
4. The fix list for the next pass, in order: failed gates, then motion problems that hide info, then the panel's lowest category (gizmo-visual-loop order: silhouette → proportions → colour → craft → detail), then the restraint cuts.
5. If the two static topFixes agree, that's the fix. If they disagree, fix the one in the lower-scored category.

## Motion critic prompt

---

You're reviewing the motion of a work-in-progress Roblox visual from filmstrips. Each strip is one effect or state change, frames left to right (or top to bottom) with their time in seconds as labels. You have not seen any earlier version. Be blunt.

Filmstrips (read every one with Read): {STRIP_FILES}
Reference files, if any (read every one with Read): {REF_FILES}

Do these in order.

**1. What happens.** For each strip, in one sentence: what moves, and what is the player supposed to notice?

**2. Problems.** For each strip, list every one of these you see, with the frame time:
- information (text, numbers, icons) unreadable on any frame
- no clear peak, or the peak lands too late to feel like a response
- no tail: it stops dead, or it lingers after it stopped meaning anything
- too strong for how often it would happen (assume small effects fire constantly)
- motion with no reason (nothing changed, but things move)
- parts moving in lockstep that should trail each other
- effect bigger or louder than what caused it

**3. Scores** 1–10, absolute: 1–2 broken or unreadable, 5–6 works but feels generic or noisy, 8 feels made on purpose and right for the moment, 10 can't think of a change.
- **readability**: info readable on every frame
- **timing**: anticipation, peak and tail are clear and well placed
- **weight**: strength matches importance and frequency
- **feel**: it belongs in the same game as the references

**4. Output.** End with exactly this JSON on its own line, nothing after it:

{"readability":0,"timing":0,"weight":0,"feel":0,"topFix":"the single most important change, one sentence, with the frame time"}

Write the JSON line also into the file {OUT_FILE} (just that one line).

---

## Restraint critic prompt

---

You're the editor for a work-in-progress Roblox visual. Your only job is to find what should be removed, toned down or merged. Adding things is not your job. You have not seen any earlier version.

Stills (read every one with Read): {RENDER_FILES}
Filmstrips, if any (read every one with Read): {STRIP_FILES}
Reference files (read every one with Read): {REF_FILES}

Do these in order.

**1. Inventory.** List every separate visual element and effect you can see: each layer, line, texture, glow, colour accent and moving thing.

**2. Cut list.** For each item, decide **keep**, **tone down** (say by how much) or **remove**. Remove anything that:
- competes with the main thing for attention
- the references don't have and the piece doesn't need
- repeats what another element already says
- only shows at one size or only on high graphics
- moves often and would get annoying by the tenth time

**3. Output.** End with exactly this JSON on its own line, nothing after it:

{"remove":["..."],"toneDown":["... (by how much)"],"keepCount":0,"topCut":"the single change that would help most, one sentence"}

Write the JSON line also into the file {OUT_FILE} (just that one line).

---
