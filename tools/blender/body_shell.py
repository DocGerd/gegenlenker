"""THW truck body shell for the Gegenlenker mirrors (issue #133).

Run inside Blender with runpy.run_path(<this file>, init_globals={...}):
  PARAMS_PATH  path of tools/blender/params/<id>.body.json
  PARAMS_JSON  the same JSON as text; wins over PARAMS_PATH (for hosts that cannot read the path)
  OUT_PATH     where the raw .glb is written
  EXPECTED_SHA256  optional {"scriptSha256": ..., "commonSha256": ..., "lampCommonSha256": ...}; the run aborts on a mismatch

One vertex-coloured mesh, "body", in the sim body frame (blender_common.py). Livery is colours only: no
lettering, emblems or maker logos. Kinds: "tipper" (three-way tipper body: low drop sides with
horizontal profiles, a centre stake, latches and hinge lugs, a taller headboard, a tailgate hung from a top hinge bar with a red contour, on a
black subframe over black mudguards; an aluminium box and a tank on the chassis), "box" (a closed full-width box body with corner posts, aluminium roller shutters along both sides that carry the white side stripe level with the
cab's, and recessed rear doors with a red contour, over white half wings; a tank,
battery box and spare wheel on the chassis) and "tarp" (flatbed with drop sides under a boxy tarpaulin that sags between its bows, a strap
and buckle at each hem hook, a laced and strapped rear flap over a tailgate on hinges with latches,
rear corner posts with warning stripes, white half wings over single tyres; a tank, battery box and
spare wheel on the chassis).
`rearTyres` gives the tyres each mudguard covers. Every kind hangs side underrun guards (two aluminium rails on black
stays) under its floor: ahead of the rear arch up to the kit at the body's side, and behind the mudflap.

The shell stays inside the procedural body's footprint and out of the bands the procedural detail
owns: the yellow side marking and amber markers at the floor height, and the lamps on the rear face.
The marking and the detail's lamps (`mounts`, src/render/lamp-layout.ts) need a face of the shell to
sit on.

Tested Blender version: 5.3.0 (bpy.app.version_string is printed and recorded in the manifest).
"""

import math
import os
import runpy

HERE = os.path.dirname(__file__)
COMMON_FILE = os.path.join(HERE, "blender_common.py")
LAMP_FILE = os.path.join(HERE, "lamp_common.py")
COMMON = runpy.run_path(COMMON_FILE)
LAMP = runpy.run_path(LAMP_FILE)
Shape = COMMON["Shape"]
srgb = COMMON["srgb_to_linear"]

EPS = 1e-6
# tipper
RIM = 0.06  # every wall carries a raised rim
PROFILES = (0.14, 0.29)  # horizontal profiles on the drop sides, above the floor
PROFILE = (0.05, 0.035)  # their height and how far they stand proud
STRIPE_LINE = (0.03, 0.02)  # thin line and gap at the stripe's foot, as on the cab
CONTOUR = 0.06  # red rear contour on the tailgate (ECE R48 asks at least 50 mm)
POST = (0.12, 0.06)  # corner posts: length along the wall, and how far they stand proud
FLOOR_PLATE = 0.04
SIDE_RAIL = 0.06  # black rail under the floor edge, carrying the side marking
CROSS = (0.08, 0.07, 0.6)  # subframe crossmembers: width, depth and pitch
LAMP_BRACKET = 0.1  # depth of the rear brackets the tail lamps sit on
GATE_SET = 0.04  # the tailgate stands this far ahead of the rear face, room for its lock levers
GATE_GAP = 0.015  # seam between the tailgate and the corner posts
HINGE = (0.035, 0.03)  # hinge bar radius, and its height above the rim
LEVER = (0.03, 0.36)  # lock lever rod width and length
GUARD_CLEARANCE = (0.04, 0.09)  # rear mudguard: inner and outer radius beyond the tyre
GUARD_ANGLES = (25, 155)
GUARD_MARGIN = 0.03  # past the tyres on either side
LATCH = (0.03, 0.18, 0.05)  # drop-side latch levers beside the posts: width, length, how far they stand proud
LUG = (0.08, 0.07, 0.045, 0.9)  # drop-side hinge lugs: width, height, how far they stand proud, pitch
# side underrun guards
SIDE_GUARD_RAILS = ((0.5, 0.6), (0.8, 0.9))  # the two rails, above the ground (UN R73: lower edge at most 550 mm)
SIDE_GUARD_RAIL = (0.03, 0.005)  # rail thickness, and how far its face stays inside the body's side
SIDE_GUARD_STAY = (0.05, 0.04, 1.2)  # stays: length, depth, greatest pitch
SIDE_GUARD_MIN = 0.3  # a shorter run gets no guard
SIDE_GUARD_ARCH = 0.06  # ahead of the rear mudguard
SIDE_GUARD_FLAP = 0.25  # behind the rear tyre, clear of the procedural mudflap
SIDE_GUARD_KIT = 0.05  # short of the kit at the body's side
# box
BOX_DOOR_SET = 0.04  # the rear doors are recessed this far behind the rear posts
BOX_SEAM = (0.02, 0.01)  # shut line width, and how far it stands proud
SHUTTER_BAY = 1.35  # roller shutters: nominal bay width
SHUTTER_PANEL = (0.15, 0.12)  # fixed panel at each end of the side, and between two bays
SHUTTER_SILL = (0.06, 0.05)  # above the floor, and the bottom bar's height
SHUTTER_HEAD = (0.04, 0.03)  # below the roof seam, and the header's height
SLAT = (0.07, 0.01, 0.022)  # slat pitch; how far its top and bottom edges stand proud
SHUTTER_GUIDE = (0.03, 0.028)  # guide rail width; how far it, the header and the bottom bar stand proud
SHUTTER_GRIP = (0.3, 0.02, 0.04)  # grip on the bottom bar: length, height, how far it stands proud
BOX_LOCK = (0.025, 0.9)  # rear lock rod width, length
# tarp
DROP_HEIGHT = 0.5  # drop sides
DROP_THICKNESS = 0.05
TARP_TOP = 2.75
TARP_SHOULDER = 0.06  # height of the tarp's rounded-off edge
TARP_INSET = 0.04  # tarp half width is the body's less this
TARP_CROWN = 0.06  # the roof is this much narrower than the walls
DROP_STRIPE = (0.15, 0.3)  # white stripe on the drop sides: height, top below the drop sides' top
STAKE = 0.1  # the middle stake splits the stripe
HEM = 0.05  # dark hem along the tarp's foot
HOOK = (0.03, 0.45, 0.08)  # hem hooks: width, pitch, reach down over the drop side
LACING = (0.04, 0.12)  # rope lacing at the tarp's front edges: dash height and pitch
POST_TARP = (0.1, 0.1)  # rear corner posts: depth, width
POST_BELOW_TOP = 0.3  # posts stop under the stalk lamps at the rear top corners
WARNING = 0.1  # red and white warning stripes on the posts, measured upright
BOW_PITCH = 0.8
BOW_SAG = 0.015  # between the bows the tarp sags in this far; at a bow it has the full section
BOW_RAMP = 0.1  # from a bow's full section down to the sag
BOW_PLATEAU = (0.02, 0.04, 0.14)  # full-section half width at a bow; at the rear end; at the front, under the work lamps
STRAP = (0.035, 0.16, 0.006)  # hem straps: width, rise above the hem, thickness
BUCKLE = (0.055, 0.04, 0.014)  # width, height, how far it stands off the tarp
FLAP_INSET = 0.06  # the rear flap's edges stay this far inboard of the corner posts
FLAP_STRAPS = 0.5  # rear flap straps, either side of the centreline
HINGES = (0.0, 0.75)  # tailgate hinges, either side of the centreline


