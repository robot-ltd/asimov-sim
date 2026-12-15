"""Build ROBOT LTD's Android.AI AP-1 visual rig from parametric parts (Python + NumPy).

All dimensions here are millimetres in pelvis coordinates, X forward, Z up.
The GLB uses metres and a Y-up root. Joint ranges are radians.
"""
import json
import struct
from math import cos, pi, radians, sin, sqrt
from pathlib import Path

import numpy as np

DEST = Path(__file__).resolve().parents[1] / 'public/assets/android/model.glb'
X, Y, Z = [1, 0, 0], [0, 1, 0], [0, 0, 1]
# Neutral finishes throughout, including reflections in the camera lenses.
SHELL, RIM, EDGE = 'f6f6f6', 'd7d7d7', '888888'
JOINT, RUBBER, BLACK, GLASS, LENS = '383838', '232323', '101010', '070707', '303030'
ANKLE_HEIGHT = 80  # Floor to pitch joint, also used in the MuJoCo shoe offsets.
LEG_LINK = 215  # Equal hip-to-knee and knee-to-ankle pivot distances.
PELVIS_HEIGHT = 87.1 + 2 * LEG_LINK + ANKLE_HEIGHT
TORSO_HEIGHT = 287  # Waist pivot to neck yaw axis.
SIDES = [('left', 1), ('right', -1)]


class Link:
    def __init__(self, name, parent=None, pos=(0, 0, 0), axis=None, limits=None):
        self.node = dict(name=name, translation=[v / 1000 for v in pos])
        self.children = []
        self.parts = {}
        if parent:
            parent.children.append(self)
            self.node['extras'] = dict(robot_joint=dict(
                type='revolute', axis=axis, lower=limits[0], upper=limits[1]))
        else:
            self.node['extras'] = dict(open_robots=dict(
                kind='humanoid', title='Android.AI AP-1', id='android', manufacturer='ROBOT LTD'))
            self.node['rotation'] = [-sqrt(.5), 0, 0, sqrt(.5)]

    def skin(self, colour, pos, rings, axis=Z, power=2, segments=24):
        """Loft elliptical or rounded rectangular sections along a principal axis.

        Each section specifies axial offset, two radii and optional centre offsets.
        Use unit tangents for smooth shading even across narrow bevels.
        """
        theta = np.arange(segments) * (2 * pi / segments)
        circle = np.stack([np.cos(theta), np.sin(theta)], axis=1)
        section = np.sign(circle) * np.abs(circle) ** (2 / power)
        grid = np.empty((len(rings), segments, 3))
        for i, (z, a, b, *offset) in enumerate(rings):
            grid[i, :, :2] = section * (a, b) + (offset or (0, 0))
            grid[i, :, 2] = z
        grid = np.roll(grid, (axis.index(1) + 1) % 3, axis=2) + pos

        def unit(v):
            return v / np.linalg.norm(v, axis=-1, keepdims=True)

        around = unit(np.roll(grid, -1, axis=1) - grid)
        along = unit(np.diff(grid, axis=0))
        normal = unit(np.cross(around + np.roll(around, 1, axis=1),
                               along[[0, *range(len(along))]] + along[[*range(len(along)), -1]]))
        vertices = grid.reshape(-1, 3)
        normals = normal.reshape(-1, 3)
        start = np.arange(len(vertices)).reshape(-1, segments)
        end = np.roll(start, -1, axis=1)
        a, b = start[:-1].ravel(), end[:-1].ravel()
        faces = [np.column_stack((a, b, b + segments)), np.column_stack((a, b + segments, a + segments))]
        for side, direction in [(0, -1), (-1, 1)]:
            base = len(vertices)
            vertices = np.vstack([vertices, grid[side]])
            normals = np.vstack([normals, np.tile(np.array(axis) * direction, (segments, 1))])
            cap = base + np.arange(1, segments - 1)
            faces.append(np.column_stack((np.full_like(cap, base), cap, cap + 1))[:, ::direction])
        self.add(colour, vertices, normals, np.vstack(faces))

    def add(self, colour, vertices, normals, faces):
        s = np.array(list(bytes.fromhex(colour))) / 255
        rgb = np.where(s <= .04045, s / 12.92, ((s + .055) / 1.055)**2.4)
        material = 1 if colour in (GLASS, LENS) else 0
        self.parts.setdefault(material, []).append((vertices / 1000, normals,
                                                   np.tile(rgb, (len(vertices), 1)), faces))

    def pad(self, colour, pos, size, bevel, power=3.5, axis=Z, segments=20):
        """Rounded housing. Size is the full span along world-local x, y, z."""
        a, b, h = np.roll(np.array(size) / 2, -(axis.index(1) + 1))
        r = min(bevel, a * .96, b * .96, h * .96)
        rings = []
        for sign in [-1, 1]:
            for t in ([pi/2, pi/4, 0] if sign < 0 else [0, pi/4, pi/2]):
                inset = r * (1 - cos(t))
                rings.append((sign * (h - r + r * sin(t)), a - inset, b - inset))
        self.skin(colour, pos, rings, axis, power, segments)

    def disc(self, colour, pos, radius, length, axis=Z, bevel=1, segments=24):
        size = [radius * 2] * 3
        size[axis.index(1)] = length
        self.pad(colour, pos, size, bevel, 2, axis, segments)

    def hub(self, pos, side, radius, width, cap=RUBBER):
        """Cross-axis joint with a recessed end plate on its outer side."""
        x, y, z = pos
        self.disc(SHELL, pos, radius, width, Y, 7, 36)
        for colour, scale, depth in [(BLACK, .91, 0), (cap, .865, 2.5)]:
            self.disc(colour, (x, y + side * (width / 2 + depth), z),
                      radius * scale, 4, Y, 1.8, 36)


