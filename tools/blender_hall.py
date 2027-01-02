"""Static roof-off logistics hall walls: rear (-Z) and stepped west (-X) sides.

World (x, y up, z) maps to Blender (x, -z, y). Only hall-rear and hall-west are
created; both meshes share six authored PBR materials and batch all trim.
"""

import bmesh
import bpy
from mathutils import Matrix

CLAD, BACK, STEEL, CONCRETE, GLASS, LIGHT = range(6)

FINISHES = (
    ('hall-cladding', (0.50, 0.56, 0.62), 0.14, 0.53),
    ('hall-cladding-shadow', (0.22, 0.27, 0.33), 0.22, 0.59),
    ('hall-steel', (0.085, 0.10, 0.12), 0.62, 0.40),
    ('hall-concrete', (0.19, 0.22, 0.25), 0.0, 0.88),
    ('hall-glazing', (0.028, 0.055, 0.078), 0.25, 0.14),
    ('hall-light-diffuser', (0.72, 0.80, 0.86), 0.0, 0.32),
)


def _materials():
    mats = []
    for name, rgb, metallic, roughness in FINISHES:
        mat = bpy.data.materials.new(name)
        mat.use_nodes = True
        mat.use_backface_culling = True
        mat.diffuse_color = (*rgb, 1.0)
        inputs = mat.node_tree.nodes['Principled BSDF'].inputs
        inputs['Base Color'].default_value = mat.diffuse_color
        inputs['Metallic'].default_value = metallic
        inputs['Roughness'].default_value = roughness
        if name == 'hall-light-diffuser':
            inputs['Emission Color'].default_value = (0.58, 0.70, 0.80, 1.0)
            inputs['Emission Strength'].default_value = 0.8
        mats.append(mat)
    return mats


def _make_object(name, materials, fill):
    bm = bmesh.new()

    def box(slot, x0, x1, y0, y1, z0, z1):
        matrix = Matrix.Diagonal((x1 - x0, z1 - z0, y1 - y0, 1.0))
        matrix.translation = ((x0 + x1) * 0.5, -(z0 + z1) * 0.5, (y0 + y1) * 0.5)
        verts = bmesh.ops.create_cube(bm, size=1, matrix=matrix)['verts']
        for face in {face for vert in verts for face in vert.link_faces}:
            face.material_index = slot

    fill(box)
    mesh = bpy.data.meshes.new(name)
    for mat in materials:
        mesh.materials.append(mat)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(obj)
    return obj


def _rear_column(box, cx, top):
    y0, y1 = 0.45, top - 0.45
    box(STEEL, cx - 1.2, cx + 1.2, y0, y1, -190.1, -189.68)
    box(STEEL, cx - 1.2, cx + 1.2, y0, y1, -187.92, -187.5)
    box(STEEL, cx - 0.26, cx + 0.26, y0, y1, -189.68, -187.92)
    box(STEEL, cx - 1.6, cx + 1.6, 0.0, 0.45, -190.4, -187.2)
    box(STEEL, cx - 1.45, cx + 1.45, top - 0.45, top, -190.2, -187.4)
    for dx in (-1.22, 1.22):
        for cz in (-190.02, -187.58):
            box(STEEL, cx + dx - 0.15, cx + dx + 0.15, 0.45, 0.85, cz - 0.15, cz + 0.15)


def _west_column(box, cz, top):
    y0, y1 = 0.45, top - 0.45
    box(STEEL, -206.1, -205.68, y0, y1, cz - 1.2, cz + 1.2)
    box(STEEL, -203.92, -203.5, y0, y1, cz - 1.2, cz + 1.2)
    box(STEEL, -205.68, -203.92, y0, y1, cz - 0.26, cz + 0.26)
    box(STEEL, -206.4, -203.2, 0.0, 0.45, cz - 1.6, cz + 1.6)
    box(STEEL, -206.25, -203.35, top - 0.45, top, cz - 1.45, cz + 1.45)
    for dx in (-206.02, -203.58):
        for dz in (-1.22, 1.22):
            box(STEEL, dx - 0.15, dx + 0.15, 0.45, 0.85, cz + dz - 0.15, cz + dz + 0.15)