def mirror(side, a, b):
    """Lateral range (a, b) measured outward from the centreline, on the side +1 (left) or -1."""
    return (a, b) if side > 0 else (-b, -a)


def floor(p, shape, hues):
    hw = p["width"] / 2
    shape.box((p["rearX"], p["bodyFront"]), (-hw, hw), (p["frameTop"], p["floorTop"]), hues["body"])


def subframe(p, shape, hues):
    """Thin floor plate on a black subframe; the rails under its edges carry the side marking."""
    hw, rear, front = p["width"] / 2, p["rearX"], p["bodyFront"]
    black = hues["black"]
    plate_z = p["floorTop"] - FLOOR_PLATE
    shape.box((rear, front), (-hw, hw), (plate_z, p["floorTop"]), hues["body"])
    rail = p["rail"]
    for side in (-1, 1):
        shape.box((rear, front), mirror(side, hw - SIDE_RAIL, hw), (p["marking"]["zLow"] - 0.01, plate_z), black)
        reach = mirror(side, rail["halfGap"] - rail["width"] / 2 - 0.02, rail["halfGap"] + rail["width"] / 2 + 0.02)
        shape.box((rear + LAMP_BRACKET, front), reach, (p["frameTop"], plate_z), black)
        lamp = p["tailLamp"]
        inner = hw - lamp["inset"] - lamp["width"] - 0.03
        shape.box((rear, rear + LAMP_BRACKET), mirror(side, inner, hw - SIDE_RAIL), (p["frameTop"], plate_z), black)
    width, depth, pitch = CROSS
    span = front - rear - 2 * LAMP_BRACKET - width
    count = max(2, round(span / pitch) + 1)
    for i in range(count):
        x = rear + LAMP_BRACKET + span * i / (count - 1)
        shape.box((x, x + width), (-hw + SIDE_RAIL, hw - SIDE_RAIL), (plate_z - depth, plate_z), black)


def mudguards(p, shape, colour, outer=None):
    """Mudguards over the rear tyres of each side, as wide as the tyres; `outer` widens them out to it."""
    radius = p["wheelRadius"]
    tyres = p["rearTyres"]
    reach = max(abs(o) for o in tyres["offsets"]) + tyres["width"] / 2 + GUARD_MARGIN
    centre = p["rearTrack"] / 2
    for side in (-1, 1):
        shape.arch(
            (p["rearAxleX"], radius),
            (radius + GUARD_CLEARANCE[0], radius + GUARD_CLEARANCE[1]),
            GUARD_ANGLES,
            mirror(side, centre - reach, max(centre + reach, outer or 0)),
            colour,
        )


