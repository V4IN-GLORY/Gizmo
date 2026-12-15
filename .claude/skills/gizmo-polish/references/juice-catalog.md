# Juice catalog

Starting numbers for feedback effects. They're defaults to tune by eye in a filmstrip and by the user in a playtest, not laws. When a number gets tuned in a real game and feels right, update it here.

Tiers from SKILL.md: **S** small (hover, tick, pickup), **M** medium (hit, open, state change), **L** big (death, round end, scare).

## UI

| event | tier | effect | numbers |
|---|---|---|---|
| hover | S | `UIScale` up | 1 → 1.04, 0.12s Quad Out |
| press | S | `UIScale` down then spring back | 1 → 0.94 in 0.06s Quad Out, back over 0.18s Back Out |
| value changes | S | punch the number | `UIScale` 1.15 → 1 over 0.2s Back Out |
| reward count | M | count up, then punch | 0.3–0.6s count, Quad Out |
| panel open | M | scale + fade in | 0.9 → 1 and transparency 1 → 0, 0.18–0.25s Quart Out |
| panel close | S | faster than open | 0.12s Quad In |
| toast | S | slide + fade | 20px, 0.2s in, hold, 0.15s out |
| urgent | M | the same effect, stronger and closer together | e.g. kick 2px → 4px, every 1s → every 0.5s |
| text glitch | S/M | coloured copies behind the text kick out and ease back | 2px over 0.18s (S), 4–7px over 0.35s (M); copies at 0.55 transparency |
| damage | M | edge vignette pulse | transparency 1 → 0.4 in 0.05s, back over 0.4s |

- `UIScale` is uniform. For squash and stretch on UI, tween `Size` on an inner frame.
- Tween `UIScale`, not `Size` on the root, so children keep their proportions.
- Each `TweenService:Create` makes an object. For things that fire constantly, use one spring stepped by the owner's loop.

## Camera (flatscreen only)

| event | tier | effect | numbers |
|---|---|---|---|
| hit taken | M | shake | trauma += 0.3; offset = trauma² × max |
| big impact | L | shake + FOV punch | trauma += 0.6; FOV +6° in 0.08s, back over 0.3s |
| sprint | S | FOV widen | +5–8°, 0.3s ease, held |
| threat close | M | FOV narrow + slow shake | −4° scaled by distance, trauma floor 0.1–0.2 |
| landing | S/M | dip | −0.3 to −0.6 studs, 0.12s down, 0.25s back |

Shake, the trauma model:

- Trauma is 0–1. Events add to it, and it decays at ~1.5/s.
- Shake is trauma² so small hits stay small.
- Max offset is ~0.3 studs and ~2° roll.
- Use `math.noise(time × 12, seed)` per axis, not `math.random` per frame (random jitter looks broken, noise looks like a camera).
- Apply it on top of the camera's real CFrame each frame, after the camera script runs. Never write the shake into the base CFrame.

## VR replacements

The camera belongs to the player's head. Never shake it, punch the FOV or rotate it.

| flatscreen effect | VR version |
|---|---|
| camera shake | `HapticService:SetMotor` on the hand(s) involved, 0.3–1 strength, 0.05–0.2s; world-space dust or debris |
| FOV narrow | vignette tightening (comfort-safe, and scary) |
| hit flash | a short red vignette in the headset, plus a sound right at the head |
| landing dip | haptic thump on both hands plus a sound |

## Hits and impacts

| layer | numbers |
|---|---|
| hit-stop | freeze attacker and victim animations 40–90ms (`AnimationTrack:AdjustSpeed(0)`, then restore). Heavier hit = longer |
| flash | `Highlight` FillColor white, FillTransparency 0.5 → 1 over 0.12s |
| knockback | `AssemblyLinearVelocity` impulse, not a tween |
| particles | `Emit(8–20)` sparks, lifetime 0.2–0.5s, size shrinking to 0, `LightEmission` 0.5–1; plus one ring or shockwave |
| sound | transient (sharp) + body (thud) + tail (debris or ring). Pitch ±5–8%. Volume by tier |
| decal | blood or scorch that fades over 10–30s, capped per area |

## Horror-specific

| effect | how |
|---|---|
| silence before a scare | duck ambience 80–100% for 0.5–1.5s before the hit lands |
| light failure | flicker on an irregular pattern (random 0.05–0.3s gaps), not a steady blink |
| late reaction | 0.2–0.4s delay between the cause and the scare. It feels wrong in the right way |
| breathing | the player's own breathing gets louder and faster as stamina or HP drops. No UI needed |
| peripheral motion | things move at the edge of the view, never in the centre |
| fog reveal | eyes or a light visible before the body. Silhouette second, detail last |

## Performance rules

- One `RenderStepped`/`Heartbeat` per system steps every spring, shake and fade it owns.
- Pool particle emitters and sounds. `Emit` on a pooled emitter, `:Play` on a pooled sound.
- Write a property only when its value changed.
- `debug.profilebegin` around the effects step when there are many active at once.
