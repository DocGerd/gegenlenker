"""Automatic bolt coupling for the Gegenlenker perspective views (issue #647), one asset for every truck.

Run inside Blender with runpy.run_path(<this file>, init_globals={...}):
  PARAMS_PATH  path of tools/blender/params/coupling.json
  PARAMS_JSON  the same JSON as text; wins over PARAMS_PATH (for hosts that cannot read the path)
  OUT_PATH     where the raw .glb is written
  EXPECTED_SHA256  optional {"scriptSha256": ..., "commonSha256": ..., "paramsSha256": ...}; the run aborts on a mismatch

Geometry after the Ringfeder 4040/G150 drawing (src/render/coupling-dims.ts), without lettering or
logos. Vertex-coloured meshes, one node each, in the coupling frame: origin on the pin axis at the
jaw centre, +X toward the truck, +Y left, +Z up (blender_common.py's axes).
  "mount"    static: the pin's boss, nut and bearing arm, shank, flange and the frame's crossmember with
             its fittings: the air coupling heads (yellow control line left, red supply line right),
             two trailer sockets and the bolts into the rails
  "housing"  the head, which the renderer swivels with the drawbar about the pin axis (Z): funnel,
             jaw and bolt housing
  "bolt"     the coupling bolt and its indicator pin, drawn closed, in the head; the renderer lifts it by
             `bolt.lift` while the jaw is open
  "lever"    the hand lever, drawn closed, in the head; the renderer swings it about `lever.pivot` (along Y)

Tested Blender version: 5.3.0 (bpy.app.version_string is printed and recorded in the manifest).
"""

import math
import os
import runpy

HERE = os.path.dirname(__file__)
COMMON_FILE = os.path.join(HERE, "blender_common.py")
COMMON = runpy.run_path(COMMON_FILE)
Shape = COMMON["Shape"]
srgb = COMMON["srgb_to_linear"]

ROUND = 16
EPS = 1e-6
# crossmember fittings: render estimates (m)
AIR_HEAD = (0.28, 0.1, (0.012, 0.035), (0.07, 0.05, 0.04), (0.03, 0.012))  # lateral centre, height, stem radius and length, body, cover radius and depth
SOCKET = (0.19, 0.16, 0.028, 0.04, (0.031, 0.008))  # lateral centre, height, radius, depth, lid radius and depth
RAIL_BOLTS = (0.03, (-0.04, 0.055, 0.15), 0.012, 0.008)  # inset from the crossmember's end, heights, radius, head height
SWING_CLEARANCE = 0.005


def step(name):
    print("coupling: " + name)


def octagon(half_width, half_height, chamfer):
    """(y, z) corners of a rectangle with 45-degree corner chamfers, counter-clockwise from +Y."""
    w, h, c = half_width, half_height, chamfer
    if not 0 < c < min(w, h):
        raise ValueError("chamfer does not fit the outline")
    return [(w, -(h - c)), (w, h - c), (w - c, h), (-(w - c), h), (-w, h - c), (-w, -(h - c)), (-(w - c), -h), (w - c, -h)]


def grown(half_width, half_height, chamfer, by):
    """The octagon offset outward by `by`: its chamfers stay parallel, so lofted faces stay planar."""
    return octagon(half_width + by, half_height + by, chamfer + by * (2 - math.sqrt(2)))


def oriented(points, towards):
    """`points` in the order whose normal faces `towards`."""
    n = [0.0, 0.0, 0.0]
    for i, a in enumerate(points):
        b = points[(i + 1) % len(points)]
        n[0] += (a[1] - b[1]) * (a[2] + b[2])
        n[1] += (a[2] - b[2]) * (a[0] + b[0])
        n[2] += (a[0] - b[0]) * (a[1] + b[1])
    return points if sum(x * y for x, y in zip(n, towards)) > 0 else list(reversed(points))


def quad(shape, points, towards, colour):
    shape.add(oriented(points, towards), [(0, 1, 2, 3)], colour)


def ring(x, outline):
    return [(x, y, z) for y, z in outline]