def cylinder_x(shape, x, y, z, radius, colour, segments=12):
    shape.tube((x[0], y, z), (x[1], y, z), radius, colour, segments)


def chassis_kit(p, shape, hues):
    """Kit hung off the chassis rails between the axles, inside the body's width. Returns, per side,
    where the kit standing at the body's side begins: the side guard stops short of it."""
    hw = p["width"] / 2
    silver, black = hues["silver"], hues["black"]
    rail = p["rail"]["halfGap"] + p["rail"]["width"] / 2
    if p["kind"] == "tipper":
        # an aluminium tool box on the left with a lid seam, a tank with black straps on the right
        box_x = (p["bodyFront"] - 0.85, p["bodyFront"] - 0.1)
        shape.box(box_x, (rail + 0.07, hw - 0.05), (0.5, 1.05), silver)
        for z in (0.68, 0.86):
            shape.box((box_x[0] + 0.04, box_x[1] - 0.04), (hw - 0.05, hw - 0.03), (z, z + 0.015), black)
        tank_x = (p["bodyFront"] - 1.35, p["bodyFront"] - 0.2)
        cylinder_x(shape, tank_x, -(rail + 0.32), 0.78, 0.27, silver)
        for x in (tank_x[0] + 0.15, tank_x[1] - 0.2):
            shape.box((x, x + 0.05), (-(rail + 0.6), -(rail + 0.04)), (0.5, 1.06), black)
        return {1: box_x[0]}
    # tarp and box: a silver tank and a black battery box on the left, a spare wheel on the right
    front = p["bodyFront"]
    cylinder_x(shape, (front - 0.85, front - 0.05), rail + 0.3, 0.75, 0.24, silver)
    shape.box((front - 1.35, front - 0.95), (rail + 0.05, hw - 0.15), (0.55, 1.0), black)
    radius = p["wheelRadius"] - 0.02
    x = front - 0.65
    y = (hw - 0.03, hw - 0.03 - p["rearTyres"]["width"])
    shape.tube((x, -y[1], radius + 0.12), (x, -y[0], radius + 0.12), radius, black, 12)
    shape.tube((x, -y[0] - 0.01, radius + 0.12), (x, -y[0], radius + 0.12), radius * 0.62, black, 12)
    shape.tube((x, -y[0] - 0.02, radius + 0.12), (x, -y[0] - 0.01, radius + 0.12), 0.08, silver)
    return {-1: x - radius}


def side_guards(p, shape, hues, kit):
    """Side underrun guards under the floor: two aluminium rails on black stays, inside the body's width."""
    hw, radius = p["width"] / 2, p["wheelRadius"]
    thick, inset = SIDE_GUARD_RAIL
    length, depth, pitch = SIDE_GUARD_STAY
    arch = (radius + GUARD_CLEARANCE[1]) * math.cos(math.radians(GUARD_ANGLES[0]))
    # stays hang from the tipper's side rail, else from the floor
    top = p["marking"]["zLow"] - 0.01 if p["kind"] == "tipper" else p["frameTop"]
    face = hw - inset
    for side in (-1, 1):
        runs = (
            (p["rearX"] + LAMP_BRACKET + 0.1, p["rearAxleX"] - radius - SIDE_GUARD_FLAP),
            (p["rearAxleX"] + arch + SIDE_GUARD_ARCH, min(p["bodyFront"], kit.get(side, math.inf)) - SIDE_GUARD_KIT),
        )
        for x0, x1 in runs:
            if x1 - x0 < SIDE_GUARD_MIN:
                continue
            for z in SIDE_GUARD_RAILS:
                shape.box((x0, x1), mirror(side, face - thick, face), z, hues["silver"])
            count = max(2, math.ceil((x1 - x0 - 0.2 - length) / pitch) + 1)
            for i in range(count):
                x = x0 + 0.1 + (x1 - x0 - 0.2 - length) * i / (count - 1)
                shape.box((x, x + length), mirror(side, face - thick - depth, face - thick), (SIDE_GUARD_RAILS[0][0], top), hues["black"])


def box_body(p, shape, hues):
    hw, relief = p["width"] / 2, p["relief"]
    rear, front = p["rearX"], p["bodyFront"]
    b = p["box"]
    z0, top = p["floorTop"], b["top"]
    body, black, silver, red = hues["body"], hues["black"], hues["silver"], hues["red"]
    post_len, post_proud = POST
    stripe = tuple(b["stripe"])
    if not (z0 < stripe[0] < stripe[1] < top):
        raise ValueError("the stripe does not fit on the box")
    face = rear + BOX_DOOR_SET
    shape.box((face, front), (-hw, hw), (z0, top), body)
    side_x = (rear + post_len, front - post_len)
    seam, seam_proud = BOX_SEAM
    for side in (-1, 1):
        for x in (rear, front - post_len):
            shape.box((x, x + post_len), mirror(side, hw - post_len, hw + post_proud), (z0, top), body)
        shape.box(side_x, mirror(side, hw, hw + seam_proud), (top - 0.12, top - 0.12 + seam), black)
        shutters(shape, side, hw, side_x, (z0, top - 0.12), stripe, relief, hues)
    # the beam over the rear opening, and the doors set back between the posts
    shape.box((rear, rear + post_len), (-hw, hw), (top - 0.12, top), body)
    lo, hi = z0 + 0.04, top - 0.12 - 0.04
    edge_y = hw - post_len - 0.02
    shape.box((face - seam_proud, face), (-seam / 2, seam / 2), (lo, hi), black)
    for hinge in (-1, 1):
        shape.box((face - seam_proud, face), mirror(hinge, edge_y - 0.04, edge_y), (lo, hi), black)
    rod_w, rod_l = BOX_LOCK
    for y in (-0.3, 0.3):
        shape.box((face - 0.02, face), (y - rod_w / 2, y + rod_w / 2), (z0 + 0.3, z0 + 0.3 + rod_l), silver)
    for side in (-1, 1):
        shape.box((face - 0.01, face), mirror(side, edge_y - 0.12 - CONTOUR, edge_y - 0.12), (lo + CONTOUR, hi - 0.1), red)
    shape.box((face - 0.01, face), (-edge_y + 0.12, edge_y - 0.12), (lo, lo + CONTOUR), red)


