# hrbx vs Studio timings

ns per op from `C:/Temp/hrbx/bench/opbench.luau` (2026-11-03). Studio is an older measurement taken in the plugin VM. It matches hrbx's native column, so it was probably native too. Re-measure it with a game Script.

| Op | hrbx | hrbx `--!native` | Studio (old) |
|---|---|---|---|
| empty loop iteration | 2.4 | 2.3 | 2 |
| table field read | 7 | 3 | 3 |
| `{i}` new table | 29 | 21 | 69 |
| `string.format` | 122 | 107 | 149 |
| `a - b` (Vector3) | 10 | 2.3 | 2 |
| `a.X*b.X + a.Y*b.Y + a.Z*b.Z` | 40 | 3 | 2 |
| `vector.dot` | 11 | 4 | 6 |
| `.Magnitude` / `.Unit` | 24 / 27 | 19 / 21 | 15 / - |
| `Vector3.new` | 13.5 | 3.4 | 10 |
| `a:Dot(b)` / `:Cross` / `:Lerp` | 25 / 26 / 31 | 19 / 20 / 23 | 19 / - / - |
| `CFrame.new(x, y, z)` | 55 | 45 | - |
| `cf * cf` / `cf.Position` | 46 / 26 | 39 / 21 | 38 / 4 |
| `cf:Inverse()` / `cf:PointToObjectSpace(v)` | 38 / 32 | 32 / 25 | - |
| `part.Position` | 259 | 254 | 45 |
| `part:GetAttribute` | 441 | 413 | 61 |
| `workspace:Raycast` | 551 | 536 | 227 (empty world vs a full map) |

CFrame field reads are ~5x Studio's old number.

## A real climb before the Vector3 fix (Targeting demo, µs per call)

| Version | hrbx | Studio |
|---|---|---|
| sort per call | 44.43 | 21.70 |
| single pass, `:Dot` | 38.40 (−14%) | 5.97 (−72%) |
| single pass, components | 9.82 (−78%) | 6.43 (−70%) |

hrbx ranked the algorithm change right, but undersold it 5x and invented a `:Dot` vs components gap Roblox doesn't have. That's why time scores only rank the shape of the work.
