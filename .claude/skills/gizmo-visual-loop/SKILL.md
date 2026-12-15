---
name: gizmo-visual-loop
description: Reference-driven review for Roblox UI and icons with Gizmo. Collect references, agree measurable criteria, render each pass and compare it with the chosen reference. Use with gizmo-ui, gizmo-icons and gizmo-polish when iterating on how an interface or icon looks.
---

# Visual quality loop

Make changes with gizmo-ui or gizmo-icons, and judge each pass against the picked images and the spec's numbers. The user picks references and direction and sees every check-in.

## Pick the size first

Say the tier out loud, then run all of it. When unsure, take the bigger one.

| tier | what counts | what runs |
|---|---|---|
| tweak | recolor, nudge, resize one thing already approved | one framed render next to the main ref, shown to the user |
| medium | a new icon or single panel | short interview, refs, spec, passes with critique and score log |
| big | a full screen or an icon set | everything below |

## Grill first

Load grill-me and interview the user in AskUserQuestion rounds, recommended answer first, before searching or building. Never build on a guessed gap. Cover:
- What the player does with it, and what they notice first.
- Phone or desktop first, screen placement, how long it's visible.
- Their own references (pictures, games, links, sketches). Theirs outrank anything found.
- "Like X" (same family) or "match X" (as close to 1:1 as possible).
- Must-haves and must-nots.
- Budget: texture limits, mobile performance, transition time.
- Which picture they'll judge sign-off against.

Style answers go into `docs/GDD.md` when the repo has one. Don't re-ask what it already answers.

## Dig up reference

More reference is the cheapest quality there is.
1. **Search wide in one turn**: the thing itself, real photos, other games' versions, concept art, the user's style words, varied wording. Aim for 15+ candidates (big) or 8+ (medium). Stop early only when searches repeat.
2. **Sources:** for UI, the local library first, then `scripts/ui-refs.py` (interfaceingame, 1080p YouTube stills, App Store, Steam) and roblox-game-designer's `refs.py`. Game UI Database blocks AI fetching, so ask the user to save shots into `refs/`. Full table: `references/ui-library.md`. For icons: interface screenshots, icon collections, photos of the objects.
3. **Save to disk** in `refs/` in the scratchpad, with `sources.md` listing each URL and its purpose. An image that can't be downloaded isn't reference.
4. **The user picks.** Show a numbered mood board artifact grouped by direction. The user picks the keepers and one **main ref**. Never pick for them.

A GDD Style section is reference too, and the new piece must match it.

## Spec

Before any build code, turn the picked refs into numbers in `refs/spec.md`:
- proportions as ratios
- palette as sampled hex values with rough area share
- counts of repeated details (icons, dividers, rows)
- UI: padding, radius and text size as a share of screen height, items per row
- UI **depth model** per element type (panel, button, tab, tile, tag): how it gets depth (plate, lip, gradient, drop shadow, none), its outline colour relative to fill and thickness, text weight levels, the 2–3 radius sizes, and the one CTA colour. These become the `audit_ui` limits
- the checkable interview answers (size, budget, required states)

Get the user's yes on the spec before building. "Looks similar" is a feeling, the spec is a checklist.

## Blockout gate

Big tier only. Make 2–3 grey layout-only versions and show them side by side with the main ref. The user picks one or mixes parts. Polishing the wrong idea is the most expensive mistake.

## The loop

Passes run under `/goal`, which only the user can start. Once refs, spec and blockout are done, stop and hand them a ready-to-paste line naming the refs folder, spec, score log and stop rules:

```
/goal last line of refs/passes/scores.jsonl has every score 8+ against refs/ and refs/spec.md; or 2 passes in a row with no visible change; or 2 passes done since last check-in, then show me render vs main ref
```

Each turn is one pass. Don't use the `loop` skill.

1. **Build** with the matching Gizmo skill.
2. **Render in the ref's framing**: `screenshot_ui` at phone and desktop sizes for UI, the gizmo-icons workflow for icons. Save under `refs/passes/` with the pass number, plus a **grayscale** copy (if key parts don't stand out without colour, the values are wrong) and a **phone-size low-graphics** copy (what most players see).
3. **UI: audit.** `mount_story audit=true` with the spec's limits gives render and audit in one call. Every FAIL goes to the top of step 7's list. Don't spend a critique on a pass that fails the audit.
4. **Fresh-eyes critique.** Spawn a subagent with `references/critique-prompt.md` word for word, plus only the renders and picked refs: no intent, code or earlier scores. Same prompt every pass. Medium and big work use gizmo-polish's critic panel instead (two model families, plus motion and restraint critics once anything animates).
5. **Log the score** in `refs/passes/scores.jsonl`. The revert, plateau and check-in rules read this file, not your memory.
6. **Never keep a worse pass.** If the total is below the best logged pass, revert the source to it, log the revert, and try a different fix.
7. **Fix one kind at a time.** Merge audit fails, critique and your own spec check into one ranked list. The order is always silhouette, proportions, colour and material, craft, detail. Fix only the top item's kind so the next score says whether it helped.

Keep going until it reads as the reference: as close to 1:1 for "match", same family for "like".

### Score log

```json
{"pass":3,"render":"pass-03.png","coldRead":"a shop panel, look at the selected item","silhouette":7,"proportions":6,"palette":8,"detail":5,"feel":6,"craft":7,"total":39,"fixed":"proportions","kept":true,"note":"item grid is 15% narrower than the spec"}
```
- `total` sums the six scores. Logs from before `craft` summed five, so don't compare across that.
- `fixed` is the one kind changed. `kept` is false when reverted, and the next pass builds on the best kept one.
- Plateau: the last two kept totals are within 1 and the renders look the same.
- Check-in due: 2 passes logged since the last `"checkin":true` line.

## Check-ins

Every 2 passes, and whenever the cold read gets the purpose wrong, show the latest render next to the main ref (plus grayscale and phone copies for big work), the score trend, and the top 3 remaining differences with the next fix. Then ask with AskUserQuestion: keep going, change plan, or done. Log the answer as `"checkin":true` with a `note`.

## When to stop

- **Plateau:** two passes with no visible difference means the approach is stuck. Switch technique or check in. Don't keep nudging numbers.
- **Done:** every score on the last kept line is 8+ and another pass wouldn't visibly change anything. Hand back the final render next to the main ref, the score trend and any spec items you couldn't hit, then wait for sign-off.

## UI specifically

- Collect the same screen (shop, inventory, HUD) from at least 5 games, plus 2–3 general styles that could fit.
- At least half the refs come from shipped non-Roblox games. Most Roblox simulator UI *is* the generic look.
- Check each ref's year. A live game's UI from two years ago is usually gone, so get current captures (`yt <url> --at`).
- Open `references/ui-library.md` first. Its library starts the board, and its tells table is what the craft score checks.
- The user picks the style direction before the main ref.
- Check every pass at phone and desktop sizes, plus the smallest and largest sizes the mount code's clamps allow.
- Judge anything animated from filmstrips, not stills (gizmo-polish).

## Match the look, don't copy

"1:1" means matching quality, proportions and feel. Real objects and the user's own designs can be matched exactly. Other games' assets, icons and layouts are matched in style but stay original, never traced or rebuilt piece for piece.

## Keep what worked

When a loop finds a useful layout rule, a question that would have saved a pass, or a better critique prompt, add it to the matching Gizmo skill.