def shutters(shape, side, hw, x, z, stripe, relief, hues):
    """Aluminium roller shutters in bays along one side, each between guide rails under a header, with
    a bottom bar and its grip. The slats tilt like lamellae, and those level with the stripe are
    white; the fixed panels between the bays carry the stripe itself."""
    end, between = SHUTTER_PANEL
    span = x[1] - x[0] - 2 * end
    bays = max(1, round(span / SHUTTER_BAY))
    width = (span - (bays - 1) * between) / bays
    pitch, near, far = SLAT
    guide, proud = SHUTTER_GUIDE
    sill, bar = SHUTTER_SILL
    below, head = SHUTTER_HEAD
    down = int((stripe[0] - (z[0] + sill + bar)) / pitch + EPS)
    up = int((z[1] - below - head - stripe[0]) / pitch + EPS)
    if width < 4 * guide or down < 1 or up < 1:
        raise ValueError("the roller shutters do not fit the box")
    if abs((stripe[1] - stripe[0]) / pitch - round((stripe[1] - stripe[0]) / pitch)) > 1e-6:
        raise ValueError("the stripe is not a whole number of slats")
    line, gap = STRIPE_LINE
    lo, hi = stripe[0] - down * pitch, stripe[0] + up * pitch
    edges = [x[0]]
    for i in range(bays):
        x0 = x[0] + end + i * (width + between)
        edges += [x0, x0 + width]
        for xg in (x0, x0 + width - guide):
            shape.box((xg, xg + guide), mirror(side, hw, hw + proud), (lo - bar, hi + head), hues["black"])
        inner = (x0 + guide, x0 + width - guide)
        shape.box(inner, mirror(side, hw, hw + proud), (hi, hi + head), hues["black"])
        shape.box(inner, mirror(side, hw, hw + proud), (lo - bar, lo), hues["black"])
        grip_l, grip_h, grip_proud = SHUTTER_GRIP
        mid = (inner[0] + inner[1]) / 2
        grip_z = lo - bar / 2 - grip_h / 2
        shape.box((mid - grip_l / 2, mid + grip_l / 2), mirror(side, hw + proud, hw + grip_proud), (grip_z, grip_z + grip_h), hues["silver"])
        for k in range(-down, up):
            z0, z1 = stripe[0] + k * pitch, stripe[0] + (k + 1) * pitch
            colour = hues["white"] if z0 > stripe[0] - EPS and z1 < stripe[1] + EPS else hues["silver"]
            y0, y1 = side * (hw + near), side * (hw + far)
            add_face(shape, [(inner[0], y1, z0), (inner[1], y1, z0), (inner[1], y0, z1), (inner[0], y0, z1)], colour, (0.0, side, 0.0))
            add_face(shape, [(inner[0], y0, z0), (inner[1], y0, z0), (inner[1], y1, z0), (inner[0], y1, z0)], colour, (0.0, 0.0, -1.0))
    edges.append(x[1])
    for a, b in zip(edges[::2], edges[1::2]):
        shape.box((a, b), mirror(side, hw, hw + relief), (stripe[0], stripe[0] + line), hues["white"])
        shape.box((a, b), mirror(side, hw, hw + relief), (stripe[0] + line + gap, stripe[1]), hues["white"])