def _fill_rear(box):
    bay = 30.0
    origin = -210.0
    door_bay = 11
    door_l, door_r = 123.6, 146.4
    open_bays = {2, 8}

    for k in range(15):
        cx = min(208.4, max(-208.4, origin + k * bay))
        _rear_column(box, cx, 95.6)

    for x0, x1 in ((origin, door_l), (door_r, 210.0)):
        box(CONCRETE, x0, x1, 0.0, 2.25, -193.7, -190.55)
        box(CONCRETE, x0, x1, 2.25, 2.45, -193.85, -190.35)
    box(CONCRETE, door_l, door_r, 0.0, 0.4, -193.4, -189.6)
    for x in (-165.0, -75.0, 15.0, 75.0):
        box(BACK, x - 0.16, x + 0.16, 0.0, 2.24, -190.57, -190.41)

    # Ribbed lower wall panels on a shadow backing; loading door bay 11.
    for i in range(14):
        bx = origin + i * bay
        if i == door_bay:
            for x0, x1, rx in ((121.25, 123.5, 122.25), (146.5, 148.75, 147.75)):
                box(BACK, x0, x1, 2.45, 33.7, -193.65, -193.0)
                box(CLAD, rx - 0.44, rx + 0.44, 2.5, 33.65, -193.0, -192.2)
            continue
        box(BACK, bx + 1.25, bx + 28.75, 2.45, 33.7, -193.65, -193.0)
        for j in range(8):
            rx = bx + 1.25 + (j + 0.5) * 27.5 / 8
            box(CLAD, rx - 0.52, rx + 0.52, 2.5, 33.65, -193.0, -192.2)

    box(STEEL, origin, 210.0, 33.7, 35.45, -193.05, -191.35)
    box(STEEL, origin, 210.0, 59.4, 60.4, -193.05, -191.35)
    box(STEEL, origin, 210.0, 82.8, 83.8, -193.05, -191.35)
    box(STEEL, origin, 210.0, 91.4, 92.15, -193.85, -190.55)

    # Smooth spandrel panels with shadow reveals between bays.
    box(BACK, origin, 210.0, 35.45, 59.4, -193.75, -193.45)
    for i in range(14):
        bx = origin + i * bay
        if i == door_bay:
            box(CLAD, bx + 1.45, 123.4, 35.5, 59.35, -193.45, -192.85)
            box(CLAD, 146.6, bx + 28.55, 35.5, 59.35, -193.45, -192.85)
            box(CLAD, 123.4, 146.6, 51.75, 59.35, -193.45, -192.85)
        else:
            box(CLAD, bx + 1.45, bx + 28.55, 35.5, 59.35, -193.45, -192.85)

    box(BACK, origin, 210.0, 83.8, 91.4, -193.75, -193.45)
    for i in range(14):
        bx = origin + i * bay
        box(CLAD, bx + 1.45, bx + 28.55, 83.85, 91.35, -193.45, -192.85)

    # Clerestory glazing with mullions and transom; bays 2 and 8 stay open.
    for i in range(14):
        bx = origin + i * bay
        x0, x1 = bx + 1.2, bx + 28.8
        m1 = x0 + (x1 - x0) / 3
        m2 = x0 + 2 * (x1 - x0) / 3
        for m in (m1, m2):
            box(STEEL, m - 0.33, m + 0.33, 60.4, 82.8, -193.05, -191.45)
        box(STEEL, x0, x1, 71.35, 71.85, -193.05, -191.55)
        if i in open_bays:
            continue
        for p0, p1 in ((bx, m1 - 0.33), (m1 + 0.33, m2 - 0.33), (m2 + 0.33, bx + bay)):
            box(GLASS, p0, p1, 60.4, 82.8, -193.55, -193.05)

    # Segmented loading door in bay 11: ten sections, vision lites and header.
    box(BACK, 123.55, 146.45, 0.4, 45.4, -192.3, -192.1)
    for k in range(10):
        cy = 0.4 + k * 4.5 + 2.25
        box(CLAD, 123.6, 146.4, cy - 2.11, cy + 2.11, -192.1, -191.2)
    for cx in (131.6, 138.4):
        for k in (7, 8):
            cy = 0.4 + k * 4.5 + 2.25
            box(GLASS, cx - 1.0, cx + 1.0, cy - 1.1, cy + 1.1, -191.22, -191.08)
    box(STEEL, 122.8, 123.6, 0.4, 45.4, -192.4, -189.0)
    box(STEEL, 146.4, 147.2, 0.4, 45.4, -192.4, -189.0)
    box(STEEL, 122.4, 147.6, 45.4, 51.6, -192.6, -188.8)
    box(BACK, 123.4, 146.6, 46.4, 50.6, -188.82, -188.58)
    box(STEEL, 134.3, 135.7, 12.2, 13.1, -191.3, -190.65)

    # Restrained strip fixtures and conduit along the visible right-hand bays.
    for cx in (135.0, 165.0, 195.0):
        box(STEEL, cx - 8.2, cx + 8.2, 55.0, 56.8, -192.85, -191.65)
        box(LIGHT, cx - 7.8, cx + 7.8, 55.28, 56.52, -191.65, -191.45)
        box(STEEL, cx - 0.2, cx + 0.2, 56.8, 57.7, -192.75, -192.35)
    box(STEEL, 124.0, 204.0, 57.7, 58.15, -192.85, -192.45)
    box(STEEL, 174.6, 176.4, 56.9, 58.6, -192.85, -191.95)


