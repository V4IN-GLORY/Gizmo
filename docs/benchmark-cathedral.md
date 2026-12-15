# Benchmark: Monumental High Gothic Cathedral Citadel

A repeatable Roblox Studio building benchmark comparing MCP backends (e.g., **Gizmo MCP code mode** vs. **Roblox Studio MCP**) or model/effort configurations on a complex, multi-zone architectural build.

## Benchmark Protocol

1. **Identical Agents:** Both runs **must use the exact same model and reasoning/effort setting** unless explicitly testing a model comparison.
2. **Sequential Execution on a Clean Scene:** Run one agent at a time against the same Roblox Studio place. Before starting the next run, archive the previous build (e.g., move it to `ServerStorage`) so `workspace` starts clean while preserving both builds for inspection.
3. **Full Visual Reference Pack:** Provide every tasked agent with:
   - All **8 original full-resolution reference screenshots** (overview, low front, elevated front, left side elevation, skybridge/spire close-up, rear apse, interior gallery view, and high interior nave view).
   - **2×2 overlapping tiled quadrants** of every screenshot (32 tiles total, ~5% overlap per seam) so fine architectural details (rose window spokes, jamb/knight statues, Greek-key frieze, double-tiered flying buttresses, roof rafters, interior vaulted ribs, wheel chandeliers, compass-rose floor medallion, and pews) are legible at native resolution.
4. **Strict Tool Isolation:**
   - **Gizmo MCP run:** Only Gizmo MCP (`gizmo.execute` in code mode, including `gizmo.define`, `gizmo.Scene.Lint`, etc.) for all Studio building, querying, and linting. Use Roblox Studio MCP `screen_capture` (batched in parallel where possible) solely for visual verification while native Gizmo capture is unavailable.
   - **Roblox MCP run:** Only Roblox Studio MCP (`execute_luau`, `screen_capture`, etc.); zero Gizmo MCP calls.
   - **Primary Comparison Metric (Build-Only):** Count **only the tokens, steps, cost, and time spent building the cathedral** — excluding errors, retries/repeats, and screenshot/visual-review turns — so backend build efficiency is compared cleanly without capture or error noise.
5. **Metrics to Record:**
   - Wall-clock duration (`mm:ss` and seconds)
   - Model calls (steps) & thread item count
   - Peak context size (tokens)
   - Total tokens, total input tokens (uncached vs. cached), cache hit rate (%)
   - Output tokens (reasoning vs. visible/tool output)
   - API cost breakdown (uncached input, cached input, output, total) + cold-start normalized cost if runs share a warm prefix
   - Output speed (tok/s), total token throughput (tok/s), part count & part throughput (parts/s)
   - Tool call breakdown & error/timeout counts

### Generating 2×2 Overlapping Tiles (if needed)

```python
import os
from PIL import Image

# imgs = [("img1_overview", "path/to/overview.png"), ...]
os.makedirs("tiles", exist_ok=True)
for name, path in imgs:
    im = Image.open(path)
    w, h = im.size
    mw, mh, ox, oy = w // 2, h // 2, int(w * 0.05), int(h * 0.05)
    crops = {
        "tl": (0, 0, mw + ox, mh + oy),
        "tr": (mw - ox, 0, w, mh + oy),
        "bl": (0, mh - oy, mw + ox, h),
        "br": (mw - ox, mh - oy, w, h),
    }
    for pos, box in crops.items():
        im.crop(box).save(os.path.join("tiles", f"{name}_{pos}.png"))
```

---

## Baseline Results (`gpt-6.3-astra`, `reasoningEffort: medium`, 2026-12-14)