def tipper(p, shape, hues):
    hw, wall = p["width"] / 2, p["wallThickness"]
    rear, front = p["rearX"], p["bodyFront"]
    t = p["tipper"]
    z0, top = p["floorTop"], t["wallTop"]
    body, white, black = hues["body"], hues["white"], hues["black"]
    post_len, post_proud = POST
    inner = hw - post_len
    side_x = (rear + post_len, front - post_len)
    stripe = tuple(t["stripe"])
    if not (z0 < stripe[0] < stripe[1] < top):
        raise ValueError("the stripe does not fit on the drop sides")
    for side in (-1, 1):
        shape.box(side_x, mirror(side, hw - wall, hw), (z0, top), body)
        shape.box(side_x, mirror(side, hw - wall - 0.02, hw + 0.04), (top, top + RIM), body)
        for x in (rear, front - post_len):
            shape.box((x, x + post_len), mirror(side, inner, hw + post_proud), (z0, top + RIM), body)
        line, gap = STRIPE_LINE
        shape.box(side_x, mirror(side, hw, hw + p["relief"]), (stripe[0], stripe[0] + line), white)
        shape.box(side_x, mirror(side, hw, hw + p["relief"]), (stripe[0] + line + gap, stripe[1]), white)
        height, proud = PROFILE
        for z in PROFILES:
            if z0 + z + height > stripe[0] - 0.03:
                raise ValueError("a profile runs into the stripe")
            shape.box(side_x, mirror(side, hw, hw + proud), (z0 + z, z0 + z + height), body)
        mid = (side_x[0] + side_x[1]) / 2
        shape.box((mid - STAKE / 2, mid + STAKE / 2), mirror(side, hw, hw + post_proud), (z0, top + RIM), body)
        latch_w, latch_l, latch_proud = LATCH
        for x in (side_x[0] + 0.02, mid - STAKE / 2 - 0.02 - latch_w, mid + STAKE / 2 + 0.02, side_x[1] - 0.02 - latch_w):
            shape.box((x, x + latch_w), mirror(side, hw, hw + latch_proud), (top - 0.02 - latch_l, top - 0.02), black)
        lug_w, lug_h, lug_proud, lug_pitch = LUG
        for a, b in ((side_x[0], mid - STAKE / 2), (mid + STAKE / 2, side_x[1])):
            count = max(2, round((b - a) / lug_pitch) + 1)
            for i in range(count):
                x = a + 0.15 + (b - a - 0.3 - lug_w) * i / (count - 1)
                shape.box((x, x + lug_w), mirror(side, hw, hw + lug_proud), (z0, z0 + lug_h), black)
    headboard(p, shape, body)
    tailgate(p, shape, body, black, hues["red"])


def headboard(p, shape, body):
    """The cab guard: full width, taller than the drop sides, stiffened on its rear face."""
    hw, wall = p["width"] / 2, p["wallThickness"]
    front = p["bodyFront"]
    t = p["tipper"]
    z0, top, head = p["floorTop"], t["wallTop"], t["headboardTop"]
    back = front - wall
    shape.box((back, front), (-hw, hw), (z0, head), body)
    shape.box((back - 0.03, front), (-hw - 0.02, hw + 0.02), (head, head + RIM), body)
    for zb in (top + RIM + 0.1, (top + RIM + head) / 2 + 0.05):
        shape.box((back - 0.03, back), (-hw + POST[0], hw - POST[0]), (zb, zb + 0.04), body)
    for y in (-0.6, 0.0, 0.6):
        shape.box((back - 0.03, back), (y - 0.04, y + 0.04), (top + RIM, head), body)


def tailgate(p, shape, body, black, red):
    """A separate gate between the rear corner posts, hung from a black hinge bar, with lock levers and
    a red contour along its foot and up its outer edges."""
    hw, wall = p["width"] / 2, p["wallThickness"]
    rear = p["rearX"]
    t = p["tipper"]
    z0, top = p["floorTop"], t["wallTop"]
    edge = hw - POST[0] - GATE_GAP
    face = rear + GATE_SET
    shape.box((face, face + wall), (-edge, edge), (z0 + 0.01, top), body)
    for zb in (z0 + 0.18, (z0 + top) / 2 + 0.05):
        shape.box((face - 0.02, face), (-edge + 0.12, edge - 0.12), (zb, zb + 0.04), body)
    radius, rise = HINGE
    bar_z = top + RIM + rise
    bar_x = face + wall / 2
    shape.tube((bar_x, -hw + 0.04, bar_z), (bar_x, hw - 0.04, bar_z), radius, black)
    for y in (-edge + 0.15, 0.0, edge - 0.15):
        shape.box((bar_x - 0.02, bar_x + 0.02), (y - 0.03, y + 0.03), (top - 0.12, bar_z), black)
    rod, length = LEVER
    for side in (-1, 1):
        shape.box((face - 0.03, face), mirror(side, edge - 0.1 - rod, edge - 0.1), (z0 + 0.05, z0 + 0.05 + length), black)
        shape.box((rear, face), mirror(side, edge - 0.34, edge - 0.08), (z0 + length - 0.02, z0 + length + 0.02), black)
        shape.box((face - 0.01, face), mirror(side, edge - 0.04 - CONTOUR, edge - 0.04), (z0 + 0.04 + CONTOUR, top - 0.04), red)
    shape.box((face - 0.01, face), (-edge + 0.04, edge - 0.04), (z0 + 0.04, z0 + 0.04 + CONTOUR), red)


