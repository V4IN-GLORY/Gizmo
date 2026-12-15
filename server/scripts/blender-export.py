# Runs inside Blender: blender -b --factory-startup --python blender-export.py -- <modeling script> <output json>
import bpy, json, sys

script_path, output_path = sys.argv[sys.argv.index("--") + 1:][:2]
bpy.ops.wm.read_factory_settings(use_empty=True)
with open(script_path, encoding="utf-8") as script:
    exec(compile(script.read(), script_path, "exec"), {"bpy": bpy, "__name__": "__main__"})

depsgraph = bpy.context.evaluated_depsgraph_get()
pieces = []
for obj in bpy.context.scene.objects:
    if obj.type not in {"MESH", "CURVE", "SURFACE", "FONT", "META"} or obj.hide_render:
        continue
    evaluated = obj.evaluated_get(depsgraph)
    mesh = evaluated.to_mesh()
    if not mesh or not mesh.polygons:
        continue
    mesh.calc_loop_triangles()
    matrix = evaluated.matrix_world
    normal_matrix = matrix.to_3x3().inverted_safe().transposed()
    flipped = matrix.determinant() < 0
    positions = [matrix @ vertex.co for vertex in mesh.vertices]
    normals, normal_ids, faces, face_normals = [], {}, [], []
    for triangle in mesh.loop_triangles:
        corners = list(zip(triangle.vertices, triangle.loops))
        if flipped:
            corners.reverse()
        for vertex_index, loop_index in corners:
            normal = (normal_matrix @ mesh.corner_normals[loop_index].vector).normalized()
            key = (round(normal.x, 2), round(normal.z, 2), round(-normal.y, 2))
            if key not in normal_ids:
                normal_ids[key] = len(normals) + 1
                normals.append(key)
            faces.append(vertex_index + 1)
            face_normals.append(normal_ids[key])
    # Blender is Z up, Roblox is Y up
    points = [(p.x, p.z, -p.y) for p in positions]
    low = [min(p[axis] for p in points) for axis in range(3)]
    high = [max(p[axis] for p in points) for axis in range(3)]
    center = [(low[axis] + high[axis]) / 2 for axis in range(3)]
    pieces.append({
        "name": obj.name,
        "material": obj.get("material", "SmoothPlastic"),
        "color": obj.get("color", "163,162,165"),
        "center": [round(c, 4) for c in center],
        "vertices": [round(p[axis] - center[axis], 4) for p in points for axis in range(3)],
        "normals": [c for normal in normals for c in normal],
        "faces": faces,
        "faceNormals": face_normals,
    })
    evaluated.to_mesh_clear()

with open(output_path, "w", encoding="utf-8") as output:
    json.dump(pieces, output)