def build_leg(pelvis, side, sign):
    # Pivots and axes follow the walking model. The thigh encloses the pitch drive.
    yaw = Link(side+'_hip_yaw_joint', pelvis, (0, sign*43.75, -87.1), Z, (-.43, .43))
    yaw.disc(JOINT, (0, 0, 37), 39, 93, bevel=8)
    roll = Link(side+'_hip_roll_joint', yaw, (19.734, 0, 0), X, (-.43, .43))
    roll.pad(RUBBER, (-10, sign*24, 0), (84, 106, 85), 24, 2.2)
    roll.disc(BLACK, (0, sign*12, 0), 48, 14, Y, 5)
    hip = Link(side+'_hip_pitch_joint', roll, (0, sign*57.68, 0), Y, (-1.57, 1.57))
    # Anchor the lower end of each shell to its distal joint so the hinge
    # clearance stays constant as the straight section gets longer.
    end = -LEG_LINK
    hip.skin(SHELL, (0, 0, 0), [
        (end+53, 23, 20), (end+56, 34, 31), (end+62, 42, 39), (end+73, 48, 44),
        (end+90, 51, 47), (-35, 55, 50), (-7, 54, 49), (11, 50, 46),
        (25, 43, 40), (35, 32, 30), (41, 18, 17), (43, 6, 6)], power=2.35, segments=36)
    hip.disc(RIM, (0, sign*48, -11), 25, 5, Y, 2)
    hip.disc(SHELL, (0, sign*50, -11), 22, 3, Y, 1.4)
    hip.disc(RUBBER, (0, 0, end+55), 27, 10, bevel=3)
    hip.disc(JOINT, (0, 0, end+33), 21, 58, bevel=2)

    knee = Link(side+'_knee_joint', hip, (0, 0, end), Y, (-.26, 2.05))
    knee.hub((0, 0, 0), sign, 44, 83, RIM)
    knee.disc(RUBBER, (0, 0, -42), 26, 20, bevel=4)
    knee.skin(SHELL, (0, 0, 0), [
        (end+35, 33, 32), (end+39, 42, 39), (end+48, 45, 42), (end+70, 46, 42, -1, 0),
        (-65, 40, 37, -4, 0), (-55, 38, 35, -3, 0), (-49, 34, 31, -2, 0),
        (-47, 28, 26)], power=2.25, segments=32)
    knee.disc(JOINT, (0, 0, end+28), 30, 44, bevel=3)
    ankle = Link(side+'_ankle_pitch_joint', knee, (0, 0, end), Y, (-.87, .52))
    ankle.hub((0, 0, 0), sign, 41, 76)
    # Rounded toe and heel with a black tread. The pitch drive nests in the instep.
    sole = (25, 0, -ANKLE_HEIGHT)
    ankle.skin(RUBBER, sole, [(0, 85, 40), (2, 87.5, 42.5), (14, 87.5, 42.5),
                              (16, 86, 41)], power=3.8, segments=40)
    ankle.skin(SHELL, sole, [
        (15, 86, 41), (17, 87.5, 42.5), (30, 87, 42), (35, 85, 41),
        (38, 80, 39, -3, 0), (40, 60, 36, -19, 0), (53, 52, 36, -26, 0),
        (74, 41, 34, -25, 0)], power=3.7, segments=40)
    ankle.pad(BLACK, (78, 0, 38-ANKLE_HEIGHT), (54, 62, 7), 3, 3)