def collar(shape, z0, z1, bore, radius, colour, segments=ROUND):
    """A ring about the vertical pin axis from z0 to z1: its bore stays open, so a pin can stand flush in it."""
    unit = [(math.cos(2 * math.pi * i / segments), math.sin(2 * math.pi * i / segments)) for i in range(segments)]
    for i in range(segments):
        j = (i + 1) % segments
        (ci, si), (cj, sj) = unit[i], unit[j]
        outer = [(radius * ci, radius * si, z0), (radius * cj, radius * sj, z0), (radius * cj, radius * sj, z1), (radius * ci, radius * si, z1)]
        inner = [(bore * ci, bore * si, z0), (bore * cj, bore * sj, z0), (bore * cj, bore * sj, z1), (bore * ci, bore * si, z1)]
        mid = ((ci + cj) / 2, (si + sj) / 2, 0.0)
        quad(shape, outer, mid, colour)
        quad(shape, inner, (-mid[0], -mid[1], 0.0), colour)
        quad(shape, [inner[3], inner[2], outer[2], outer[3]], (0.0, 0.0, 1.0), colour)
        quad(shape, [inner[0], inner[1], outer[1], outer[0]], (0.0, 0.0, -1.0), colour)


def funnel(p, shape, colour):
    """The Fangmaul: a walled octagonal funnel from the mouth's lip to the jaw's slot."""
    m, f, s = p["mouth"], p["funnel"], p["slot"]
    lip, throat, wall = -m["depth"], f["throatX"], f["wall"]
    inner = [
        ring(lip, octagon(m["width"] / 2, m["height"] / 2, f["chamfer"])),
        ring(throat, octagon(s["halfWidth"], s["halfHeight"], f["throatChamfer"])),
    ]
    outer = [
        ring(lip, grown(m["width"] / 2, m["height"] / 2, f["chamfer"], wall)),
        ring(throat, grown(s["halfWidth"], s["halfHeight"], f["throatChamfer"], wall)),
    ]
    n = len(inner[0])
    for i in range(n):
        j = (i + 1) % n
        mid = [(a + b) / 2 for a, b in zip(inner[0][i], inner[0][j])]
        axis = (0.0, mid[1], mid[2])
        quad(shape, [inner[0][i], inner[0][j], inner[1][j], inner[1][i]], [-c for c in axis], colour)
        quad(shape, [outer[0][i], outer[0][j], outer[1][j], outer[1][i]], axis, colour)
        quad(shape, [inner[0][i], inner[0][j], outer[0][j], outer[0][i]], (-1.0, 0.0, 0.0), colour)
        quad(shape, [inner[1][i], inner[1][j], outer[1][j], outer[1][i]], (1.0, 0.0, 0.0), colour)


def jaw(p, shape, colour):
    """The jaw around the slot the eye enters: top and bottom plates, cheeks and the back wall."""
    s, j, throat = p["slot"], p["jaw"], p["funnel"]["throatX"]
    xs, hw, hh = (throat, j["back"]), j["halfWidth"], s["halfHeight"]
    shape.box(xs, (-hw, hw), (hh, j["top"]), colour)
    shape.box(xs, (-hw, hw), (j["bottom"], -hh), colour)
    for side in (-1, 1):
        shape.box(xs, sorted((side * s["halfWidth"], side * hw)), (-hh, hh), colour)
    shape.box((s["back"], j["back"]), (-s["halfWidth"], s["halfWidth"]), (-hh, hh), colour)


def housing(p, shape, hues):
    """The bolt housing over the jaw, its cap and indicator sleeve and the lever's pivot pin."""
    h, j, lv = p["housing"], p["jaw"], p["lever"]
    body, dark = hues["body"], hues["dark"]
    hw, top, bevel = h["halfWidth"], h["top"], 0.02
    section = [(-hw, j["top"]), (hw, j["top"]), (hw, top - bevel), (hw - bevel, top), (-(hw - bevel), top), (-hw, top - bevel)]
    shape.prism(section, h["x"][0], h["x"][1], body, frame="yz")
    cap = h["cap"]
    shape.box(cap["x"], (-cap["halfWidth"], cap["halfWidth"]), (top, cap["top"]), body)
    sleeve = h["sleeve"]
    collar(shape, cap["top"], sleeve["top"], p["bolt"]["indicator"]["radius"], sleeve["radius"], dark)
    px, py, pz = lv["pivot"]
    shape.tube((px, -hw, pz), (px, py + lv["hubWidth"] / 2, pz), lv["hubRadius"] / 2, dark, ROUND)


