"""Static low mesh fencing, outside the example rack and cabinet footprints."""

from math import ceil

import bmesh
import bpy
from mathutils import Matrix, Vector


def build_guards():
    # One mesh, three material slots. World (X, height, Z) -> Blender (X, -Z, height).
    mesh = bpy.data.meshes.new('safety-guards')
    bm = bmesh.new()

    def finish(name, rgb, metallic, roughness):
        mat = bpy.data.materials.new(name)
        mat.use_nodes = True
        mat.use_backface_culling = True
        mat.diffuse_color = (*rgb, 1)
        inputs = mat.node_tree.nodes['Principled BSDF'].inputs
        inputs['Base Color'].default_value = mat.diffuse_color
        inputs['Metallic'].default_value = metallic
        inputs['Roughness'].default_value = roughness
        mesh.materials.append(mat)
        return len(mesh.materials) - 1

    yellow = finish('guard-safety-yellow', (0.64, 0.36, 0.035), 0.14, 0.52)
    steel = finish('guard-steel', (0.17, 0.25, 0.34), 0.56, 0.42)
    wire = finish('guard-wire-mesh', (0.016, 0.028, 0.042), 0.34, 0.62)

    def box(material, point, y, width, depth, height):
        matrix = Matrix.Diagonal((width, depth, height, 1))
        matrix.translation = (point.x, -point.y, y)
        verts = bmesh.ops.create_cube(bm, size=1, matrix=matrix)['verts']
        for face in {f for v in verts for f in v.link_faces}:
            face.material_index = material

    def run(start, end):
        delta = end - start
        count = ceil(delta.length / 44)
        span = delta.length / count
        # Runs are axis-aligned; terminate rails flush with the 1.1-wide posts.
        def bar(mat, center, y, length, depth, height):
            w, d = (length, depth) if delta.x else (depth, length)
            box(mat, center, y, w, d, height)

        for i in range(count):
            a = start.lerp(end, i / count)
            b = start.lerp(end, (i + 1) / count)
            middle = (a + b) / 2
            for y in (1.1, 12.15):
                bar(steel, middle, y, span - 1.1, 0.5, 0.55)
            for y in (3.5, 5.6, 7.7, 9.8):
                bar(wire, middle, y, span - 1.1, 0.16, 0.24)
            cells = round(span / 4.8)
            for k in range(1, cells):
                bar(wire, a.lerp(b, k / cells), 6.6, 0.22, 0.18, 10.55)
            if i:
                post(a)

    def post(p):
        box(steel, p, 0.17, 1.9, 1.9, 0.3)
        box(yellow, p, 6.76, 1.1, 1.1, 12.88)

    # U-shaped sections keep rack aisles, RGV tracks and cabinet fronts open.
    for left, right, rear, front in [(-202, 133.4, -185.2, 16.5),
                                     (156.6, 202, -152.6, -124.2),
                                     (156.6, 202, -87.6, -59.2)]:
        corners = [Vector(p) for p in [(left, front), (left, rear), (right, rear), (right, front)]]
        for p in corners:
            post(p)
        for a, b in zip(corners, corners[1:]):
            run(a, b)

    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(mesh.name, mesh)
    bpy.context.scene.collection.objects.link(obj)
    return obj