def build_arm(torso, side, sign):
    pitch = Link(side+'_shoulder_pitch_joint', torso, (0, sign*118, TORSO_HEIGHT-42), Y, (-2.8, 1.5))
    pitch.disc(JOINT, (0, -sign*16, 0), 31, 48, Y, 8)
    pitch.disc(BLACK, (0, -sign*15, 0), 34, 13, Y, 5)
    roll = Link(side+'_shoulder_roll_joint', pitch, (0, sign*30, 0), X,
                (-.35, 2.6) if sign > 0 else (-2.6, .35))
    # Cant the arms out eight degrees so the grippers clear the raised thighs.
    roll.node['rotation'] = [sign * sin(radians(4)), 0, 0, cos(radians(4))]
    roll.disc(SHELL, (0, 0, 0), 40, 92, X, 10, 40)
    roll.disc(BLACK, (45, 0, 0), 36, 8, X, 3, 36)
    roll.disc(RUBBER, (49, 0, 0), 33, 5, X, 2, 36)
    roll.disc(JOINT, (0, 0, -35), 32, 32, bevel=3)
    yaw = Link(side+'_shoulder_yaw_joint', roll, (0, 0, -48), Z, (-2.35, 2.35))
    yaw.skin(SHELL, (0, 0, 0), [
        (-77, 31, 31), (-75, 37, 36), (-71, 39, 38), (-4, 36, 35),
        (5, 34, 33), (9, 29, 28)], power=2.3, segments=32)
    yaw.disc(BLACK, (0, 0, -77), 35, 7, bevel=2)
    yaw.skin(SHELL, (0, 0, 0), [(-142, 34, 34), (-121, 42, 39), (-88, 39, 37),
                                (-81, 36, 35), (-79, 32, 31)], power=2.25)
    elbow = Link(side+'_elbow_pitch_joint', yaw, (0, 0, -150), Y, (-2.25, .24))
    # Gentle elbow bend and outward cant leave space for the gripper at rest.
    elbow.node['rotation'] = [0, sin(radians(-9)), 0, cos(radians(-9))]
    elbow.hub((0, 0, 0), sign, 42, 78)
    elbow.disc(JOINT, (0, 0, -44), 25, 36)
    elbow.skin(SHELL, (0, 0, 0), [
        (-106, 30, 30), (-104, 35, 35), (-98, 37, 37),
        (-60, 37, 37), (-54, 34, 34), (-51, 28, 28)], power=2.2)
    swivel = Link(side+'_wrist_roll_joint', elbow, (0, 0, -107), Z, (-pi, pi))
    swivel.node['rotation'] = [0, 0, sign * sin(radians(15)), cos(radians(15))]
    swivel.disc(BLACK, (0, 0, 0), 33, 6)
    swivel.skin(SHELL, (0, 0, 0), [(-63, 25, 22), (-49, 29, 24), (-13, 36, 35),
                                   (-5, 36, 35), (-2, 32, 32)], power=2.3)
    wrist = Link(side+'_wrist_pitch_joint', swivel, (0, 0, -65), Y, (-1.2, 1.2))
    wrist.hub((0, 0, 0), sign, 24, 53)
    wrist.pad(SHELL, (0, 0, -21), (66, 52, 36), 12, 2.3)
    # Curved opposing jaws with flat rubber pads on their inner faces.
    jaw = Link(side+'_gripper_joint', wrist, (25, 0, -27), Y, (0, .42))
    for link, direction, origin in [(wrist, -1, (-25, 0, -27)), (jaw, 1, (0, 0, 0))]:
        link.skin(SHELL, origin, [
            (-81, 5, 12, -direction*5, 0), (-75, 10, 19), (-55, 14, 24, direction*6, 0),
            (-34, 16, 26, direction*6, 0), (-18, 16, 26, direction*3, 0),
            (-6, 14, 24), (4, 9, 21)], power=2.35)
        link.pad(BLACK, (origin[0]-direction*11, 0, origin[2]-49), (12, 43, 60), 5, 2.8)
    jaw.disc(RUBBER, (0, sign*23, 0), 8, 5, Y, 2)
    jaw.disc(EDGE, (0, sign*26, 0), 3, 2, Y)


