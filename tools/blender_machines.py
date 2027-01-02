"""Blender 4.5 LTS: make models, or make models BLEND_SOURCE=edited.blend.

Edit a copy of bin/machines.generated.blend. Retain machine IDs,
-fork/-extension/-load/-belt pivots and machine-accent. Bake after editing;
never bake the alarm colors.
"""

import math
from pathlib import Path
import sys

import bmesh
import bpy
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree

sys.path.insert(0, str(Path(__file__).resolve().parent))
from blender_guards import build_guards
from blender_hall import build_hall


MOVABLE_SUFFIXES = ('-fork', '-extension', '-load', '-belt')


# Dielectric powder coat, exposed steel and matte nonmetals should not mirror
# the studio sky equally. Values are linear RGB, metallic, roughness.
FINISHES = {
    'painted-blue-steel': ((0.064, 0.21, 0.39), 0.13, 0.32),
    'deep-blue-steel': ((0.034, 0.075, 0.135), 0.22, 0.42),
    'galvanized-steel': ((0.52, 0.61, 0.68), 0.67, 0.39),
    'machined-steel': ((0.82, 0.87, 0.91), 0.88, 0.24),
    'cast-iron': ((0.038, 0.052, 0.068), 0.54, 0.59),
    'safety-yellow': ((0.92, 0.52, 0.044), 0.09, 0.41),
    'pallet-wood': ((0.41, 0.237, 0.118), 0, 0.79),
    'rubber': ((0.018, 0.022, 0.029), 0, 0.86),
}


def apply_finishes():
    for name, (rgb, metallic, roughness) in FINISHES.items():
        mat = bpy.data.materials[name]
        mat.diffuse_color = (*rgb, 1)
        inputs = next(n for n in mat.node_tree.nodes if n.type == 'BSDF_PRINCIPLED').inputs
        inputs['Base Color'].default_value = mat.diffuse_color
        inputs['Metallic'].default_value = metallic
        inputs['Roughness'].default_value = roughness


def service_platform(parent, width, height, center, opening):
    """Grated rear maintenance deck with toe boards and a ladder opening."""
    bm = bmesh.new()
    steel, paint, rail = range(3)

    def box(slot, x, y, z, w, d, h):
        matrix = Matrix.Diagonal((w, d, h, 1))
        matrix.translation = (x, y, z)
        vs = bmesh.ops.create_cube(bm, size=1, matrix=matrix)['verts']
        for face in {f for v in vs for f in v.link_faces}:
            face.material_index = slot

    # Blender Z up, +Y toward the back of the frame. Coordinates are relative
    # to the local machine origin, independent of crane travel or fork height.
    half = width / 2
    for y in (-3, 3):
        box(paint, 0, y, -0.48, width, 0.6, 1.1)
    for x in (-half + 1, half - 1):
        box(paint, x, -1.4, -1, 1, 10, 1.2)
    steps = round(width / 1.5)
    for i in range(steps):
        box(steel, width * ((i + 0.5) / steps - 0.5), 0, 0.16, 0.94, 6.6, 0.3)
    for x0, x1 in ((-half, opening - 2.5), (opening + 2.5, half)):
        span = x1 - x0
        if span <= 0:
            continue
        count = math.ceil(span / 15)
        for i in range(count + 1):
            box(rail, x0 + span * i / count, 3, 4.6, 0.47, 0.47, 9.2)
        for z in (4.7, 9.2):
            box(rail, (x0 + x1) / 2, 3, z, span, 0.45, 0.46)
        box(paint, (x0 + x1) / 2, 3, 0.9, span, 0.35, 1.25)
    bmesh.ops.bevel(bm, geom=list(bm.edges), offset=0.075, segments=1, affect='EDGES', material=-1)
    mesh = bpy.data.meshes.new(parent.name + '-walkway')
    for name in ('galvanized-steel', 'deep-blue-steel', 'safety-yellow'):
        mesh.materials.append(bpy.data.materials[name])
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(mesh.name, mesh)
    bpy.context.scene.collection.objects.link(obj)
    obj.parent = parent
    obj.location = (0, center, height)