| Metric | Gizmo MCP (Raw) | Roblox MCP (Raw) | Gizmo MCP (No `screen_capture` est.) | Roblox MCP (No `screen_capture` est.) |
| :--- | ---: | ---: | ---: | ---: |
| **Duration** | 8m 17.1s (497.1s) | 6m 40.7s (400.7s) | ~4m 00s – 4m 30s | ~5m 00s – 5m 30s |
| **Model Calls** | 39 | 27 | 15 | 19 |
| **Peak Context** | 58,901 tok | 78,481 tok | ~46,000 tok | ~52,000 tok |
| **Total Tokens** | 1,773,211 | 1,357,716 | 590,696 | 771,769 |
| **Uncached Input** | 45,970 | 54,978 | 34,617 | 24,820* |
| **Cached Input** | 1,710,080 (97.4%) | 1,287,936 (95.9%) | 541,312 (94.0%) | 732,698 (96.7%) |
| **Output Tokens** | 17,161 (991 reas.) | 14,802 (518 reas.) | 14,767 (379 reas.) | 14,251 (405 reas.) |
| **Total API Cost** | $1.7382 | $1.5471 | $1.0841 | $1.0617* ($1.1541 norm.) |
| **Parts Generated** | 24,375 (30 models) | 32,134 (49 models) | 24,375 | 32,134 |

*\*Roblox MCP ran second and inherited 12,160 cached input tokens on Step 1 (~$0.092 discount).*

### v3 Results — 10 Zones incl. Interior (`gpt-6.3-astra`, `reasoningEffort: medium`, 2026-12-15)

| Metric | **Gizmo MCP v3 (Full)** | Chrrxs MCP 3.7.0 (Full) | Roblox MCP v3 (Full) | Gizmo (Code-Gen) | Chrrxs (Code-Gen) | Roblox (Code-Gen) |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: |
| **Duration** | **7m 17.7s (437.7s)** | 8m 29.2s (509.2s) | 8m 14.3s (494.3s) | **5m 31.7s (331.7s)** | 5m 38.0s (338.0s) | 5m 35.4s (335.4s) |
| **Model Calls** | **18** | 21 | 26 | 7 | **6** | 8 |
| **Peak Context** | **79,735 tok** | 86,728 tok | 97,437 tok | 70,697 tok | 51,110 tok | 51,803 tok |
| **Total Tokens** | **1,021,913** | 1,274,741 | 1,392,424 | 464,543 | 275,316 | 371,399 |
| **Uncached Input** | **64,570** | 74,628* *(86,788 norm.)* | 97,512 | **6,632** | 15,739 | 16,713 |
| **Cached Input** | **939,392 (93.6%)** | 1,178,638 (94.0%) | 1,274,472 (92.9%) | 442,368 (98.5%) | 243,297 (93.9%) | 338,856 (95.3%) |
| **Output Tokens** | **17,951** (558 reas.) | 21,475 (1,293 reas.) | 20,440 (778 reas.) | **15,543** (294 reas.) | 16,280 (440 reas.) | 15,830 (244 reas.) |
| **API Cost (cold-start norm.)*** | **$1.6104** | $2.0199 *($1.9275 raw)* | $2.1075 | **$0.8517** | $0.8744 | $0.9024 |
| **Visual Captures (8 angles)** | **2 `capture_view` sheets** | 12+ `capture_screenshot` | 20 `screen_capture` | — | — | — |
| **Parts Generated** | 39,904 (1,934 models) | 38,469 (927 models) | 42,444 (1,496 models) | 39,904 | 38,469 | 42,444 |

*\*Chrrxs inherited `12,160` cached tokens on Step 1 (`$0.0924` discount); Gizmo and Roblox started cold (`0` cached).*

---

## High-Precision Build Prompt

> Include all 8 original reference screenshots and all 32 tiled quadrant PNGs alongside this prompt.

