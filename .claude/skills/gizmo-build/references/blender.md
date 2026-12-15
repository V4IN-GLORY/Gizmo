# Meshes with Blender

Optional. Use it only when `GIZMO_BLENDER` or `~/.gizmo/blender-path` is set, and only for shapes `Loft.luau` handles badly, such as bevelled solids, cut-outs and sculpted forms.

Write one Python script for a batch of objects, since starting Blender is the slow part. From the Gizmo clone:

```bash
node server/scripts/mesh.mjs path/to/batch.py
```

- `bpy` is ready and the scene is empty. 1 unit is 1 stud, Z is up, and each object's base sits at the origin.
- Each object becomes one MeshPart with one material. Name it `Prop/Piece`. Pieces of a prop land in one Model, pivoted at the origin.
- Set the look with `obj["material"] = "Metal"` (a Roblox material name) and `obj["color"] = "58,60,66"`.
- Modifiers, curves and smooth shading carry over. Bevel hard edges, use `shade_smooth_by_angle`, and give curved outlines enough points to look round up close.
- Keep triangles in line with size on screen: hundreds for small things, a few thousand for a centrepiece. 20,000 is the limit per mesh.

The results go to `ServerStorage.GizmoMeshes.<Prop>`. Clone them into the build and place them with `PivotTo`. Running the script again updates the copies already placed.

After reopening a place, `node server/scripts/mesh.mjs --restore [batch name]` brings the previews back. Upload them the same way as any other mesh, in the main skill.
