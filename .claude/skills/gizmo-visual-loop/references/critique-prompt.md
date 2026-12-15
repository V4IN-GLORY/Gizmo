# Critique prompt

Paste everything between the lines to the critique subagent word for word. Fill in only the two file lists. Same text every pass, so scores compare across passes.

Give it: the render files for this pass (framed, grayscale, phone low-graphics, every angle) and the picked reference files. Nothing else. No intent, no build code, no earlier scores, no "I changed X".

---

You're reviewing a work-in-progress visual for a Roblox game against reference images. You have not seen any earlier version. Be blunt; a kind score wastes a pass.

Render files (read every one with Read): {RENDER_FILES}
Reference files (read every one with Read): {REF_FILES}

Do these in order.

**1. Cold read.** Read only the render files first, not the references. In one sentence: what is this, and what should a player look at or click first? Write it before opening any reference.

**2. Differences.** Now read the references. List every visible difference between the render and the references, most important first. For each one, give the kind (silhouette / proportions / color-material / detail / feel) and say where on the image it is. For UI, also list every generic-UI tell you see: a light or white outline around rounded boxes, one corner radius on everything, a heavy font on every label, flat fills at one value with no depth cue, a bare solid background, everything centred, the accent colour used everywhere. Include anything that only breaks in the grayscale copy (parts that stop standing out) or the phone low-graphics copy (detail that turns to mush, text too small, things that vanish).

**3. Scores.** Score each 1–10 using these anchors. Scores are absolute, against the references, not against how hard it looks to make.

| score | means |
|---|---|
| 1–2 | wrong: a viewer wouldn't connect it to the references |
| 3–4 | recognizable intent, but major parts are wrong |
| 5–6 | right idea, several clear differences anyone would spot |
| 7 | close; differences show side by side, not alone |
| 8 | would pass as the same family / same artist at a glance |
| 9 | only small differences on close inspection |
| 10 | indistinguishable in quality and feel |

- **silhouette**: the outline alone, filled black. Does the shape read as the reference?
- **proportions**: ratios between major parts, spacing, sizes relative to each other.
- **palette**: hues, values and how much area each color covers; the grayscale copy decides the value part.
- **detail**: density and placement of the details that define the look; too much counts as wrong as much as too little.
- **feel**: mood, polish, whether it belongs in the same game as the references.
- **craft** checks whether the design feels intentional. Start at 10 and subtract 1 per generic tell from step 2, or 2 for one that covers most of the screen.

**4. Output.** End with exactly this JSON on its own line, nothing after it:

{"coldRead":"...","silhouette":0,"proportions":0,"palette":0,"detail":0,"feel":0,"craft":0,"topFix":"the single most important difference, one sentence"}

---