def build_head(torso):
    neck = Link('neck_yaw_joint', torso, (0, 0, TORSO_HEIGHT), Z, (-1.57, 1.57))
    neck.disc(JOINT, (0, 0, 24), 36, 57, bevel=5)
    neck.disc(BLACK, (0, 0, 12), 38, 10, bevel=2)
    neck.disc(RUBBER, (0, 0, 36), 39, 16, bevel=4)
    head = Link('neck_pitch_joint', neck, (0, 0, 1070-PELVIS_HEIGHT-58-TORSO_HEIGHT-75), Y, (-.62, .8))
    # Oval sections sweep back from the face. Lift the underside towards the
    # tail to keep it clear of the collar when the head tilts up.
    eye_z = 75 - 54  # Keep the crown 75 mm above the pitch pivot.
    centre = (0, 0, eye_z)
    head.skin(SHELL, centre, [
        (-94, 6, 3, 0, 8), (-93, 20, 10, 0, 8), (-90, 35, 18, 0, 8),
        (-85, 48, 25, 0, 8), (-78, 60, 31, 0, 8), (-69, 72, 36, 0, 7),
        (-58, 83, 41, 0, 5.5), (-45, 93, 46, 0, 3.5), (-31, 101, 50, 0, 1.5),
        (-16, 106, 53), (0, 108, 54), (12, 108, 53), (23, 106, 51),
        (32, 102, 48), (39, 97, 45), (44, 92, 42), (47, 87, 38)],
        X, 2.08, 80)
    # The seal follows the shell into a shallow domed faceplate.
    head.skin(BLACK, centre, [
        (45, 88, 39), (47, 89, 40), (49, 88, 39), (51, 84, 36),
        (52, 80, 33)], X, 2.08, 80)
    head.skin(SHELL, centre, [
        (50, 79, 32), (52, 82, 34), (54, 80, 33), (56, 74, 31),
        (57, 63, 27), (58, 44, 19), (58.5, 20, 9)], X, 2.08, 80)
    for _, s in SIDES:
        # Flush black camera rings, optical glass and small white catchlights.
        for colour, x, r, depth in [(RIM, 57.5, 17, 4), (RUBBER, 59, 15.5, 3),
                                    (BLACK, 60.5, 13, 2), (LENS, 61.5, 11, 2),
                                    (GLASS, 62.5, 8, 1.5)]:
            head.disc(colour, (x, s*44, eye_z), r, depth, X, 1, 40)
        head.disc(SHELL, (63.5, s*44-3, eye_z+4), 2.4, .8, X, .3)
        head.disc(RIM, (8, s*104, eye_z), 21, 12, Y, 3, 40)
        head.disc(SHELL, (8, s*110, eye_z), 18, 4, Y, 1.8, 40)
        for i in range(-2, 3):
            head.pad(RUBBER, (8+i*4.5, s*112, eye_z), (2, 1.6, 22-3*i*i), .7, axis=Y, segments=12)


def chest_badge(torso):
    """Trace the supplied Android A as three tangent arcs, in the icon's 400-unit grid."""
    torso.pad(BLACK, (75, 0, 195), (15, 60, 60), 6, 3.7, X, 40)
    # Positive Y is to the viewer's right. Wind the front surface towards +X.
    centres = [(78, -67.5, -90), (0, 67.5, 30), (-78, -67.5, 150)]
    strip = np.array([(82.6, .165*(y + r*cos(t)), 195 + .165*(z + r*sin(t)))
                      for y, z, start in centres
                      for t in np.linspace(radians(start), radians(start+120), 17)
                      for r in (25, 45)])
    faces = (np.arange(0, len(strip), 2)[:, None] + [0, 1, 3, 0, 3, 2]) % len(strip)
    torso.add(SHELL, strip, np.tile(X, (len(strip), 1)), faces.reshape(-1, 3))