def tarp(p, shape, hues):
    hw, relief = p["width"] / 2, p["relief"]
    rear, front = p["rearX"], p["bodyFront"]
    z0 = p["floorTop"]
    deck = z0 + DROP_HEIGHT
    body, white, black = hues["body"], hues["white"], hues["black"]
    depth, width = POST_TARP
    post_x = (rear + 0.01, rear + 0.01 + depth)
    post_top = TARP_TOP - POST_BELOW_TOP
    for side in (-1, 1):
        shape.box((post_x[1], front), mirror(side, hw - DROP_THICKNESS, hw), (z0, deck), body)
        shape.box(post_x, mirror(side, hw - width, hw), (z0, post_top), body)
        warning_stripes(shape, rear, side, (hw - width, hw), (z0, post_top), hues)
    shape.box((front - 0.1, front), (-hw, hw), (z0, deck), body)
    shape.box((post_x[0], post_x[0] + 0.05), (-hw + width, hw - width), (z0, deck), body)
    wt = hw - TARP_INSET
    z1 = TARP_TOP - TARP_SHOULDER
    full = [
        (-wt, deck),
        (wt, deck),
        (wt, z1),
        (wt - TARP_CROWN, TARP_TOP),
        (-wt + TARP_CROWN, TARP_TOP),
        (-wt, z1),
    ]
    # the sagging tarp between the bows; the bows stand out of it to the full section
    section = offset_section(full, -BOW_SAG)
    shape.prism(section, rear + 0.02, front, body, frame="yz")
    mid = (post_x[1] + front) / 2
    half = (front - post_x[1]) / 2
    n = max(1, round(half / BOW_PITCH))
    bows = [(rear + 0.02, BOW_PLATEAU[1])]
    bows += [(mid + half * k / n, BOW_PLATEAU[0]) for k in range(1 - n, n)]
    bows += [(front, BOW_PLATEAU[2])]
    reaches = [(max(rear + 0.02, x - w - BOW_RAMP), min(front, x + w + BOW_RAMP)) for x, w in bows]
    if any(a[1] > b[0] for a, b in zip(reaches, reaches[1:])):
        raise ValueError("the tarp bows overlap")
    for bow in bows:
        bow_hoop(shape, full, bow, (rear + 0.02, front), body)

    def skin(x):
        return max([-BOW_SAG] + [bow_offset(x, b)[0] for b in bows])

    stripe_top = deck - DROP_STRIPE[1]
    stripe_z = (stripe_top - DROP_STRIPE[0], stripe_top)
    hook_w, pitch, reach = HOOK
    dash, step = LACING
    strap_w, rise, thick = STRAP
    buckle_w, buckle_h, buckle_off = BUCKLE
    for side in (-1, 1):
        outer = mirror(side, hw, hw + relief)
        shape.box((post_x[1] + 0.05, mid - STAKE / 2), outer, stripe_z, white)
        shape.box((mid + STAKE / 2, front - 0.05), outer, stripe_z, white)
        shape.box((mid - STAKE / 2, mid + STAKE / 2), outer, (z0, deck), body)
        shape.box((post_x[1], front), mirror(side, wt - BOW_SAG, wt + relief), (deck, deck + HEM), black)
        count = int((front - post_x[1] - 0.2) / pitch)
        for i in range(count + 1):
            x = post_x[1] + 0.1 + (front - post_x[1] - 0.2) * i / count
            if abs(x - mid) < STAKE:
                continue
            shape.box((x - hook_w / 2, x + hook_w / 2), mirror(side, hw, hw + relief / 2), (deck - reach, deck), black)
            # a strap from the hook up over the hem onto the tarp, with its buckle
            shape.box((x - strap_w / 2, x + strap_w / 2), mirror(side, wt + relief, wt + relief + thick), (deck, deck + HEM), black)
            face = wt + skin(x)
            top = deck + HEM
            shape.box((x - strap_w / 2, x + strap_w / 2), mirror(side, face - thick, face + thick), (top, top + rise), black)
            lift = top + 0.03
            shape.box((x - buckle_w / 2, x + buckle_w / 2), mirror(side, face - thick, face + buckle_off), (lift, lift + buckle_h), black)
        z = deck + HEM + step / 2
        while z + dash < z1 - 0.02:
            shape.box((front - 0.06, front - 0.02), mirror(side, wt, wt + relief), (z, z + dash), black)
            z += step
    rear_flap(p, shape, hues, (z1, deck))
    tailgate_hardware(p, shape, black)


def offset_section(poly, offset):
    """The section with every edge but its foot (the first, along the deck) moved out by `offset`."""
    normals = [edge_normal(poly[k], poly[(k + 1) % len(poly)]) for k in range(len(poly))]
    shifts = [0.0] + [offset] * (len(poly) - 1)
    out = []
    for k, (y, z) in enumerate(poly):
        (a, b), (c, d) = normals[k - 1], normals[k]
        r0 = a * y + b * z + shifts[k - 1]
        r1 = c * y + d * z + shifts[k]
        det = a * d - b * c
        out.append(((r0 * d - b * r1) / det, (a * r1 - r0 * c) / det))
    return out


def edge_normal(p, q):
    """Outward unit normal of the edge p -> q of a counter-clockwise (y, z) polygon."""
    dy, dz = q[0] - p[0], q[1] - p[1]
    length = (dy * dy + dz * dz) ** 0.5
    return (dz / length, -dy / length)


def bow_offset(x, bow):
    """The tarp's offset from its full section at x near a bow (0 on the bow, -BOW_SAG beyond its ramp), and its slope."""
    centre, plateau = bow
    u = (abs(x - centre) - plateau) / BOW_RAMP
    if u <= 0:
        return 0.0, 0.0
    if u >= 1:
        return -BOW_SAG, 0.0
    sign = 1 if x > centre else -1
    return -BOW_SAG * (1 - math.cos(math.pi * u)) / 2, -sign * BOW_SAG * math.pi / (2 * BOW_RAMP) * math.sin(math.pi * u)


