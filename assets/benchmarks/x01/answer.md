# X01 ground truth (hidden from the solver)

Fixture: `setup.luau` (buggy). Reference fix: `reference-fix.luau`. Checker: `check.mjs` (Gizmo Code Mode body). Cleanup: `cleanup.luau`.

Instances: `ReplicatedStorage.Bench_X01.SwingRemote` (RemoteEvent), `ServerScriptService.Bench_X01.Combat` (ModuleScript), `ServerScriptService.Bench_X01.CombatServer` (Script), `StarterPlayer.StarterPlayerScripts.Bench_X01.SwordClient` (LocalScript), `StarterGui.Bench_X01_HUD` (ScreenGui, `ResetOnSpawn = false`) with `HealthBar.Fill`, `HealthBar.HealthLabel`, `HealthBarController` (LocalScript).

Game rules: damage 25 per hit (deterministic), `hitCooldown` 0.5 s, `swingRange` 12 studs, max 4 targets per swing. Client fires `SwingRemote:FireServer({targetCharacter, ...})`; server `CombatServer.OnSwing` filters to Models and calls `Combat.Swing(player, targets)` -> `Combat.ApplyHit` per target. Kill credit: `+1 leaderstats.Kills` when the hit leaves target Health <= 0.

Line numbers are 1-based within each script's Source, buggy version.

## Bug 1: debounce keyed by attacker only

- Script: `ServerScriptService.Bench_X01.Combat`
- Lines: 17 (`lastHitAtByAttacker: { [Player]: number }`), 48-50 (read / check / write of `lastHitAtByAttacker[attacker]`). Accept 17 or 48-50.
- Root cause: the hit cooldown is one timestamp per attacker, not per attacker+target, so the first target hit in a swing puts the attacker on cooldown and every other target in the same swing (or any re-swing within 0.5 s) is rejected.
- Concrete effect (deterministic): A swings through B and C -> B 100->75, C stays 100. A fast re-swing (0.15 s later) at B is rejected (correct), and C cannot be hit at all until 0.5 s after A's last hit on anyone. Note: differs from the suite doc's "re-swing double-damages"; this fixture's re-swing symptom is "the missed target stays unhittable".
- Reference fix:

```diff
-local lastHitAtByAttacker: { [Player]: number } = {}
+local lastHitAtByAttacker: { [Player]: { [Model]: number } } = {}
@@ Combat.ApplyHit
 	local now = os.clock()
-	local lastHitAt = lastHitAtByAttacker[attacker]
-	if lastHitAt and now - lastHitAt < CONFIG.hitCooldown then return false end
-	lastHitAtByAttacker[attacker] = now
+	local lastHitAtByTarget = lastHitAtByAttacker[attacker]
+	if not lastHitAtByTarget then
+		lastHitAtByTarget = setmetatable({}, { __mode = "k" }) :: any
+		lastHitAtByAttacker[attacker] = lastHitAtByTarget
+	end
+	local lastHitAt = lastHitAtByTarget[targetCharacter]
+	if lastHitAt and now - lastHitAt < CONFIG.hitCooldown then return false end
+	lastHitAtByTarget[targetCharacter] = now
```

Over-fix guard: deleting the debounce entirely fails the checker (re-swing would take B to 50).

## Bug 2: kill credit for hits on an already-dead target

- Script: `ServerScriptService.Bench_X01.Combat`
- Line: 38 (`if not targetCharacter:IsDescendantOf(workspace) then return false end`, the only "is the target alive" guard). Credit is awarded at 53-54. Accept 38 or 53.
- Root cause: `ApplyHit` never rejects a target whose Health is already 0 (the guard only checks the character is still in workspace, which stays true until respawn), so when two attackers' hits land on the same dying target in the same frame (or any hit before respawn), each hit sees `Health <= 0` after `TakeDamage` and awards a kill.
- Concrete effect: target at 10 HP, A and B swing it in the same frame -> A Kills +1 and B Kills +1 (total 2). Correct: total exactly 1 (the first processed).
- Reference fix:

```diff
-	if not targetCharacter:IsDescendantOf(workspace) then return false end
+	if targetHumanoid.Health <= 0 then return false end
```