def pivot(p, shape, hues):
    """The pin's boss and nut under the jaw, and the bearing arm that carries them to the flange."""
    j, b, sh = p["jaw"], p["boss"], p["shank"]
    body, dark = hues["body"], hues["dark"]
    shape.tube((0.0, 0.0, j["bottom"]), (0.0, 0.0, b["bottom"]), b["radius"], body, ROUND)
    shape.tube((0.0, 0.0, b["bottom"]), (0.0, 0.0, b["nutBottom"]), b["nutRadius"], dark, 6)
    shape.box((0.0, sh["flange"]), (-b["radius"], b["radius"]), (b["bottom"], j["bottom"]), body)


def mounting(p, shape, hues):
    """Shank to the flange, flange bolted to the crossmember, and the spring housing ahead of it."""
    sh, fl, bo, sp, cm = p["shank"], p["flange"], p["bolts"], p["spring"], p["crossmember"]
    body, dark, steel = hues["body"], hues["dark"], hues["steel"]
    shape.tube((p["jaw"]["back"], 0.0, 0.0), (sh["flange"], 0.0, 0.0), sh["radius"], body, ROUND)
    face = sh["flange"] + fl["thickness"]
    shape.box((sh["flange"], face), (-fl["halfWidth"], fl["halfWidth"]), (-fl["halfHeight"], fl["halfHeight"]), body)
    front = face + cm["thickness"]
    shape.box((face, front), (-cm["halfWidth"], cm["halfWidth"]), (cm["bottom"], cm["top"]), dark)
    for y in (-bo["halfY"], bo["halfY"]):
        for z in (-bo["halfZ"], bo["halfZ"]):
            shape.tube((front, y, z), (front + bo["length"], y, z), bo["radius"], steel, 6)
    x = front
    for radius, length in (sp["collar"], sp["can"], sp["cap"]):
        shape.tube((x, 0.0, 0.0), (x + length, 0.0, 0.0), radius, dark, ROUND)
        x += length


def fittings(p, shape, hues):
    """On the crossmember's rear face: an air coupling head each side, its cover closed, a trailer socket
    inboard of each, and the bolts into the rails."""
    face = p["shank"]["flange"] + p["flange"]["thickness"]
    dark, steel = hues["dark"], hues["steel"]
    yc, zc, (stem, reach), (length, width, height), (cover, depth) = AIR_HEAD
    for side, hue in ((1, hues["control"]), (-1, hues["supply"])):
        y = side * yc
        shape.tube((face, y, zc), (face - reach, y, zc), stem, steel, 8)
        back = face - reach - length
        shape.box((back, face - reach), (y - width / 2, y + width / 2), (zc - height / 2, zc + height / 2), dark)
        shape.tube((back, y, zc), (back - depth, y, zc), cover, hue, 12)
    yc, zc, radius, reach, (lid, depth) = SOCKET
    for side in (-1, 1):
        y = side * yc
        shape.tube((face, y, zc), (face - reach, y, zc), radius, steel, 12)
        shape.tube((face - reach, y, zc), (face - reach - depth, y, zc), lid, dark, 12)
        shape.box((face - reach - depth, face - reach + 0.01), (y - 0.012, y + 0.012), (zc + radius, zc + lid + 0.005), dark)
    inset, heights, radius, head = RAIL_BOLTS
    for side in (-1, 1):
        for z in heights:
            y = side * (p["crossmember"]["halfWidth"] - inset)
            shape.tube((face, y, z), (face - head, y, z), radius, steel, 6)


def bolt(p, shape, hues):
    """The bolt through the jaw with its head inside the housing, and the indicator pin up through the sleeve: flush with it while locked."""
    b, sleeve = p["bolt"], p["housing"]["sleeve"]
    head = b["head"]
    shape.tube((0.0, 0.0, b["bottom"]), (0.0, 0.0, b["top"] - head["height"]), b["radius"], hues["steel"], ROUND)
    shape.tube((0.0, 0.0, b["top"] - head["height"]), (0.0, 0.0, b["top"]), head["radius"], hues["steel"], ROUND)
    tip = sleeve["top"] + b["indicator"]["proud"]
    shape.tube((0.0, 0.0, b["top"]), (0.0, 0.0, tip), b["indicator"]["radius"], hues["indicator"], ROUND)