def bow_hoop(shape, full, bow, ends, colour):
    """The tarp lifted over one bow, from the sagging tarp up to the full section and back; smooth
    normals across x so the ridge shades round. Where the hoop ends at the tarp's end it gets a rim
    face from the full section down to the sag. The foot along the deck stays hidden and is not drawn."""
    centre, plateau = bow
    lo, hi = max(ends[0], centre - plateau - BOW_RAMP), min(ends[1], centre + plateau + BOW_RAMP)
    ramp = [plateau + BOW_RAMP * i / 4 for i in range(5)]
    xs = sorted({round(min(hi, max(lo, centre + s * r)), 9) for r in ramp for s in (-1, 1)})
    stations = [(x, *bow_offset(x, bow)) for x in xs]
    normals = [edge_normal(full[k], full[(k + 1) % len(full)]) for k in range(len(full))]
    for (xa, ga, sa), (xb, gb, sb) in zip(stations, stations[1:]):
        pa, pb = offset_section(full, ga), offset_section(full, gb)
        for k in range(1, len(full)):
            j = (k + 1) % len(full)
            ny, nz = normals[k]
            corners = [(xa, *pa[k]), (xa, *pa[j]), (xb, *pb[j]), (xb, *pb[k])]
            na, nb = unit((-sa, ny, nz)), unit((-sb, ny, nz))
            add_face(shape, corners, colour, (0.0, ny, nz), [na, na, nb, nb])
    sag = offset_section(full, -BOW_SAG)
    for x, want in ((ends[0], -1.0), (ends[1], 1.0)):
        if abs(x - (lo if want < 0 else hi)) > EPS:
            continue
        for k in range(1, len(full)):
            j = (k + 1) % len(full)
            add_face(shape, [(x, *full[k]), (x, *full[j]), (x, *sag[j]), (x, *sag[k])], colour, (want, 0.0, 0.0))


def unit(v):
    length = math.sqrt(sum(c * c for c in v))
    return tuple(c / length for c in v)


def add_face(shape, corners, colour, outward, normals=None):
    """One planar convex face, wound to face `outward`; custom corner normals must lean the same way."""
    n = [0.0, 0.0, 0.0]
    for i, a in enumerate(corners):
        b = corners[(i + 1) % len(corners)]
        n[0] += (a[1] - b[1]) * (a[2] + b[2])
        n[1] += (a[2] - b[2]) * (a[0] + b[0])
        n[2] += (a[0] - b[0]) * (a[1] + b[1])
    if sum(p * q for p, q in zip(n, outward)) < 0:
        corners = corners[::-1]
        normals = None if normals is None else normals[::-1]
        n = [-c for c in n]
    if normals is not None and any(sum(p * q for p, q in zip(n, c)) <= 0 for c in normals):
        raise ValueError("a tarp normal leans against its face")
    shape.add(corners, [tuple(range(len(corners)))], colour, None if normals is None else [normals])


def rear_flap(p, shape, hues, z):
    """The tarp's rear flap between the corner posts: a dark hem, zigzag lacing down both edges and two
    straps with buckles down onto the tailgate. Everything stays within the 20 mm the tarp is set
    forward of the rear face."""
    hw, rear = p["width"] / 2, p["rearX"]
    body, black = hues["body"], hues["black"]
    z1, deck = z
    edge = hw - POST_TARP[1] - FLAP_INSET
    bottom, top = deck + 0.01, z1 - 0.06
    shape.box((rear + 0.012, rear + 0.02), (-edge, edge), (bottom, top), body)
    shape.box((rear + 0.008, rear + 0.012), (-edge, edge), (bottom, bottom + HEM), black)
    dash, step = LACING
    for side in (-1, 1):
        inner, outer = edge - 0.03, edge + 0.02
        zc, k = bottom + HEM + 0.02, 0
        while zc + step / 2 + dash < top - 0.02:
            a, b = (inner, outer) if k % 2 == 0 else (outer, inner)
            poly = [(side * a, zc), (side * b, zc + step / 2), (side * b, zc + step / 2 + dash), (side * a, zc + dash)]
            shape.prism(poly, rear + 0.007, rear + 0.012, black, frame="yz")
            zc += step / 2
            k += 1
        y = side * FLAP_STRAPS
        strap_w = STRAP[0]
        shape.box((rear + 0.008, rear + 0.012), (y - strap_w / 2, y + strap_w / 2), (bottom + HEM, deck + 0.45), black)
        shape.box((rear + 0.005, rear + 0.01), (y - strap_w / 2, y + strap_w / 2), (deck - 0.14, bottom), black)
        shape.box((rear + 0.004, rear + 0.012), (y - BUCKLE[0] / 2, y + BUCKLE[0] / 2), (deck + 0.12, deck + 0.12 + BUCKLE[1]), black)
        shape.box((rear + 0.003, rear + 0.01), (y - 0.04, y + 0.04), (deck - 0.17, deck - 0.13), black)


