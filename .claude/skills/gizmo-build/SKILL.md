---
name: gizmo-build
description: Build or improve 3D scenes, maps, buildings and props in Roblox Studio with Gizmo. Structures from parts, fine details and natural shapes given real form, optional meshes, and a close-up review. Use for any environment, map, building, prop or scenery work.
---

# Building scenes

What the user specified wins over everything here.

## Where the effort goes

Sort everything in the scene into three groups before building. Judge by the role a thing plays in this scene, not by what it is called.

| group | what it is | how to build it |
|---|---|---|
| Structure | the big pieces that give the scene its shape | parts; repeated pieces may share a builder |
| Fine detail | anything small next to the structure that a player can walk up to | its own real shape, one at a time |
| Natural and flowing | anything without straight edges in real life, such as ground, water edges and plants | continuous surfaces and irregular outlines |

Structure usually comes out well. The other two are where builds look cheap, so they get more time per object, not less.

## Fine detail

- Start from the real outline: how it tapers, curves, thickens and joins. Search the web if unsure. If the silhouette alone wouldn't identify it, it isn't done.
- Never fake a curve, taper or round form with a stack, ring or pile of primitives. Use a mesh if they're allowed (below), otherwise a union or fewer, better-shaped parts.
- Thin things need thickness, hollow things need an inside, and held or hung things need whatever holds them.
- Vary copies that sit together: shape first, then size, angle and colour.

## Natural and flowing

- A slope or curve is one continuous surface. No steps, sawtooth edges or rows of overlapping blocks. Use Terrain or a mesh. With parts only, use wedges whose edges meet.
- Break up regular spacing and repeated outlines. Plants need an irregular silhouette, not clusters of plain balls.
- Where two surfaces meet, blend them: cover the seam, vary the edge, leave no gap.

## Everything

- Use one part where one would do. Repeated small pieces are only worth it when their outline is visible.
- Pieces that join must touch or overlap slightly, but never share a visible face in the same plane.
- Use real effects (particles, beams, lights) for anything that moves or glows.

## Lists first, then meshes

Fine detail should ideally be meshes, and so should natural shapes. Structure stays as parts.

Before building anything, sort the whole scene into two short lists and show them, so the user can move things between them:

- **Parts:** the structure.
- **Meshes:** every small or natural thing, named one by one. Each different shape is one mesh, however many copies it has.

If the user hasn't said whether they want meshes, ask in the same message and recommend yes. If they say no or can't answer, build the second list from parts. Then work through the lists and tick things off, so nothing small gets skipped or rushed. Skip the lists and the question for small edits. Never install anything.

**Making them:** EditableMesh in Studio. Save `references/Loft.luau` once per place with `gizmo.define({ name: "Loft", source })`, then in `run_luau` use `gizmo.lib.Loft`:

| call | for |
|---|---|
| `Lathe(name, {{radius, height}, ...}, sides)` | round things; run the outline back down the inside to make them hollow |
| `Tube(name, points, radius, sides)` | bent or tapering round things; radius can be a function of 0 to 1 |
| `Loft(name, rings, {open, crease})` | anything with a changing cross-section; `open = true` makes a continuous ground or cloth surface |
| `Ring(cframe, halfWidth, halfHeight, sides)`, `Smooth(points, steps)` | making rings and smoothing paths for the above |

- Each call returns one anchored MeshPart built in place around the origin. Set `Material` and `Color`, group the pieces in a Model, then clone it and use `PivotTo`.
- Give curved outlines enough points to look round up close. Aim for hundreds of triangles on small things and a few thousand on a centrepiece.
- Names must be unique per shape, because uploading matches copies by the `GizmoMesh` attribute.

### Previews and uploading

Until they are uploaded, meshes are previews. They are not saved with the place and may not show in a playtest. Keep the build code, since it can make them again.

Uploads are permanent and go through moderation, so show close-ups and get one explicit yes for the whole set first. Say how many there are and whose account they go on. Then upload each different mesh once from `run_luau`:

```lua
local result, id = AssetService:CreateAssetAsync(part.MeshContent.Object, Enum.AssetType.Mesh, { Name = name, CreatorId = creatorId, CreatorType = creatorType })
```

When `result` is `Enum.CreateAssetResult.Success`, make a MeshPart from `Content.fromAssetId(id)` and `ApplyMesh` it onto every MeshPart with the same `GizmoMesh` attribute, keeping each one's `Size`. Then set `RenderFidelity` to `Precise` on them, because Automatic mangles small meshes even up close, and take the close-ups again. If an upload is refused, report it. Don't retry the same mesh.

## Review

1. Run `gizmo.Scene.Lint(root)` and fix what it finds.
2. Use `capture_view` with custom cameras at eye level. Each fine detail fills most of a frame, and natural areas are seen along their length. Wide shots hide these problems.
3. Anything that looks odd is a bug: visible primitives, steps, gaps, floating pieces, copies that look pasted, textures too large for the object.
4. Rebuild a bad object instead of adding trim to it, then take the same shot again.