def lever(p, shape, hues):
    """The hand lever closed: hub on the pivot, arm tilted `tilt` toward the mouth, knob at its end."""
    lv = p["lever"]
    px, py, pz = lv["pivot"]
    half = lv["hubWidth"] / 2
    shape.tube((px, py - half, pz), (px, py + half, pz), lv["hubRadius"], hues["body"], ROUND)
    d = (-math.sin(lv["tilt"]), 0.0, math.cos(lv["tilt"]))
    (arm, arm_radius), (knob, knob_radius) = lv["arm"], lv["knob"]
    end = tuple(c + arm * k for c, k in zip((px, py, pz), d))
    tip = tuple(c + knob * k for c, k in zip(end, d))
    shape.tube((px, py, pz), end, arm_radius, hues["body"], 8)
    shape.tube(end, tip, knob_radius, hues["dark"], ROUND)


def check_fittings(p, extents):
    """The crossmember's fittings stay out of the funnel's swing about the pin: beyond its lip's reach in plan, or above it."""
    m, wall = p["mouth"], p["funnel"]["wall"]
    reach = math.hypot(m["depth"], m["width"] / 2 + wall) + SWING_CLEARANCE
    top = m["height"] / 2 + wall + SWING_CLEARANCE
    for (x0, x1), (y0, y1), (z0, _) in extents:
        if z0 < top and math.hypot(max(x0, 0.0, -x1), max(y0, 0.0, -y1)) < reach:
            raise ValueError("a crossmember fitting stands in the funnel's swing")


def check(p, parts):
    """Every part under the frame top and inside the rails; the bolt spans the slot closed and clears it open."""
    cm, b, s, h = p["crossmember"], p["bolt"], p["slot"], p["housing"]
    for name, shape in parts:
        for _, (y0, y1), (_, z1) in shape.extents():
            if max(-y0, y1) > cm["halfWidth"] + EPS:
                raise ValueError(name + " reaches past the rails")
            if z1 > cm["top"] + EPS:
                raise ValueError(name + " rises above the frame top")
    if b["bottom"] > -s["halfHeight"]:
        raise ValueError("the closed bolt does not reach through the slot")
    if b["bottom"] + b["lift"] < s["halfHeight"]:
        raise ValueError("the lifted bolt does not clear the eye's slot")
    if b["top"] + b["lift"] > h["cap"]["top"] - EPS:
        raise ValueError("the lifted bolt's head leaves the housing")


def main():
    params = COMMON["load_params"](globals())
    if params.get("schema") != 1:
        raise ValueError("unknown coupling params schema " + repr(params.get("schema")))
    hashes = COMMON["provenance"](__file__, {"commonSha256": COMMON_FILE}, params)
    COMMON["check_expected"](hashes, globals().get("EXPECTED_SHA256"))
    hues = {key: srgb(value) for key, value in sorted(params["hues"].items())}
    head = Shape()
    step("funnel")
    funnel(params, head, hues["body"])
    step("jaw")
    jaw(params, head, hues["body"])
    step("housing")
    housing(params, head, hues)
    still = Shape()
    step("pin boss and bearing arm")
    pivot(params, still, hues)
    step("shank, flange and crossmember")
    mounting(params, still, hues)
    step("crossmember fittings")
    fitted = len(still.faces)
    fittings(params, still, hues)
    moving_bolt = Shape()
    step("bolt and indicator pin")
    bolt(params, moving_bolt, hues)
    moving_lever = Shape()
    step("lever")
    lever(params, moving_lever, hues)
    objects = [("mount", still), ("housing", head), ("bolt", moving_bolt), ("lever", moving_lever)]
    step("checks")
    check(params, objects)
    check_fittings(params, list(still.extents())[fitted:])
    step("export")
    return COMMON["export"](OUT_PATH, "coupling-shell", hashes, objects)


RESULT = main()