def tailgate_hardware(p, shape, black):
    """Hinges along the tailgate's foot and a latch at each top corner, on its rear face."""
    hw, rear = p["width"] / 2, p["rearX"]
    z0 = p["floorTop"]
    deck = z0 + DROP_HEIGHT
    for y in sorted({side * h for h in HINGES for side in (-1, 1)}):
        shape.box((rear + 0.004, rear + 0.01), (y - 0.04, y + 0.04), (z0 + 0.015, z0 + 0.14), black)
        shape.box((rear, rear + 0.01), (y - 0.05, y + 0.05), (z0, z0 + 0.03), black)
    edge = hw - POST_TARP[1]
    for side in (-1, 1):
        shape.box((rear + 0.004, rear + 0.01), mirror(side, edge - 0.14, edge - 0.04), (deck - 0.14, deck - 0.05), black)
        shape.box((rear, rear + 0.004), mirror(side, edge - 0.13, edge - 0.05), (deck - 0.11, deck - 0.09), black)


def warning_stripes(shape, rear, side, y, z, hues):
    """Red and white stripes on a rear corner post's rear face, sloping down to the outside."""
    (y0, y1), (z0, z1) = (y if side > 0 else (-y[1], -y[0])), z
    rect = [(y0, z0), (y1, z0), (y1, z1), (y0, z1)]
    # bands of z + side * y, so the stripes fall towards the body's side
    lo = z0 + min(side * y0, side * y1)
    hi = z1 + max(side * y0, side * y1)
    k = 0
    c = lo
    while c < hi:
        poly = clip(clip(rect, lambda u, v: v + side * u - c), lambda u, v: c + WARNING - (v + side * u))
        if len(poly) >= 3:
            shape.prism(poly, rear, rear + 0.01, hues["red"] if k % 2 == 0 else hues["white"], frame="yz")
        c += WARNING
        k += 1


def clip(poly, f):
    """The part of a convex polygon where f(u, v) >= 0."""
    out = []
    for i, a in enumerate(poly):
        b = poly[(i + 1) % len(poly)]
        fa, fb = f(*a), f(*b)
        if fa >= 0:
            out.append(a)
        if (fa >= 0) != (fb >= 0):
            t = fa / (fa - fb)
            out.append((a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t))
    unique = []
    for q in out:
        if not unique or abs(q[0] - unique[-1][0]) + abs(q[1] - unique[-1][1]) > 1e-6:
            unique.append(q)
    if len(unique) > 1 and abs(unique[0][0] - unique[-1][0]) + abs(unique[0][1] - unique[-1][1]) <= 1e-6:
        unique.pop()
    return unique


def covered(intervals, lo, hi):
    """Whether the union of (a, b) intervals covers lo..hi."""
    reach = lo
    for a, b in sorted(intervals):
        if a > reach + EPS:
            return False
        reach = max(reach, b)
        if reach >= hi - EPS:
            return True
    return reach >= hi - EPS


def check_bands(p, shape):
    """Nothing may share a face with what the procedural detail draws, nor leave the body; the
    side marking and the detail's lamps each keep a face to sit on."""
    hw = p["width"] / 2
    mark = p["marking"]
    lo, hi = mark["zLow"], mark["zHigh"]
    rear, front = p["rearX"], p["bodyFront"]
    for (x0, x1), (y0, y1), (z0, z1) in shape.extents():
        if x0 < rear - EPS:
            raise ValueError("a face lies behind the rear face, where the tail lamps are")
        if x1 > front + EPS:
            raise ValueError("a face reaches past the body front")
        if max(abs(y0), abs(y1)) > hw + EPS and z0 < hi + EPS and z1 > lo - EPS:
            raise ValueError("a face crosses the side marking band")
    faces = list(shape.extents())
    for side in (-1, 1):
        spans = [x for x, (y0, y1), (z0, z1) in faces if abs(y0 - side * hw) < EPS and abs(y1 - side * hw) < EPS and z0 <= lo + EPS and z1 >= hi - EPS]
        if not covered(spans, rear + mark["endMargin"], front - mark["endMargin"]):
            raise ValueError("the side marking has no face to sit on")
    LAMP["check_seated"](shape, p["mounts"])


def main():
    params = COMMON["load_params"](globals())
    if params["kind"] not in ("tipper", "tarp", "box"):
        raise ValueError("unknown body kind " + repr(params["kind"]))
    hashes = COMMON["provenance"](
        __file__, {"commonSha256": COMMON_FILE, "lampCommonSha256": LAMP_FILE}, params
    )
    COMMON["check_expected"](hashes, globals().get("EXPECTED_SHA256"))
    hues = {key: srgb(value) for key, value in sorted(params["hues"].items())}

    shape = Shape()
    if params["kind"] == "tipper":
        subframe(params, shape, hues)
        mudguards(params, shape, hues["black"])
        tipper(params, shape, hues)
    else:
        floor(params, shape, hues)
        mudguards(params, shape, hues["white"], params["width"] / 2)
        if params["kind"] == "box":
            box_body(params, shape, hues)
        else:
            tarp(params, shape, hues)
    side_guards(params, shape, hues, chassis_kit(params, shape, hues))
    check_bands(params, shape)
    return COMMON["export"](OUT_PATH, "body-shell", hashes, [("body", shape)])


RESULT = main()