# Deterministic equal-area sample directions. Compute short-range occlusion in
# Blender, not per frame in WebGL. COLOR_0 multiplies the authored base color.
RAYS = []
for i in range(24):
    z = (i + 0.5) / 12 - 1
    radius = math.sqrt(1 - z*z)
    angle = i * math.pi * (3 - math.sqrt(5))
    RAYS.append(Vector((radius * math.cos(angle), radius * math.sin(angle), z)))


def bake_contacts(parts):
    positions, faces = [], []
    for obj in parts:
        offset = len(positions)
        positions.extend(obj.matrix_world @ v.co for v in obj.data.vertices)
        faces.extend(tuple(offset + i for i in p.vertices) for p in obj.data.polygons)
    if not faces:
        return
    tree = BVHTree.FromPolygons(positions, faces)
    for obj in parts:
        mesh = obj.data
        # Shared beacons/bollards must not carry shadows from one instance to another.
        if mesh.users > 1 or any(m.name in ('machine-accent', 'hmi-glass') for m in mesh.materials):
            continue
        layer = mesh.color_attributes.get('Contact') or mesh.color_attributes.new(
            name='Contact', type='FLOAT_COLOR', domain='POINT')
        normal_matrix = obj.matrix_world.to_3x3().inverted().transposed()
        for vert, sample in zip(mesh.vertices, layer.data):
            normal = (normal_matrix @ vert.normal).normalized()
            origin = obj.matrix_world @ vert.co + normal * 0.025
            weight = blocked = 0.0
            for ray in RAYS:
                cosine = normal.dot(ray)
                if cosine <= 0:
                    continue
                weight += cosine
                distance = tree.ray_cast(origin, ray, 5.0)[3]
                if distance is not None:
                    blocked += cosine * (1 - distance / 5.0)
            value = 1 - 0.52 * blocked / weight if weight else 1
            sample.color = (value, value, value, 1)


def own_meshes(node):
    """Mesh objects owned by this rigid group, excluding nested movable groups."""
    parts = []

    def walk(obj):
        if obj.type == 'MESH':
            parts.append(obj)
        for child in obj.children:
            if child.name.endswith(MOVABLE_SUFFIXES):
                continue
            walk(child)

    walk(node)
    return parts


def bake_machine(root):
    # Bake each rigid group independently so moving forks, extensions, cargo
    # and belts do not shadow adjacent static or sibling parts at rest.
    if root.name.endswith('-belt'):
        return
    bake_contacts(own_meshes(root))
    for child in root.children:
        if child.name.endswith(MOVABLE_SUFFIXES):
            bake_machine(child)


def main(source, output):
    # Blender 4.5's glTF add-on reads the logging threshold from debug_value.
    bpy.app.debug_value = 1  # warnings and errors
    if source.suffix == '.blend':
        bpy.ops.wm.open_mainfile(filepath=str(source), load_ui=False, use_scripts=False)
    else:
        bpy.ops.wm.read_factory_settings(use_empty=True)
        bpy.ops.import_scene.gltf(filepath=str(source))
        apply_finishes()
        for i in range(1, 5):
            service_platform(bpy.data.objects[f'STC-0{i}'], 25, 90, 10.8, 0)
        service_platform(bpy.data.objects['GTR-01'], 132, 38, 11.6, 63.5)
        build_guards()
        build_hall()
        bpy.context.preferences.filepaths.save_version = 0
        bpy.ops.wm.save_as_mainfile(filepath=str(output.with_suffix('.generated.blend')), compress=True)

    bpy.context.view_layer.update()
    for root in bpy.context.scene.objects:
        if root.parent or root.name == 'safety-guards':
            continue
        if root.name in ('hall-rear', 'hall-west'):
            bake_contacts([root])
            continue
        # Bake each movable group in isolation instead of at the rest pose.
        bake_machine(root)

    result = bpy.ops.export_scene.gltf(
        filepath=str(output), export_format='GLB', export_yup=True, export_animations=False,
        export_extras=True, export_apply=True,
        export_vertex_color='NAME', export_vertex_color_name='Contact', export_all_vertex_colors=False)
    if 'FINISHED' not in result:
        raise RuntimeError('Blender GLB export failed')
    print(f'{output}: {output.stat().st_size / 1048576:.2f} MiB')


if __name__ == '__main__':
    main(*(Path(arg).resolve() for arg in sys.argv[sys.argv.index('--') + 1:]))