```markdown
# Roblox Build Prompt: Monumental High Gothic Cathedral Citadel

Build a colossal, monumental High Gothic stone cathedral citadel in Roblox Studio, inspired by Soulsborne / European High Gothic cathedrals (e.g., Anor Londo / Notre-Dame / Cologne Cathedral). The complex sits on a massive two-tier fortified stone podium approached by a 5-arch stone viaduct bridge, featuring asymmetrical flanking front towers, a colossal central crossing spire, double-tiered flying buttresses, rose windows, sculpted stone statuary, a polygonal chevet apse, and a detached skybridge watchtower.

---

## 1. Visual Style, Palette & Materials

Use a **monochromatic cool-stone palette** with strict value separation so architectural depth reads cleanly from both ground level and aerial views (no saturated colors):

- **Primary Masonry Walls:** Mid cool grey (`Color3.fromRGB(115, 120, 128)`), `Enum.Material.Concrete` or `Enum.Material.Slate`.
- **Carved Trim, Archivolts, Window Tracery, Buttress Ribs, Finials, Statues, Crenellations:** Lighter cool stone (`Color3.fromRGB(148, 154, 162)`), `Enum.Material.Concrete` or `Enum.Material.SmoothPlastic` for crisp silhouettes.
- **Paved Plazas, Bridge Deck & Stair Treads:** Mid-light cool grey (`Color3.fromRGB(132, 138, 146)`), `Enum.Material.Cobblestone` or `Enum.Material.Brick`.
- **Pitched Roofs & Spire Cones:** Dark charcoal slate (`Color3.fromRGB(62, 68, 78)`), `Enum.Material.Slate`, contrasted with lighter grey hip ridges, ribs, and collar rings.
- **Deep Window Recesses, Arrow Slits & Doorways:** Very dark blue-grey (`Color3.fromRGB(38, 42, 50)`), recessed 1.5–3 studs behind stone tracery to simulate deep interior shadow.

**Atmosphere (optional reference look):** Cool overcast daylight with soft distance fog (`Atmosphere`) so the layered spires and flying buttresses separate clearly against the sky.

---

## 2. Scale & Master Layout (Coordinate System)

Orient the build symmetrically along the **Z axis** (`X = 0` is the centerline, `+Z` points forward toward the bridge, `-Z` points back toward the rear apse, `-X` is Left, `+X` is Right when facing the West Facade):

- **Total Length (Z):** ~460–520 studs (including the 5-arch bridge and rear podium).
- **Cathedral Podium Footprint:** ~180 studs wide (X) × ~240 studs deep (Z), ~55–65 studs tall.
- **Main Nave & West Facade Height:** ~160–180 studs above the podium terrace.
- **Central Crossing Spire Tip:** ~360–420 studs total height from base.

---

## 3. Architectural Breakdown (Zone by Zone)

### Zone 1: Entry Gatehouse & 5-Arch Approach Viaduct (Front, +Z)
- **Entry Gatehouse:** At the far front end of the bridge, place a tall flat-faced stone portal pier topped by **two small open-arched pinnacled lantern turrets** flanking the roadway entrance.
- **5-Arch Viaduct Bridge:** A long, narrow elevated causeway (~150–180 studs long, ~22–26 studs wide) spanning **5 tall pointed Gothic arches** supported by thick rectangular stone piers.
- **Bridge Deck:** Cobblestone roadway bordered by low stone parapets with evenly spaced square posts topped by spherical finials.

### Zone 2: Forecourt Bastion, Knight Statues & Two-Tier Grand Staircase
- **Forecourt Landing:** Where the bridge meets the citadel, widen into a rectangular cobblestone terrace flanked on left and right by two **cylindrical flat-topped crenellated drum turrets** (12-sided, vertical arrow-slits, corbelled stringcourses, chunky merlons).
- **Twin Knight-Statue Plinths:** Flanking the bottom of the grand stairs are two heavy stepped stone pedestals with dark inset side plaques, each supporting a **stylized blocky stone statue of a knight/paladin holding a tall cross-hilted greatsword downward** in front of its torso.
- **Two-Tier Grand Staircase:** Rises from the forecourt to a mid-terrace landing, then continues up to the main cathedral parvis (plaza):
  - Split into a wide central flight and two narrower side flights separated by sloped stone stringers dotted with spherical finials on square plinths.
  - **Gallery of Kings (Upper Terrace Retaining Wall):** Flanking the upper stair flight is a continuous **Gothic blind arcade** of pointed arches where **each arch niche houses a small standing blocky stone statue on a plinth**, crowned by a fine stone balustrade along the terrace edge.

### Zone 3: Two-Tier Fortified Podium Base & Perimeter Turrets
- The entire cathedral rests on a massive rectangular fortress podium with a flat paved upper terrace wrapping all four sides.
- **Outer Podium Walls (Two-Tiered):**
  - *Lower Tier:* Slightly battered/stepped base plinth lined with small vertical arrow-slits and a horizontal corbelled stringcourse.
  - *Upper Tier:* Rhythmic row of tall recessed pointed-arch alcoves separated by flat buttress pilasters (with small arrow-slits above each arch), topped by a continuous **corbelled machicolation frieze** and a **crenellated parapet**.
  - On the **rear wall**, place **6 recessed pointed arches** (3 left, 3 right) split by a **central flat-topped crenellated cylindrical turret** at `X = 0`.
- **Perimeter Cylindrical Turrets:**
  - **Two Front Corner Turrets** (just in front of the left and right square bell towers): Stepped 3-stage telescoping cylindrical profile—wide lower drum with recessed panels & arrow-slits → crenellated gallery → narrower arched mid-drum → narrow lantern drum with pointed dormers → steep **ribbed conical spire** with horizontal collar rings and cross finial.
  - **Two Rear Corner Turrets** + smaller flanking side turrets: 12-sided drums with arrow-slits, machicolated crenellated crowns, open-arched 8-sided lanterns, and ribbed conical spires with gabled dormer lucarnes and cross finials.
  - Additional flat-topped crenellated drum turrets along the mid-flanks of the podium.

### Zone 4: West Facade (Cathedral Front)
- **Central Portal:** A monumental, deeply recessed pointed-arch doorway (4–5 stepped concentric archivolts) lined internally with **splayed jamb statues/statue-columns** and a **central trumeau statue** standing before dark double doors.
- **Portal Gable:** A steep triangular gable (*wimperg*) crowning the portal, containing a **trefoil-in-circle oculus** (3 interlocking rings inside one circle), with a row of miniature pointed arch niches tucked behind its sloping sides.
- **Grand Rose Window:** Centered directly above the portal gable inside a square molded surround with **4 small hexagonal/circular spandrel cutouts** in the corners. Built with **20 radial stone spokes**, a central hub ring, and an outer petal/arch ring over a dark recessed backing, flanked on left and right by two tall narrow pointed lancets.
- **Upper Gallery & Peak Gable:** Above the rose window runs a horizontal arcade of **7 tall narrow pointed lancets**, topped by a steep triangular central gable containing a smaller wheel/rose window and a small colonnade underneath.
- **Flanking Facade Bays & Twin Needles:** On either side of the central bay are stacked bays—small gabled side doorways at terrace level, single lancets above them, tall paired lancets above that, and a tall gabled rectangular window tier—crowned by **two soaring, needle-sharp Gothic spires** with corner pinnacles.

### Zone 5: Asymmetrical Flanking Front Towers
Projecting slightly forward to the left (`-X`) and right (`+X`) of the West Facade are two massive square-plan Gothic towers with intentionally contrasting tops:
- **Left Tower (`-X`, Solid-Spire Bell Tower):**
  - Lower tier: Tall recessed 3-part window topped by a steep triangular stone gable.
  - Mid tier: Tall **paired pointed lancet windows** per face.
  - Upper belfry: **5 narrow pointed arches** per face under a crenellated/balustraded parapet, 4 sharp corner pinnacles, and a soaring **octagonal ribbed stone spire** with gabled lucarnes on its lower faces.
- **Right Tower (`+X`, Open-Crown Lantern Tower):**
  - Mid tier: Large **3-light pointed Gothic window** with a small **circular rosette/oculus** in the arch head.
  - Upper belfry: **5 narrow pointed arches** per face topped by crenellations and 4 tall corner pinnacles.
  - **Open-Work Gothic Crown Spire:** Instead of a solid spire, 6–8 slender vertical stone piers rise from the roof and angle sharply inward like curved/beveled ribs to form an open lantern cage supporting a tall central needle spirelet.

### Zone 6: Nave, Transepts, Flying Buttresses & Asymmetric Side Chapels
- **Cruciform Nave & Transepts:** Steep dark-slate pitched roofs with light-grey ridge crests and small **gabled lucarne/dormer vents** on the roof slopes.
- **Double-Tiered Flying Buttresses (5+ bays per side):**
  - Tall outer square buttress piers projecting along both nave flanks, each featuring a **recessed statue tabernacle niche** (tiny pointed hood over a dark recess) halfway up its outer face and a **tall spirelet pinnacle** with spherical finial on top.
  - Two stacked angled stone flyer beams span from each outer pier across the aisle roof to brace the clerestory wall, linked vertically by **small pierced colonnette/tracery struts**.
  - Between piers sit **2-light pointed clerestory windows** (central mullion + oculus in arch head) above tall lower aisle lancets.
- **Transept Facades (Left & Right):** Each transept end features a large circular rose window in a square frame, a blind arcade gallery below it, triple gabled doorways/windows at terrace level, a steep gable with triple lancets above, and heavy pinnacled corner buttresses.
- **Left Side Chapel Wing (`-X`, between Left Tower and Left Transept):** A projecting rectangular hall with tall **2-light pointed Gothic windows** (stepped archivolts, slender jamb colonnettes with capitals, Y-tracery + circular oculus), crenellated parapets, and a dark pitched roof (one half intact slate roof, the other half optionally left open with **exposed dark roof rafters/framing** for a weathered/under-construction look).
- **Right Side Chapel Annex (`+X`, behind Right Tower):** A narrower gabled stone chapel wing featuring a smaller square-framed circular rose window, a lancet window below, and a tall slender pinnacled corner turret.

### Zone 7: Central Crossing Tower & Colossal Main Spire
- Rising over the nave/transept intersection is a massive **square lantern base** with paired gabled windows on each face, a balustraded parapet, and 4 tall corner pinnacles.
- **Diagonal Double-Strut Flying Buttresses** leap inward from the 4 corner pinnacles to brace a tall **octagonal drum** pierced with 2-light pointed Gothic windows on every facet.
- Above the drum rises the **tallest spire in the entire build**: a colossal tapered octagonal ribbed needle spire with gabled lucarne dormers on its lower faces and horizontal collar bands.
- Flanking the rear corners of the transepts/choir are **two tall, slender cylindrical stair turrets** with ribbed conical spires.

### Zone 8: Rear Polygonal Apse (Chevet)
- Extending behind the crossing is a **semi-octagonal apse** with 2-light pointed clerestory windows and a steep dark-slate hipped roof with light-grey hip ridges.
- **3 Radiating Polygonal Apsidal Chapels (Chevet):** Clustered tightly around the base of the apse, each with narrow pointed arches and a steep faceted/ribbed domed-conical roof.
- **Radiating Double-Tiered Flying Buttresses:** Radiate outward from the apse corners to tall outer buttress piers with tabernacle niches and pinnacles.

### Zone 9: Detached Left Skybridge & Watchtower (`-X`)
- Extending outward from the **Left Side Chapel Wing** is a **2-arch Gothic skybridge**:
  - Supported by two massive pointed stone arches.
  - Cobblestone walkway bordered by crenellated parapets with spherical-finial posts, a **geometric Greek-key / meander stone frieze band** running below the parapet, and a row of small corbel brackets beneath it.
  - Ends in a **pointed-arch stone portal doorway** built directly against the watchtower.
- **Detached Cylindrical Watchtower:** A tall 12-sided faceted tower with vertical corner ribs/quoins, stacked rows of vertical arrow-slits, a machicolated crenellated crown, an **open-arched 8-sided lantern** with paired slim columns between pointed arches, and a steep ribbed conical spire with gabled dormers, horizontal collar rings, and a cross finial.

### Zone 10: Walkable Gothic Cathedral Interior (Nave, Vaults, Chandeliers, Pews & Sanctuary)
Make the main West Portal double doors passable (or open/recessed entry) leading into a fully modeled, monumental **walkable cathedral interior** spanning the nave, side aisles, crossing, and rear apse sanctuary:
- **Interior Nave Elevation (3-Story Gothic Wall):**
  - *Ground Arcade:* Tall pointed stone arches resting on **clustered/compound fluted piers** with molded stone bases and capitals separating the central nave from flanking side aisles.
  - *Triforium Gallery:* Continuous mid-level band of small pointed trefoil/blind arches running above the nave arcade.
  - *Clerestory & Ribbed Vaulting:* Tall pointed clerestory windows above the triforium, crowned by a **high pointed ribbed stone vault ceiling** with transverse and diagonal stone ribs arching across the nave and crossing.
  - *Entry Narthex / Organ Gallery:* At the front (`+Z`) interior end above the main portal, add an elevated stone viewing gallery framed by a triple pointed-arch arcade on clustered columns overlooking the nave.
- **Checkered Stone Floor & Compass-Rose Medallion:**
  - Alternating mid cool-grey and dark blue-grey stone floor tiles (`Concrete`/`Slate`) with a darker stone border framing the central processional aisle.
  - Centered directly beneath the **crossing tower**, inlay a **large circular 8-point compass-rose / star floor medallion** in contrasting cool stone rings.
- **Hanging Iron Wheel Chandeliers:**
  - Suspend a row of **4–5 massive dark wrought-iron circular wheel chandeliers** (concentric rings studded with vertical candles/small warm emissive tips) on long heavy iron chains down the nave centerline.
  - Suspend a **larger ornate spherical/armillary iron chandelier** higher up inside the central crossing vault.
- **Pews, Pulpit, Candelabras & Banners:**
  - Two long symmetrical rows of dark wooden/charcoal **Gothic pews** flanking the central nave aisle.
  - A raised **canopied pulpit** (octagonal pedestal with a steep conical spirelet hood) mounted beside a left-side nave pier just ahead of the crossing.
  - **Standing wrought-iron candelabras** (multi-branch candle stands) spaced along the aisle piers, crossing, and sanctuary steps.
  - Long **dark muted crimson/maroon heraldic banners** hanging vertically from the upper nave piers.
- **Raised Sanctuary & High Altar (`-Z` Apse):**
  - Elevate the rear sanctuary on wide stone steps behind the crossing, featuring a central **stone altar / lectern** flanked by candle stands and backed by a **tall Gothic blind-arcade reredos screen** beneath the tall pointed apse windows.

---

## 4. How to Build It (Roblox Studio Implementation Strategy)

Do **not** place thousands of raw parts ad hoc or build flat textured boxes. Build this procedurally and modularly in Luau using a **reusable parametric Gothic kit** so proportions, alignment, and detail density remain consistent across the entire complex.

### Step 1: Create a Reusable Parametric Gothic Kit (Luau Module)
Build generator functions returning clean `Model`s from parameters (`cframe`, `width`, `height`, `depth`, `wallColor`, `trimColor`):
1. `BuildPointedArch(width, height, depth, segments, orderCount)` — True Gothic pointed arches formed from two intersecting circular arcs (`Part`/`WedgePart` segments), with stepped concentric archivolt moldings.
2. `BuildTraceryWindow(width, height, depth, lights, hasOculus)` — Deeply recessed dark backing framed by stepped archivolts, slim cylindrical jamb colonnettes, vertical mullions, and optional Y-tracery / circular oculus in the arch head.
3. `BuildRoseWindow(radius, spokes, depth)` — Square molded frame with 4 corner spandrel cutouts, outer circular ring, radial spoke bars (20 for West Facade), inner hub ring, and outer petal/arch ring over dark recessed backing.
4. `BuildFacetedTower(radius, height, sides, tiers, hasSlits)` — 12- or 16-sided polygonal drum with corner ribs, recessed arrow-slits, horizontal stringcourses, corbelled machicolations, and crenellations.
5. `BuildRibbedConicalSpire(baseRadius, height, sides, hasLucarnes)` — Dark-slate tapered faceted cone overlaid with protruding lighter-grey angled rib beams, 2–3 horizontal stepped collar rings, optional small gabled dormers at the base, and a spherical orb + Latin cross finial.
6. `BuildFlyingButtress(span, baseHeight, topHeight, hasTabernacle)` — Tall outer pier with recessed pointed-arch statue niche + spirelet pinnacle, and 2 stacked sloped stone flyer beams linked by pierced vertical colonnette struts.
7. `BuildCrenellatedParapet(length, height, merlonWidth, hasCorbels, hasFrieze)` — Repeating merlons, embrasures, underlying corbel bracket row, and optional geometric meander/fretwork frieze band.
8. `BuildBlockyStatue(cframe, height, style)` — Stylized low-part-count Roblox-stone statue generator (`"KnightWithSword"` for the stair plinths; `"NicheFigure"` for the Gallery of Kings and portal jambs).

### Step 2: Build in 4 Strict Hierarchical Passes
Parent everything under a single root `Model` (`GothicCathedralCitadel`) with clean sub-models: `BridgeAndGatehouse`, `ForecourtAndStairs`, `PodiumAndTurrets`, `WestFacade`, `LeftTower`, `RightTower`, `NaveAndTransepts`, `LeftChapelAndSkybridge`, `RightChapelAnnex`, `CrossingSpire`, `RearApse`, `CathedralInterior`.

1. **Pass 1 — Macro Massing:** Block out the podium, 5-arch bridge spine, forecourt, nave/transepts, crossing tower, apse, flanking tower shafts, and detached watchtower. Lock overall silhouette and proportions first.
2. **Pass 2 — Primary Structural Articulation:** Replace blockouts with the two-tier arched podium walls, two-tier grand staircase, 5-arch viaduct, double-tiered flying buttresses, pitched slate roofs, and faceted perimeter turrets.
3. **Pass 3 — Gothic Facade & Window Detailing:** Build the deeply recessed West Portal (with jamb/trumeau statues), all rose windows (West + Transepts + Right Annex), multi-tier lancet/tracery windows, belfry arcades, apsidal chapels, Gallery of Kings statues, and the Right Tower's open-work crown spire.
4. **Pass 4 — Fine Trim & Silhouette Polish:** Add all ribbed conical spires, cross finials, pinnacles, crenellations, machicolation brackets, staircase finials, knight statues, skybridge Greek-key frieze, roof dormers, and optional exposed rafters on the left side chapel.

### Step 3: Alignment, Symmetry & Performance Rules
- **Mirror Symmetry:** Mirror symmetrical structures across `X = 0` mathematically so there are zero seams or drift. Keep only the intentional asymmetries: Left solid spire vs. Right open-crown tower; Left side chapel + 2-arch skybridge & detached watchtower vs. Right gabled rose-window chapel annex.
- **Depth Layering:** Never use flat walls—recess every window, arch, and niche 1.5–3 studs behind its stone surround, and project pilasters, ribs, and buttresses outward 1.5–4 studs.
- **Anchor & Collision:** Set `Anchored = true` on all parts. Keep `CanCollide = true` on walkable surfaces (bridge deck, stairs, terraces, skybridge, main walls) and set `CanCollide = false`, `CanTouch = false`, `CanQuery = false` on fine decorative trim (rose window spokes, machicolations, spire ribs, finials, statues) to keep physics/memory lightweight.
- **Chunked Parenting:** Build each sub-model off-DataModel and parent one zone at a time with `task.wait()` between chunks so Studio never freezes.

### Step 4: Multi-Angle Visual Verification
Verify the finished build from 8 camera angles (6 exterior + 2 interior):
1. High front-left 3/4 overview (full 5-arch bridge-to-crossing-spire silhouette).
2. Low-angle forecourt view looking up the grand staircase past the twin knight statues toward the West Facade.
3. Elevated front view checking the 20-spoke rose window, portal depth, Gallery of Kings, and asymmetrical front towers.
4. Left side elevation checking the double-tiered flying buttresses, transept rose window, two-tier podium wall, and left chapel roof.
5. Close-up on the left 2-arch skybridge, Greek-key frieze, detached watchtower, and ribbed conical spires.
6. Rear view verifying the semi-octagonal apse, 3 radiating chapels, rear flying buttresses, 6-arch rear podium wall, and central rear drum turret.
7. Interior gallery view looking down the nave through the entry arches past the pews, chandeliers, and compass-rose medallion toward the raised altar.
8. High interior nave view verifying the ribbed vaulting, triforium/clerestory elevation, hanging wheel chandeliers, banners, pulpit, and checkered tile floor.
```