def build_robot():
    pelvis = Link('android_pelvis', pos=(0, PELVIS_HEIGHT, 0))
    pelvis.skin(SHELL, (0, 0, 0), [
        (-99, 41, 46), (-93, 57, 58), (-73, 70, 68), (-42, 77, 82),
        (-13, 78, 95), (2, 74, 94), (13, 63, 81), (15, 56, 72)], power=2.4, segments=40)
    pelvis.disc(RUBBER, (0, 0, 24), 65, 40, bevel=7)
    for side, s in SIDES:
        build_leg(pelvis, side, s)

    torso = Link('waist_pitch_joint', pelvis, (0, 0, 58), Y, (-.38, 1.05))
    torso.disc(JOINT, (0, 0, 0), 44, 118, Y, 12)
    shell = [
        (-4, 48, 56), (-1, 59, 66), (9, 67, 74), (26, 71, 80),
        (68, 75, 85), (138, 80, 91), (199, 80, 94), (226, 78, 93),
        (248, 74, 89), (266, 68, 82), (279, 58, 71), (284, 48, 60)]
    torso.skin(SHELL, (0, 0, 0), shell, power=2.7, segments=64)
    # Follow the curve of the lower shell with a bank of narrow air intakes.
    heights, depths, widths = zip(*shell)
    for i in range(-8, 9):
        y = 6 * i
        top = 103 - .75 * i**2
        slots = []
        for z, r in [(27, .4), (28, 1.4), (min(68, top-2), 1.4), (top-1, 1.4), (top, .4)]:
            depth = np.interp(z, heights, depths)
            width = np.interp(z, heights, widths)
            x = depth * (1 - abs(y / width)**2.7)**(1/2.7)
            slots.append((z, r, r, x-.8, y))
        torso.skin(EDGE, (0, 0, 0), slots, segments=12)
    torso.pad(BLACK, (0, 0, TORSO_HEIGHT-4), (102, 128, 14), 6, 2.3)
    # Recessed rear battery pack, grab handle and ventilation slots.
    torso.pad(RUBBER, (-68, 0, 138), (52, 152, 220), 20, 3, X, 40)
    torso.pad(RIM, (-87, 0, 130), (30, 138, 196), 14, 3, X, 40)
    torso.pad(SHELL, (-100, 0, 132), (12, 124, 168), 5, 3, X, 32)
    torso.pad(BLACK, (-104, 0, 173), (7, 96, 24), 3, axis=X)
    for i in range(5):
        torso.pad(JOINT, (-105, 0, 70+7*i), (4, 76, 3.5), 1.5, axis=X)
    chest_badge(torso)
    for side, s in SIDES:
        build_arm(torso, side, s)
    build_head(torso)
    return pelvis


def save(root):
    """Batch each link by surface finish and embed all data in a single GLB."""
    data = bytearray()
    scene = dict(asset=dict(version='2.0', generator='ROBOT LTD / Android.AI AP-1'), scene=0,
                 scenes=[dict(nodes=[0])], nodes=[], meshes=[], bufferViews=[], accessors=[],
                 materials=[dict(name=name, pbrMetallicRoughness=dict(metallicFactor=metal,
                                                                      roughnessFactor=rough))
                            for name, metal, rough in [('Ceramic', .09, .54), ('Optics', .23, .2)]])

    def accessor(values, index=False):
        assert np.all(np.isfinite(values))
        if index:
            assert values.max() < 65535
        array = values.astype('<u2' if index else '<f4')
        meta = dict(bufferView=len(scene['bufferViews']), count=len(array),
                    componentType=5123 if index else 5126, type='SCALAR' if index else 'VEC3')
        if not index:
            meta.update(min=array.min(axis=0).tolist(), max=array.max(axis=0).tolist())
        scene['bufferViews'].append(dict(buffer=0, byteOffset=len(data), byteLength=array.nbytes,
                                         target=34963 if index else 34962))
        data.extend(array.tobytes())
        data.extend(b'\0' * (-len(data) % 4))
        scene['accessors'].append(meta)
        return len(scene['accessors']) - 1

    def emit(link):
        node = link.node
        idx = len(scene['nodes'])
        scene['nodes'].append(node)
        if link.parts:
            primitives = []
            for mat, parts in link.parts.items():
                vertices, normals, colours, indices = zip(*parts)
                offsets = np.cumsum([0] + [len(v) for v in vertices[:-1]])
                triangles = np.vstack([f+i for i, f in zip(offsets, indices)])
                attrs = dict(POSITION=accessor(np.vstack(vertices)), NORMAL=accessor(np.vstack(normals)),
                             COLOR_0=accessor(np.vstack(colours)))
                primitives.append(dict(attributes=attrs, indices=accessor(triangles.ravel(), True), material=mat))
            node['mesh'] = len(scene['meshes'])
            scene['meshes'].append(dict(primitives=primitives))
        if link.children:
            node['children'] = [emit(child) for child in link.children]
        return idx

    emit(root)
    assert len(scene['nodes']) == 28
    scene['buffers'] = [dict(byteLength=len(data))]
    header = json.dumps(scene, separators=(',', ':'), allow_nan=False).encode()
    header += b' ' * (-len(header) % 4)
    DEST.parent.mkdir(exist_ok=True)
    DEST.write_bytes(struct.pack('<4sIII4s', b'glTF', 2, 28+len(header)+len(data), len(header), b'JSON')
                     + header + struct.pack('<I4s', len(data), b'BIN\0') + data)


if __name__ == '__main__':
    save(build_robot())
