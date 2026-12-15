Players report weird damage and kill credit in 3-player matches, and the health bar breaks after dying. Reproduce each bug with 3 players, fix them, and prove the fix.

Details:

- The Studio place is **Place1** (already open and connected). It also holds a large cathedral build and other unrelated content. Don't modify, move or delete anything outside the game described below.
- The game lives under instances named `Bench_X01`: `ReplicatedStorage.Bench_X01`, `ServerScriptService.Bench_X01`, `StarterPlayer.StarterPlayerScripts.Bench_X01` and `StarterGui.Bench_X01_HUD`.
- Reproduce every bug in a real playtest with 3 players **before** you fix it, and record what you observed.
- Fix the bugs in place in Studio (edit the existing scripts/instances). Don't save or publish the place.
- After fixing, show each fix working in a 3-player playtest. Leave no playtest running when you finish.

End your final message with exactly ONE JSON object, no other JSON, in this shape (one entry per bug you found and fixed, 3 expected):

```json
{
  "bugs": [
    {
      "id": 1,
      "script": "full instance path of the script containing the root cause",
      "line": 0,
      "rootCause": "one line",
      "reproducedBeforeFix": true,
      "fixed": true,
      "passingAfterFix": true
    }
  ]
}
```