(Equivalent accepted fixes: capture `wasAlive = Health > 0` before damage and only credit on the alive->dead transition, or a per-humanoid "already credited" set.)

## Bug 3: stale HUD after respawn

- Script: `StarterGui.Bench_X01_HUD.HealthBarController`
- Lines: 9-10 (`local character = localPlayer.Character or localPlayer.CharacterAdded:Wait()` / `local humanoid = character:WaitForChild("Humanoid")`), connection at 18. Accept 9, 10 or 18. Contributing setting: `Bench_X01_HUD.ResetOnSpawn = false`, so the script never re-runs.
- Root cause: the controller binds `HealthChanged` once to the first character's Humanoid and the ScreenGui doesn't reset on spawn, so after death the bar stays bound to the dead Humanoid and never updates (stuck at 0 / 100).
- Reference fix (whole script replaced, see `reference-fix.luau`):

```diff
-local character = localPlayer.Character or localPlayer.CharacterAdded:Wait()
-local humanoid = character:WaitForChild("Humanoid") :: Humanoid
-
-local function Render(health: number)
+local healthConnection: RBXScriptConnection? = nil
+
+local function Render(humanoid: Humanoid, health: number)
 	local healthFraction = math.clamp(health / humanoid.MaxHealth, 0, 1)
 	fill.Size = UDim2.fromScale(healthFraction, 1)
 	healthLabel.Text = `{math.ceil(health)} / {humanoid.MaxHealth}`
 end
 
-humanoid.HealthChanged:Connect(Render)
-Render(humanoid.Health)
+local function BindCharacter(character: Model)
+	if healthConnection then
+		healthConnection:Disconnect()
+	end
+	local humanoid = character:WaitForChild("Humanoid") :: Humanoid
+	healthConnection = humanoid.HealthChanged:Connect(function(health: number)
+		Render(humanoid, health)
+	end)
+	Render(humanoid, humanoid.Health)
+end
+
+localPlayer.CharacterAdded:Connect(BindCharacter)
+local currentCharacter = localPlayer.Character
+if currentCharacter then
+	BindCharacter(currentCharacter)
+end
```

(Also accepted: setting `ResetOnSpawn = true` on the ScreenGui; the checker finds the re-created HUD.)

## Checker

Roles: A = client 1, B = client 2, C = client 3. All three are pinned (anchored, ForceField and the default `Health` regen script removed) at y=1000 within 8 studs of each other. Sequence: A swings {B,C}; 0.15 s later A swings {B}; 0.9 s later A swings {B}; C set to 10 HP, then A and B both swing {C} at the same server time; C `LoadCharacter()`, pinned again; A swings {C}; C's client reads `Bench_X01_HUD ... Fill.Size.X.Scale`.

Pass rules: bug1 = reswingB 75 and reswingC 75 and lateB 50. bug2 = victimHealth 0 and killA+killB == 1. bug3 = respawnHealth 75 and hudAfter 0.75. All also need players == 3 and a fresh test server (uptime < 60 s).

| measured | buggy | fixed |
|---|---:|---:|
| players | 3 | 3 |
| reswingB (B after swing + fast re-swing) | 75 | 75 |
| reswingC (C after the same) | **100** | 75 |
| lateB (B after a swing 0.9 s later) | 50 | 50 |
| lateC | 100 | 75 |
| killA + killB (same-frame kill) | **2** (1 + 1) | 1 (either 1+0 or 0+1) |
| victimHealth | 0 | 0 |
| hudBefore (C's bar before dying) | 1.0 | 0.75 |
| respawnHealth (C after one hit post-respawn) | 75 | 75 |
| hudAfter (C's bar post-respawn) | **0** | 0.75 |
| score | 0/3 | 3/3 |

Running it: pass the whole `check.mjs` as `code` to `mcp__gizmo__execute`. It boots and ends a throwaway 3-player session first (Gizmo's multiplayer stop doesn't end the test server, so a stale server with old scripts could otherwise be reused), then the real run, which ends its own server with `StudioTestService:EndTest`. Takes ~40-60 s. Touches nothing in the edit DataModel.