def _fill_west(box):
    bay = 29.6
    origin = -186.0
    heights = (84.0, 84.0, 79.0, 79.0, 74.0, 74.0, 68.0, 68.0, 62.0, 62.0)

    for k in range(11):
        if k == 0:
            top = heights[0]
        elif k == 10:
            top = heights[-1]
        else:
            top = max(heights[k - 1], heights[k])
        cz = min(108.4, max(-184.4, origin + k * bay))
        _west_column(box, cz, top)

    box(CONCRETE, -209.7, -206.65, 0.0, 2.25, origin, 110.0)
    box(CONCRETE, -209.85, -206.45, 2.25, 2.45, origin, 110.0)
    for z in (-97.2, -8.4, 50.8, 80.4):
        box(BACK, -206.47, -206.31, 0.0, 2.24, z - 0.16, z + 0.16)

    box(STEEL, -209.05, -207.35, 27.5, 29.2, origin, 80.4)

    # Bays 0..8 are solid with stepped parapets; bay 7 has open clerestory panes.
    for i in range(9):
        bz = origin + i * bay
        h = heights[i]

        box(BACK, -209.65, -209.0, 2.45, 27.5, bz + 1.2, bz + 28.4)
        for j in range(8):
            rz = bz + 1.2 + (j + 0.5) * 27.2 / 8
            box(CLAD, -209.0, -208.2, 2.5, 27.45, rz - 0.52, rz + 0.52)

        spandrel_top = h - 28.0
        box(BACK, -209.75, -209.45, 29.2, spandrel_top, bz, bz + bay)
        box(CLAD, -209.45, -208.85, 29.35, spandrel_top, bz + 1.45, bz + 28.15)

        opening_bot = h - 27.0
        opening_top = h - 10.0
        box(STEEL, -209.05, -207.35, opening_bot - 1.0, opening_bot, bz, bz + bay)
        box(STEEL, -209.05, -207.35, opening_top, opening_top + 1.0, bz, bz + bay)

        m1 = bz + 1.2 + 27.2 / 3
        m2 = bz + 1.2 + 54.4 / 3
        for m in (m1, m2):
            box(STEEL, -209.05, -207.45, opening_bot, opening_top, m - 0.33, m + 0.33)
        transom_y = (opening_bot + opening_top) * 0.5
        box(STEEL, -209.05, -207.55, transom_y - 0.25, transom_y + 0.25, bz + 1.2, bz + 28.4)
        if i != 7:
            for z0, z1 in ((bz, m1 - 0.33), (m1 + 0.33, m2 - 0.33), (m2 + 0.33, bz + bay)):
                box(GLASS, -209.55, -209.05, opening_bot, opening_top, z0, z1)

        box(BACK, -209.75, -209.45, h - 9.0, h - 0.7, bz, bz + bay)
        box(CLAD, -209.45, -208.85, h - 8.85, h - 0.85, bz + 1.45, bz + 28.15)
        box(STEEL, -209.85, -206.45, h - 0.7, h, bz, bz + bay)

    # The cut edge is an open portal. Tie its end post to the last enclosed
    # bay with an exposed steel header, leaving the view below it unobstructed.
    box(STEEL, -206.15, -203.45, 59.0, 59.45, 81.6, 107.2)
    box(STEEL, -205.05, -204.55, 59.45, 61.1, 81.6, 107.2)
    box(STEEL, -206.15, -203.45, 61.1, 61.55, 81.6, 107.2)

    # Wall-mounted conduit, junction boxes and strip fixtures in front bays.
    box(STEEL, -208.9, -208.45, 31.2, 31.7, -183.8, 80.4)
    for zc in (-23.2, 6.4, 36.0):
        box(STEEL, -208.9, -207.95, 30.2, 32.7, zc - 1.1, zc + 1.1)
        box(BACK, -207.95, -207.75, 30.4, 32.5, zc - 0.9, zc + 0.9)
        box(STEEL, -208.6, -208.25, 32.7, 36.5, zc - 0.18, zc + 0.18)
        box(STEEL, -208.85, -207.55, 36.5, 38.4, zc - 7.0, zc + 7.0)
        box(LIGHT, -207.55, -207.35, 36.85, 38.05, zc - 6.5, zc + 6.5)

    # Distribution board on bay 8 with surface conduit up to the main run.
    box(STEEL, -208.2, -207.1, 10.0, 20.5, 61.6, 69.6)
    box(BACK, -207.1, -206.9, 10.4, 20.1, 62.0, 69.2)
    box(STEEL, -206.9, -206.65, 14.5, 16.0, 68.0, 68.4)
    box(STEEL, -208.15, -207.75, 20.5, 31.2, 64.58, 65.02)
    box(STEEL, -208.85, -207.75, 31.15, 31.65, 64.58, 65.02)


def build_hall():
    materials = _materials()
    rear = _make_object('hall-rear', materials, _fill_rear)
    west = _make_object('hall-west', materials, _fill_west)
    return rear, west
