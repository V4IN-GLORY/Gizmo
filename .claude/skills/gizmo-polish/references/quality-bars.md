# Quality bars

What "good" means per kind. The orchestrator checks these every pass, and critics get the matching section pasted under their prompt as "things to check". Each line is something you can see in a render or filmstrip.

## UI and HUD

- **First glance:** the critic's cold read names the thing the player should look at first. If it names something else, hierarchy is wrong, and that comes before any detail.
- **Values:** at least 3 value steps (background, panel, content). In the grayscale copy the most important element is the brightest or darkest thing on screen.
- **Size sweep:** the smallest and largest real sizes look like the same picture scaled. Lines stay crisp, text doesn't wrap or clip, nothing overlaps.
- **Text:** at least ~11px tall at the smallest real size on phone. Heavy or display weight only on titles and numbers. Numbers use a font with steady digit widths, or they jitter as they count.
- **Depth:** each element type has its own depth cue from the spec (lip, gradient, shadow, plate). Not one soft gradient over everything.
- **Generic tells:** none from the table in gizmo-visual-loop `references/ui-library.md` (pale outline on rounded boxes, one corner radius everywhere, accent colour sprayed around, everything centred, bare background).
- **Texture:** surfaces have something at close range (grain, noise, scanlines, a painted plate) that disappears quietly at small sizes instead of turning to mush.
- **States:** every state is rendered at least once: normal, hover/selected, pressed, disabled, urgent, empty, longest text, smallest and largest numbers.
- **Motion:** things move when something changes, not all the time. Idle motion, if any, is under 2% scale and slower than 2s per cycle.
- **VR:** world-space panels are tested at arm's length and at the angle the hand or head actually holds them. Text needs to be about 2x the flatscreen size in pixels-per-stud terms.

## VFX

- **Timing:** anticipation (short) → peak (sharp) → tail (long and fading). Most bad VFX are a flat burst with no tail.
- **Readability:** the shape reads at gameplay distance in one frame at the peak. Its values contrast with the scene: bright on dark, dark on bright.
- **Low graphics:** still visible on graphics level 1–3. Roblox drops particle rate at low settings, so the effect can't rely on density alone.
- **Layers:** core (bright, small, short), body (the main shape), secondary (sparks, debris, smoke tail). Not one emitter doing everything.
- **Cleanup:** nothing lingers after the tail, and emitters are pooled or destroyed by their owner.
- **Budget:** particle counts and light counts inside the spec. Lights with shadows are rare.
