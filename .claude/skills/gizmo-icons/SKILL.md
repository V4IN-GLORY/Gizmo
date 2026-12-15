---
name: gizmo-icons
description: Make original image assets for Roblox UI with Gizmo. Icons and plates drawn as SVG, rasterized headless by OpenPencil at 4096px, uploaded with upload_image, ids kept in Assets.luau. Use for any icon, texture, plate, 9-slice, mockup or rbxassetid.
---

# Icons and image assets

> **Visual work runs inside gizmo-visual-loop.** If this piece has no `refs/spec.md` yet, load gizmo-visual-loop first, pick the tier and do its grill and reference steps.

Art is vector: SVG files or JSX. OpenPencil's core rasterizes it headless in Node, and the PNG goes up as a Roblox Image asset. Nothing is drawn by hand in Luau.

- **`open-pencil` MCP tools** (`openpencil-headless/index.mjs`, in `.mcp.json`) for one-offs: `new_document`, `render` (JSX), `import_svg`, `set_fill`, `get_page_tree`, `export_image` (4K PNG into `~/.gizmo/images`), `save_file`.
- **`icons.mjs`** for a whole set from one JSON spec.

```
spec.json --icons.mjs--> ~/.gizmo/design/<set>.fig + ~/.gizmo/images/<set>-<name>.png (4096px) + <set>-sheet.png
new_document -> render/import_svg -> export_image path=../images/<name>.png scale=16
upload_image file=<name> -> rbxassetid, assets.json, Assets.luau
```

## Draw it yourself

Every icon is original art. A generator script (`src/client/UI/design/make-icons.py`) emits one SVG per icon as polygons and bands. Never use Iconify `prefix:name` entries, `<Icon>` in JSX, `search_icons` or any stock set, even though the tools accept them. Spec entries are `./file.svg` only.

No stroked curves in the SVGs, because the importer spikes stroked polylines at each vertex. Draw arcs and rings as filled bands (`band()`, `ring()`) and holes as reverse-wound subpaths.

## 4096, and let Roblox downsample

Every upload is **4096 on its long side**. Roblox mipmaps it, so it's crisp from 24px on a phone to 128px on 4K. Display-size rasters look like mush. `upload_image` refuses smaller unless `allowSmall = true`.

Cost: 4096² RGBA is ~64 MB of GPU memory before compression. If a HUD has dozens, atlas the small repeated ones.

## Making a set

```json
{ "set": "cp", "icons": { "hex": "./hex.svg", "slot": "./slot.svg" } }
```

Run `node server/scripts/icons.mjs src/client/UI/design/icons.json`. Look at `<set>-sheet.png` (dark contact sheet) before uploading anything.

- A local SVG keeps its viewBox aspect (256×160 exports 4096×2560). `fill-opacity`/`stroke-opacity` on `<path>` are honoured.
- Draw **white on transparent** and tint at runtime with an `ImageColor3` rule per tag (`ImageLabel.Cyan { ImageColor3 = "$Cyan" }`).
- The `.fig` in `~/.gizmo/design/` is the editable source. The desktop app opens it.
- Upload with `upload_image file=cp-hex` (name is `<set>-<icon>`) and put the id in `Assets.luau`, the only file that knows ids.
- Upload only icons with no id yet. Every rerun makes a new asset.
- When the picture changes, re-upload and update `Assets.luau`. `~/.gizmo/images/assets.json` maps ids to PNGs so `screenshot_ui` draws real pixels.

## Plates: where UI depth comes from

Panels, buttons, tabs and tiles are plates, not `UICorner` + `UIStroke` frames. Stack filled shapes in greys so one white-based asset tints to any colour and keeps its shading.

```svg
<svg viewBox="0 0 256 256" xmlns="http://www.w3.org/2000/svg">
  <rect x="8" y="8" width="240" height="240" rx="20" fill="#3A3A3A"/>   <!-- outline, darker than every fill -->
  <rect x="14" y="14" width="228" height="228" rx="15" fill="#8C8C8C"/> <!-- lip under the body -->
  <rect x="14" y="14" width="228" height="196" rx="15" fill="#D9D9D9"/> <!-- body -->
  <rect x="14" y="14" width="228" height="92" rx="15" fill="#F2F2F2"/>  <!-- lighter top half -->
  <rect x="214" y="22" width="12" height="12" rx="6" fill="#FFFFFF"/>   <!-- specular dot -->
</svg>
```

- The spec's depth model picks the layers. Skip what the refs don't have. A sleek look may have no plate at all.
- Outline and lip are part of the art. A `UIStroke` on top doubles the edge.
- **9-slice:** `SliceCenter` sits inside the corners and the lip, in 4096px coordinates (SVG units × 16 for a 256 viewBox). `SliceScale` = on-screen corner ÷ source corner (320px shown at 16px is `0.05`). Without it the corners draw enormous.
- Texture goes in as low-contrast bands inside the body, never across slice edges.

## One-offs with the MCP tools

```
new_document path=cp-badge.fig
render jsx='<Frame name="badge" w={256} h={64} p={12} rounded={8} bg="#FFFFFF"><Text size={20} weight="bold" color="#000000">CYBERWARE</Text></Frame>'
export_image ids=["<id>"] path=../images/cp-badge.png scale=16   -> 4096x1024
save_file
upload_image file=cp-badge
```

- `export_image` without `path` returns it inline (max 1280px). Look before committing to 4K.
- `scale` may upscale, and `maxEdge` (default 4096) caps it.
- Draw white for anything a rule tints. Use real colours for a plate that's one fixed picture.
- `import_svg`: strip `width="1em"` first (it becomes a 1×1 frame). It drops `fill-opacity`, so set it after with `set_fill`/`set_opacity`.
- A whole-panel mockup is a reference, not an asset. Render it at Roblox pixel size and compare it with the `mount_story` shot by eye plus the numeric alignment sweep (gizmo-styling).
- A stroke that moves or resizes at runtime is `Path2D`, not an asset (`gizmo-ui/references/path2d.md`).

## Setup and quirks

- `npm install` at the repo root sets up `openpencil-headless/` and patches core's Windows canvaskit path.
- Open Cloud key once: `upload_image apiKey=...` saves it to `~/.gizmo/roblox-api-key`. The owner is the Studio user unless a group id is passed. A key pasted in chat gets stored, tested, and the user told to rotate it.
- Core export quirks, why we run our own server, and the history are in `references/openpencil-notes.md`. Read it when an export comes out cropped, the wrong size or blank.

## Canvas, pixel data only

`gizmo.Canvas` wraps `EditableImage` for genuine pixel data (heightmaps, noise, live charts). It's 1024 max, never saved with the place, and a plugin reload kills it. Nothing a player sees comes from it. `upload_image root=<ImageLabel>` uploads one with `allowSmall`.
