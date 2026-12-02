"""THW truck cab shell for the Gegenlenker mirrors (issues #68, #133).

Run inside Blender with runpy.run_path(<this file>, init_globals={...}):
  PARAMS_PATH  path of tools/blender/params/<id>.cab.json
  PARAMS_JSON  the same JSON as text; wins over PARAMS_PATH (for hosts that cannot read the path)
  OUT_PATH     where the raw .glb is written
  EXPECTED_SHA256  optional {"scriptSha256": ..., "commonSha256": ..., "lampCommonSha256": ...}; the run aborts on a mismatch

Three vertex-coloured meshes in the sim body frame (blender_common.py): "cab", "cab-glass" with the
windows (a node of their own so the renderer can keep them out of the sun shadow, #159), and "cab-lens"
with the lamp lenses of `lenses` (src/render/lamp-layout.ts). Livery is colours only: no lettering, emblems or
maker logos. Both styles carry door shut lines and handles, black window surrounds, wipers, black headlamp
bezels, a barred grille, an air intake in the bumper, a roof hatch and roof beads. Styles: "day" (short day
cab, after the Arocs: two-tone grille, skid plate under the bumper, light bar with end guards) and "crew"
(double cab after the MAN L2000: a second side window row, wide arch flares, a roof rack, a light bar in a
tubular frame and a front tow coupling). Both carry black mirror heads in the "cab" mesh, round the mirror
cameras of `mirrors`.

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
CORNER = 0.12  # vertical front edges are chamfered by this much (<= every glass/lamp inset)
ROOF = 0.12  # the roof's front edge drops and recedes by this much
BUMPER_DEPTH = 0.15
CORNER_LENGTH = 0.5  # white lower front corner wraps this far back along each side
CORNER_HEIGHT = 0.5
STRIPE = (0.62, 0.76)  # side stripe, above the frame top: a thin line, a gap, then the broad band
STRIPE_LINE = (0.03, 0.02)  # thin line and gap at the stripe's foot
# Pillar gap and length of the second side window. Lower bounds in metres from the THW MzKW photo (perspective
# foreshortens): gap >= 0.47, rear pane >= 0.52, blank >= 0.21 at the 0.924 m front pane; scaled uniformly to fill the
# cab length behind the front pane.
CREW_GLASS = (0.74, 0.82)
ARCH = {  # angles, and inner and outer radius beyond the tyre; the crew cab's flares are wider
    "day": ((35, 145), (0.06, 0.16)),
    "crew": ((25, 155), (0.04, 0.24)),
}
STEP_WELL = (0.3, 0.42, 0.04)  # depth, foot above the ground, inset from the cab side (the class V field starts there)
STEP_TREADS = ((0.45, 0.51), (0.78, 0.84))
STEP_CLEARANCE = 0.08  # between the arch flare and the step well
BEACON_BASE = 0.04
BEACON_HEIGHT = 0.1
BAR = (0.95, 0.25, 0.3)  # light bar half width, depth, and length of the blue end domes
BAR_SETBACK = 0.2  # behind the roof's front edge, so the guards stay out of the chase view's front face
GUARD_TUBE = (0.015, 0.11)  # light bar guard: tube radius and height of its rail above the roof
SKID = (0.12, 0.35, 0.8)  # skid plate under the bumper: height, depth, half width
GRILLE_BLACK = 0.6  # share of the day cab's grille that is black; a blue panel tops it
# Mirror heads: glass width and height per mirror class, the housing's rim round the glass and its depth.
GLASS = {"main": (0.2, 0.36), "wide": (0.2, 0.2), "front": (0.26, 0.2)}
HEAD_RIM, HEAD_DEPTH, GLASS_THICKNESS = 0.02, 0.1, 0.005
# Each glass stands this far ahead of its camera (above it, for class VI), so no camera sits in a face.
GLASS_GAP = 0.01
ARM_RADIUS = {"day": 0.03, "crew": 0.018}  # the crew cab's heads hang on a thin tubular frame
# Glass sits this far behind the relief face, so its black surrounds and the wipers can stand at the face.
GLASS_RECESS = 0.01
# Black rubber at the sides and foot of each pane. None over a pane: its underside would shade the sun coming
# through the glass, which the cab's shadow keeps lit (src/render/cab-shadow.test.ts).
SURROUND = 0.04
COWL = {"day": 0.12, "crew": SURROUND}  # black band under the windscreen: the Arocs has a deep wiper cowl
WIPER = (0.8, 5.0, 0.03)  # blade length as a share of the windscreen's half width, park angle (deg), width
# Door shut lines: width, and how far behind its pane's surround each door ends. They stand half the relief proud
# and the white livery breaks round them, so they read as grooves.
SHUT = (0.015, 0.06)
HANDLE = (0.2, 0.05, 0.04)  # length, height, gap ahead of the door's rear edge
BEZEL = 0.03  # black margin round each headlamp cluster, inside the bumper
# Grille: a black frame at the relief round a back panel standing GRILLE_BACK proud, with bars at the relief.
# The bars, the intake slats and the hatch seal are grey plastic, the `trim` hue.
GRILLE_FRAME, GRILLE_BACK = 0.035, 0.01
GRILLE_BARS = {"day": (3, 0.55), "crew": (6, 0.45)}  # count, and each bar's share of its pitch
GRILLE_CROWN = 0.045  # the crew cab's bright strip along the top of the grille
# Air intake in the bumper under the plate: half width, foot above the rail bottom, height, recess, slat height.
INTAKE = (0.55, 0.03, 0.12, 0.03, 0.02)
HATCH = (0.6, 0.8, 0.2, 0.012, 0.035)  # roof hatch: length, width, gap behind the light bar, seal and lid height
RIBS = (0.05, 0.015, (0.45, 1.05))  # roof beads: width, height, lateral centres
HEAD_TAPER = 0.035  # the side mirror housings' leading vertical edges are chamfered by this much


def plan(rear, front, half, corner):
    """Counter-clockwise plan outline with chamfered front corners, rear edge last."""
    return [
        (rear, -half),
        (front - corner, -half),
        (front, -half + corner),
        (front, half - corner),
        (front - corner, half),
        (rear, half),
    ]


def shell(p, shape, colour):
    hw = p["width"] / 2
    rear = p["frontX"] - p["cabLength"]
    z0, z2 = p["frameTop"], p["cabHeight"]
    z1 = z2 - ROOF
    low = plan(rear, p["frontX"], hw, CORNER)
    # Front-edge points slide back by ROOF; the rest stay, so every band quad is planar.
    high = [(x - ROOF if x > rear else x, y) for x, y in low]
    n = len(low)
    verts = [(x, y, z0) for x, y in low] + [(x, y, z1) for x, y in low]
    verts += [(x, y, z2) for x, y in high]
    faces = [tuple(reversed(range(n))), tuple(range(2 * n, 3 * n))]
    for ring in (0, n):
        for i in range(n):
            j = (i + 1) % n
            faces.append((ring + i, ring + j, ring + n + j, ring + n + i))
    shape.add(verts, faces, colour)


def front_fittings(p, shape, glass, hues):
    c, hw, front = p["cab"], p["width"] / 2, p["frontX"]
    relief = p["relief"]
    ahead = (front, front + relief)

    def above(sill, height):
        z = p["frameTop"] + sill
        return (z, z + height)

    glass_z = above(c["glassSill"], c["glassHeight"])
    ws = hw - c["windscreenInset"]
    glass.box((front, front + relief - GLASS_RECESS), (-ws, ws), glass_z, hues["glass"])
    windscreen_trim(p, shape, hues, ws, glass_z)
    grille_y = (-c["grilleWidth"] / 2, c["grilleWidth"] / 2)
    if p["style"] == "day":
        black = c["grilleHeight"] * GRILLE_BLACK
        grille(p, shape, hues, grille_y, above(c["grilleSill"], black))
        shape.box(ahead, grille_y, above(c["grilleSill"] + black, c["grilleHeight"] - black), hues["body"])
    else:
        grille(p, shape, hues, grille_y, above(c["grilleSill"], c["grilleHeight"]))
    for side in (-1, 1):
        pane = (hw, hw + relief - GLASS_RECESS) if side > 0 else (-hw - relief + GLASS_RECESS, -hw)
        edge = (hw, hw + relief) if side > 0 else (-hw - relief, -hw)
        for sill in side_sills(p):
            for poly in pane_pieces(sill, glass_z[1]):
                glass.prism(poly, *pane, hues["glass"], frame="zx")
            for poly in side_surround(p, sill, glass_z[1]):
                shape.prism(poly, *edge, hues["black"], frame="zx")
    # The front face sits at frontX + relief, where the plate expects it.
    face = front + relief
    bumper(p, shape, hues, face)
    if p["style"] == "day":
        # sloped skid plate under the bumper; (z, x) pairs in the "zx" frame
        height, depth, skid = SKID
        rb = p["railBottom"]
        section = [(rb, face - depth), (rb, face - 0.02), (rb - height, face - 0.1), (rb - height, face - depth)]
        shape.prism(section, -skid, skid, hues["silver"], frame="zx")


def grille(p, shape, hues, y, z):
    """A black frame round a recessed back panel with horizontal grey bars; the crew cab's has a bright crown strip."""
    front, relief = p["frontX"], p["relief"]
    proud = (front, front + relief)
    bars_x = (front + GRILLE_BACK, front + relief)
    inner_y = (y[0] + GRILLE_FRAME, y[1] - GRILLE_FRAME)
    inner_z = (z[0] + GRILLE_FRAME, z[1] - GRILLE_FRAME)
    shape.box(proud, y, (z[0], inner_z[0]), hues["grille"])
    shape.box(proud, y, (inner_z[1], z[1]), hues["grille"])
    for side in ((y[0], inner_y[0]), (inner_y[1], y[1])):
        shape.box(proud, side, inner_z, hues["grille"])
    shape.box((front, front + GRILLE_BACK), inner_y, inner_z, hues["grille"])
    top = inner_z[1]
    if p["style"] == "crew":
        top -= GRILLE_CROWN
        shape.box(bars_x, inner_y, (top, inner_z[1]), hues["silver"])
    count, share = GRILLE_BARS[p["style"]]
    pitch = (top - inner_z[0]) / count
    for i in range(count):
        foot = inner_z[0] + (i + (1 - share) / 2) * pitch
        shape.box(bars_x, inner_y, (foot, foot + share * pitch), hues["trim"])


def side_panes(p):
    """The side windows' x ranges, front pane first."""
    c, front = p["cab"], p["frontX"]
    x1 = front - c["sideGlassSetback"]
    panes = [(x1 - c["sideGlassLength"], x1)]
    if p["style"] == "crew":
        gap, length = CREW_GLASS
        near = panes[0][0] - gap
        panes.append((near - length, near))
    return panes


def side_sills(p):
    """Each side pane's lower edge as (x, z) points from its rear to its front: the front pane's is the
    `sideSill` profile, a crew cab's rear pane is level with that profile's rear end."""
    profile = [tuple(point) for point in p["cab"]["sideSill"]]
    panes = side_panes(p)
    if abs(profile[0][0] - panes[0][0]) > EPS or abs(profile[-1][0] - panes[0][1]) > EPS:
        raise ValueError("the side sill profile does not span the front side pane")
    if any(b[0] - a[0] < EPS for a, b in zip(profile, profile[1:])):
        raise ValueError("the side sill profile must run forward")
    level = profile[0][1]
    return [profile] + [[(x0, level), (x1, level)] for x0, x1 in panes[1:]]


def sill_at(sill, x):
    """The height of the lower edge `sill` at `x`, held level beyond its ends."""
    if x <= sill[0][0]:
        return sill[0][1]
    for (xa, za), (xb, zb) in zip(sill, sill[1:]):
        if x <= xb:
            return za + (zb - za) * (x - xa) / (xb - xa)
    return sill[-1][1]


def pane_pieces(sill, top):
    """A pane over the lower edge `sill` up to the level `top`, as convex (z, x) polygons, one per edge segment."""
    if any(z >= top - EPS for _, z in sill):
        raise ValueError("a side pane has no height")
    return [[(za, xa), (zb, xb), (top, xb), (top, xa)] for (xa, za), (xb, zb) in zip(sill, sill[1:])]


def side_surround(p, sill, top):
    """A side pane's black surround as convex (z, x) polygons: a band at each end, then the foot along the sill."""
    (x0, z0), (x1, z1) = sill[0], sill[-1]
    if x1 + SURROUND > p["frontX"] - CORNER:
        raise ValueError("no room for the side glass surround ahead of the pane")

    def band(xa, xb, z):
        return [(z - SURROUND, xa), (z - SURROUND, xb), (top, xb), (top, xa)]

    foot = [
        [(za - SURROUND, xa), (zb - SURROUND, xb), (zb, xb), (za, xa)]
        for (xa, za), (xb, zb) in zip(sill, sill[1:])
    ]
    return [band(x1, x1 + SURROUND, z1), band(x0 - SURROUND, x0, z0)] + foot


def windscreen_trim(p, shape, hues, ws, glass_z):
    """Black surround on the flat front face round the windscreen, and two wipers parked on the recessed glass."""
    front, face = p["frontX"], p["frontX"] + p["relief"]
    x = (front, face)
    flat = p["width"] / 2 - CORNER
    c = p["cab"]
    cowl = glass_z[0] - COWL[p["style"]]
    if cowl < p["frameTop"] + c["grilleSill"] + c["grilleHeight"]:
        raise ValueError("the windscreen cowl reaches the grille")
    shape.box(x, (-flat, flat), (cowl, glass_z[0]), hues["black"])
    for y in ((ws, flat), (-flat, -ws)):
        shape.box(x, y, glass_z, hues["black"])
    # parked from a pivot near the driver's (+y) end of each half, rising towards -y
    share, angle, width = WIPER
    length = share * ws
    a = math.radians(angle)
    along = (-math.cos(a), math.sin(a))
    across = (-along[1] * width / 2, along[0] * width / 2)
    foot = glass_z[0] + width
    first = 0.92 * ws
    for pivot in (first, first - length - 0.05 * ws):
        tip = (pivot + along[0] * length, foot + along[1] * length)
        blade = [
            (pivot - across[0], foot - across[1]),
            (tip[0] - across[0], tip[1] - across[1]),
            (tip[0] + across[0], tip[1] + across[1]),
            (pivot + across[0], foot + across[1]),
        ]
        if any(abs(u) > ws - EPS or not glass_z[0] < v < glass_z[1] for u, v in blade):
            raise ValueError("a wiper leaves the windscreen")
        shape.prism(blade, face - GLASS_RECESS, face, hues["black"], frame="yz")


def headlamp_bezels(p, half):
    """Per side, the (y, z) ranges of the black bezel round its headlamp lenses, inside the bumper face."""
    bezels = []
    for side in (-1, 1):
        boxes = [l["box"] for l in p["lenses"] if l["id"].startswith("headlamp-") and l["box"][1][0] * side > 0]
        if not boxes:
            continue
        y = (max(min(b[1][0] for b in boxes) - BEZEL, -half), min(max(b[1][1] for b in boxes) + BEZEL, half))
        z = (
            max(min(b[2][0] for b in boxes) - BEZEL, p["railBottom"]),
            min(max(b[2][1] for b in boxes) + BEZEL, p["frameTop"]),
        )
        if y[0] < y[1] and z[0] < z[1]:
            bezels.append((y, z))
    return bezels


def bumper(p, shape, hues, face):
    """The white bumper, tiled in bands so the black headlamp bezels share its front face without z-fighting,
    with a recessed black air intake under the plate, crossed by two grey slats."""
    half = p["width"] / 2 - p["bumperInset"]
    bezels = headlamp_bezels(p, half)
    width, foot, height, recess, slat = INTAKE
    intake_z = (p["railBottom"] + foot, p["railBottom"] + foot + height)
    if any(y[0] < width and -width < y[1] and z[0] < intake_z[1] for y, z in bezels):
        raise ValueError("the bumper's air intake reaches a headlamp bezel")
    # (y, z, recess behind the face): the bezels are flush
    black = [(y, z, 0.0) for y, z in bezels] + [((-width, width), intake_z, recess)]
    zs = sorted({p["railBottom"], p["frameTop"], *(v for _, z, _ in black for v in z)})
    ys = sorted({-half, half, *(v for y, _, _ in black for v in y)})
    for za, zb in zip(zs, zs[1:]):
        runs = []
        for ya, yb in zip(ys, ys[1:]):
            cell = [r for y, z, r in black if y[0] <= ya and yb <= y[1] and z[0] <= za and zb <= z[1]]
            key = (hues["black"], cell[0]) if cell else (hues["white"], 0.0)
            if runs and runs[-1][2] == key:
                runs[-1][1] = yb
            else:
                runs.append([ya, yb, key])
        for ya, yb, (colour, back) in runs:
            shape.box((face - BUMPER_DEPTH, face - back), (ya, yb), (za, zb), colour)
    gap = (height - 2 * slat) / 3
    for i in range(2):
        z = intake_z[0] + gap + i * (gap + slat)
        shape.box((face - recess, face - recess / 3), (-width, width), (z, z + slat), hues["trim"])


def door_lines(p):
    """The door shut lines' x ranges, front first: the first door's front edge behind its pane's surround, then
    each door's rear edge behind its pane. The crew cab's rear door starts at the front door's rear edge."""
    width, tail = SHUT
    panes = side_panes(p)
    front = panes[0][1] + SURROUND
    lines = [(front, front + width)]
    for x0, _ in panes:
        rear = x0 - SURROUND - tail
        lines.append((rear - width, rear))
    return lines


def spans(span, holes, shortest=0.005):
    """`span` minus the `holes`, as sorted ranges; slivers shorter than `shortest` are dropped."""
    out, lo = [], span[0]
    for a, b in sorted(holes):
        if b <= lo or a >= span[1]:
            continue
        if a - lo >= shortest:
            out.append((lo, a))
        lo = max(lo, b)
    if span[1] - lo >= shortest:
        out.append((lo, span[1]))
    return out


def doors(p, shape, hues, lines):
    """Shut lines from the frame top to the roof's front edge with a top edge along it (clear of the panes, as
    SURROUND), and a handle ahead of each door's rear edge, between the stripe and the pane's surround."""
    hw, z0 = p["width"] / 2, p["frameTop"]
    z1 = p["cabHeight"] - ROOF
    width = SHUT[0]
    length, height, gap = HANDLE
    stripe_top = z0 + STRIPE[1]
    sill = side_sills(p)[0][0][1] - SURROUND
    handle_z = ((stripe_top + sill - height) / 2, (stripe_top + sill + height) / 2)
    if handle_z[0] < stripe_top + 0.01:
        raise ValueError("no room for the door handles between the stripe and the side glass")
    for side in (-1, 1):

        def lateral(d):
            return (hw, hw + d) if side > 0 else (-hw - d, -hw)

        groove = lateral(p["relief"] / 2)
        for x in lines:
            shape.box(x, groove, (z0, z1), hues["black"])
        panes = [(x0 - SURROUND, x1 + SURROUND) for x0, x1 in side_panes(p)]
        for x in spans((lines[-1][0], lines[0][1]), panes):
            shape.box(x, groove, (z1 - width, z1), hues["black"])
        for _, edge in lines[1:]:
            shape.box((edge + gap, edge + gap + length), lateral(p["relief"]), handle_z, hues["black"])


def livery(p, shape, hues, lines):
    hw, front = p["width"] / 2, p["frontX"]
    rear = front - p["cabLength"]
    relief, z0 = p["relief"], p["frameTop"]
    radius = p["wheelRadius"]
    angles, clearance = ARCH[p["style"]]
    # white lower front corners: the chamfers and the side panels just behind them, broken by the door lines
    corner_z = (z0, z0 + CORNER_HEIGHT)
    shape.slab((front - CORNER, -hw), (front, -hw + CORNER), relief, corner_z, hues["white"])
    shape.slab((front, hw - CORNER), (front - CORNER, hw), relief, corner_z, hues["white"])
    for a, b in spans((front - CORNER_LENGTH, front - CORNER), lines):
        shape.slab((a, -hw), (b, -hw), relief, corner_z, hues["white"])
        shape.slab((b, hw), (a, hw), relief, corner_z, hues["white"])
    line, gap = STRIPE_LINE
    stripe_x = spans((rear + 0.1, front - CORNER_LENGTH - 0.1), lines)
    check_stripe(p, stripe_x)
    for side in (-1, 1):
        edge = (hw, hw + relief) if side > 0 else (-hw - relief, -hw)
        for x in stripe_x:
            shape.box(x, edge, (z0 + STRIPE[0], z0 + STRIPE[0] + line), hues["white"])
            shape.box(x, edge, (z0 + STRIPE[0] + line + gap, z0 + STRIPE[1]), hues["white"])
        # white arch flares over the front wheels, outboard of the cab side
        shape.arch(
            (p["frontAxleX"], radius),
            (radius + clearance[0], radius + clearance[1]),
            angles,
            edge,
            hues["white"],
        )
        step_well(p, shape, hues, side, p["frontAxleX"] + radius + clearance[1] + STEP_CLEARANCE)


def check_stripe(p, stripe_x):
    """Each side pane's surround foot stays above the stripe wherever both run."""
    stripe_top = p["frameTop"] + STRIPE[1]
    for sill in side_sills(p):
        for a, b in stripe_x:
            lo, hi = max(a, sill[0][0]), min(b, sill[-1][0])
            if lo >= hi:
                continue
            xs = [lo, hi] + [x for x, _ in sill if lo < x < hi]
            if min(sill_at(sill, x) for x in xs) - SURROUND < stripe_top:
                raise ValueError("a side pane's surround reaches the stripe")


def step_well(p, shape, hues, side, x0):
    """The white box under the door, between the arch flare and the bumper, with two black treads; all of
    it inside the cab side, so the class V mirror sees the ground along that side."""
    hw = p["width"] / 2
    x1 = p["frontX"] - CORNER
    if x1 - x0 < 0.3:
        raise ValueError("no room for the step well between the arch and the bumper")
    depth, foot, inset = STEP_WELL
    face = hw - inset

    def lateral(a, b):
        return (a, b) if side > 0 else (-b, -a)

    shape.box((x0, x1), lateral(face - depth, face), (foot, p["frameTop"]), hues["white"])
    for z in STEP_TREADS:
        shape.box((x0 + 0.04, x1 - 0.04), lateral(face - 0.02, face + inset / 2), z, hues["black"])


def light_bar(p, shape, hues):
    """Segmented roof light bar: blue domes at the ends, a silver centre, on a black base."""
    front, z2 = p["frontX"], p["cabHeight"]
    half, depth, dome = BAR
    x1 = front - ROOF - BAR_SETBACK
    x = (x1 - depth, x1)
    shape.box(x, (-half, half), (z2, z2 + BEACON_BASE), hues["black"])
    top = (z2 + BEACON_BASE, z2 + BEACON_BASE + BEACON_HEIGHT)
    inner = (x[0] + 0.02, x[1] - 0.02)
    centre = half - 0.02 - dome - 0.02
    shape.box(inner, (-centre, centre), top, hues["silver"])
    for side in (-1, 1):
        y = (centre + 0.02, half - 0.02)
        shape.box(inner, y if side > 0 else (-y[1], -y[0]), top, hues["beacon"])
    radius, rail = GUARD_TUBE
    z = z2 + rail
    if p["style"] == "crew":
        # a tubular frame all round, on four legs
        gx, gy = (x[0] - 0.05, x[1] + 0.05), half + 0.05
        corners = [(gx[0], -gy), (gx[1], -gy), (gx[1], gy), (gx[0], gy)]
        for a, b in zip(corners, corners[1:] + corners[:1]):
            shape.tube((a[0], a[1], z), (b[0], b[1], z), radius, hues["silver"])
        for cx, cy in corners:
            shape.tube((cx, cy, z2), (cx, cy, z), radius, hues["silver"])
        return
    # the day cab's bar has a U-shaped grab guard round each end
    for side in (-1, 1):
        y_in, y_out = side * (half - 0.15), side * (half + 0.05)
        for gx in (x[0] - 0.04, x[1] + 0.04):
            shape.tube((gx, y_in, z), (gx, y_out, z), radius, hues["silver"])
            shape.tube((gx, y_out, z2), (gx, y_out, z), radius, hues["silver"])
        shape.tube((x[0] - 0.04, y_out, z), (x[1] + 0.04, y_out, z), radius, hues["silver"])


def roof(p, shape, hues):
    front, z2 = p["frontX"], p["cabHeight"]
    rear = front - p["cabLength"]
    light_bar(p, shape, hues)
    bar_rear = front - ROOF - BAR_SETBACK - BAR[1]
    # roof hatch behind the light bar: a body-coloured lid on a grey seal
    length, width, gap, seal, lid = HATCH
    hatch = (bar_rear - gap - length, bar_rear - gap)
    half = width / 2
    shape.box(hatch, (-half, half), (z2, z2 + seal), hues["trim"])
    shape.box((hatch[0] + 0.02, hatch[1] - 0.02), (0.02 - half, half - 0.02), (z2 + seal, z2 + lid), hues["body"])
    # pressed beads along the roof, clear of the hatch, the light bar and the rack's legs
    bead, height, centres = RIBS
    for centre in centres:
        for y in (-centre, centre):
            shape.box((rear + 0.08, bar_rear - 0.12), (y - bead / 2, y + bead / 2), (z2, z2 + height), hues["body"])
    if p["style"] != "crew":
        return
    # roof rack: four legs, two rails, three cross bars
    x0, x1, y = rear + 0.45, rear + 1.45, 0.85
    if x1 > hatch[0] - 0.05:
        raise ValueError("the roof rack reaches the hatch")
    bar, leg, top = 0.04, 0.05, z2 + 0.05 + 0.04
    for xs in (x0, x1 - bar):
        for ys in (-y, y - bar):
            shape.box((xs, xs + bar), (ys, ys + bar), (z2, z2 + 0.05), hues["silver"])
    for ys in (-y, y - bar):
        shape.box((x0, x1), (ys, ys + bar), (z2 + leg, top), hues["silver"])
    for xs in (x0, (x0 + x1 - bar) / 2, x1 - bar):
        shape.box((xs, xs + bar), (-y, y), (z2 + leg, top), hues["silver"])


def tow_coupling(p, shape, hues):
    front, relief = p["frontX"], p["relief"]
    shape.box(
        (front - 0.05, front + relief + 0.06),
        (-0.1, 0.1),
        (0.42, 0.6),
        hues["black"],
    )
    shape.box(
        (front + relief + 0.06, front + relief + 0.2),
        (-0.04, 0.04),
        (0.46, 0.56),
        hues["black"],
    )


def solid(shape, solids, x, y, z, colour):
    """A box of a mirror head, recorded in `solids` for check_mirrors."""
    shape.box(x, y, z, colour)
    solids.append((x, y, z))


def mirror_head(shape, solids, hues, glass_x, y, z, size):
    """A black housing ahead of an upright glass whose rear face is at glass_x. Its leading vertical edges are
    chamfered inside its box, which is what `solids` records."""
    width, height = size
    hw, hh = width / 2, height / 2
    lateral = (y - hw, y + hw)
    solid(shape, solids, (glass_x, glass_x + GLASS_THICKNESS), lateral, (z - hh, z + hh), hues["silver"])
    x0, x1 = glass_x + GLASS_THICKNESS, glass_x + GLASS_THICKNESS + HEAD_DEPTH
    y0, y1 = lateral[0] - HEAD_RIM, lateral[1] + HEAD_RIM
    tall = (z - hh - HEAD_RIM, z + hh + HEAD_RIM)
    t = HEAD_TAPER
    outline = [(x0, y0), (x1 - t, y0), (x1, y0 + t), (x1, y1 - t), (x1 - t, y1), (x0, y1)]
    shape.prism(outline, *tall, hues["black"])
    solids.append(((x0, x1), (y0, y1), tall))


def arm_x(camera):
    """Where a side head's arms run: straight out from the cab side into the middle of its housing."""
    return camera["x"] + GLASS_GAP + GLASS_THICKNESS + HEAD_DEPTH / 2


def mirrors(p, hues):
    """Black mirror heads round the mirror cameras (`mirrors`, src/render/mirror-fields.ts): the class II
    over the class IV head on each side, on arms straight out from the A-pillar, and the class VI head on a
    boom over the passenger corner of the windscreen. Every head stands ahead of (above) its camera, which
    looks back (down), so no camera sees its own head. Returns the shape and the heads' boxes."""
    m, shape, solids = p["mirrors"], Shape(), []
    hw, front = p["width"] / 2, p["frontX"]
    radius = ARM_RADIUS[p["style"]]
    for side, main, wide in ((1, m["mirrorLeft"], m["wideLeft"]), (-1, m["mirrorRight"], m["wideRight"])):
        mirror_head(shape, solids, hues, main["x"] + GLASS_GAP, main["y"], main["z"], GLASS["main"])
        mirror_head(shape, solids, hues, wide["x"] + GLASS_GAP, wide["y"], wide["z"], GLASS["wide"])
        x = arm_x(main)
        # each arm ends a little inside its housing's inboard face
        inboard = main["y"] - side * (GLASS["main"][0] / 2 - HEAD_RIM)
        top = main["z"] + GLASS["main"][1] / 2 - HEAD_RIM
        for z in (top, wide["z"]):
            shape.tube((x, side * (hw - radius), z), (x, inboard, z), radius, hues["black"])
        if p["style"] == "crew":
            # the tubular frame's upright, along both heads' inboard faces
            y = main["y"] - side * (GLASS["main"][0] / 2 + HEAD_RIM + radius)
            shape.tube((x, y, wide["z"]), (x, y, top), radius, hues["black"])
    f = m["front"]
    width, length = GLASS["front"]
    glass_z = f["z"] + GLASS_GAP
    x = (f["x"] - length / 2, f["x"] + length / 2)
    y = (f["y"] - width / 2, f["y"] + width / 2)
    solid(shape, solids, x, y, (glass_z, glass_z + GLASS_THICKNESS), hues["silver"])
    top = glass_z + GLASS_THICKNESS + HEAD_DEPTH * 0.7
    solid(
        shape,
        solids,
        (x[0] - HEAD_RIM, x[1] + HEAD_RIM),
        (y[0] - HEAD_RIM, y[1] + HEAD_RIM),
        (glass_z + GLASS_THICKNESS, top),
        hues["black"],
    )
    boom_z = (glass_z + top) / 2
    shape.tube((front - ROOF, f["y"], boom_z), (x[0] - HEAD_RIM + 0.02, f["y"], boom_z), radius, hues["black"])
    return shape, solids


def check_mirrors(p, solids):
    """No mirror camera lies in or within GLASS_GAP / 2 of a head's box (the arms stand ahead of the
    cameras); the side arms meet the cab between the front corner and the side window; the class VI head
    stays under the roof line."""
    for camera in p["mirrors"].values():
        point = (camera["x"], camera["y"], camera["z"])
        for box in solids:
            if all(lo - GLASS_GAP / 2 < c < hi + GLASS_GAP / 2 for c, (lo, hi) in zip(point, box)):
                raise ValueError("a mirror head reaches its camera at " + repr(point))
    pillar = (p["frontX"] - p["cab"]["sideGlassSetback"], p["frontX"] - CORNER)
    for key in ("mirrorLeft", "mirrorRight"):
        if not pillar[0] < arm_x(p["mirrors"][key]) < pillar[1]:
            raise ValueError("the " + key + " arms miss the A-pillar")
    if p["mirrors"]["front"]["z"] + GLASS_GAP + GLASS_THICKNESS + HEAD_DEPTH * 0.7 > p["cabHeight"]:
        raise ValueError("the class VI head stands above the roof")


def merge(shape, other):
    base = len(shape.verts)
    shape.verts.extend(other.verts)
    shape.faces.extend(tuple(base + i for i in face) for face in other.faces)
    shape.colours.extend(other.colours)
    shape.normals.extend(other.normals)


def check_envelope(p, *shapes):
    """The cab stays behind the body and clear of the plate: only the tow coupling stands ahead of the bumper face."""
    rear = p["frontX"] - p["cabLength"]
    face = p["frontX"] + p["relief"]
    for (x0, x1), _, (z0, z1) in (e for shape in shapes for e in shape.extents()):
        if x0 < rear - EPS:
            raise ValueError("a face reaches behind the cab")
        if x1 > face + EPS and z1 > p["railBottom"] + EPS:
            raise ValueError("a face stands ahead of the bumper face above the plate's rail line")


def check_lenses(p, shape, lens):
    """Each lens sits on a face of the cab and stays behind the plate's face."""
    LAMP["check_seated"](shape, p["lenses"])
    for (x0, x1), _, _ in lens.extents():
        if x1 > p["frontX"] + p["plateRelief"] - EPS:
            raise ValueError("a lamp lens reaches the plate's face")
        if x0 < p["frontX"] - p["cabLength"] - EPS:
            raise ValueError("a lamp lens reaches behind the cab")


def main():
    params = COMMON["load_params"](globals())
    if params["relief"] >= params["plateRelief"]:
        raise ValueError("the bumper face must stay behind the plate")
    if params.get("schema") != 4:
        raise ValueError("unknown cab params schema " + repr(params.get("schema")))
    if params["style"] not in ("day", "crew"):
        raise ValueError("unknown cab style " + repr(params["style"]))
    hashes = COMMON["provenance"](
        __file__, {"commonSha256": COMMON_FILE, "lampCommonSha256": LAMP_FILE}, params
    )
    COMMON["check_expected"](hashes, globals().get("EXPECTED_SHA256"))
    hues = {key: srgb(value) for key, value in sorted(params["hues"].items())}

    shape, glass = Shape(), Shape()
    shell(params, shape, hues["body"])
    front_fittings(params, shape, glass, hues)
    lines = door_lines(params)
    livery(params, shape, hues, lines)
    doors(params, shape, hues, lines)
    roof(params, shape, hues)
    if params["style"] == "crew":
        tow_coupling(params, shape, hues)
    check_envelope(params, shape, glass)
    # after the envelope check: the class VI head stands ahead of the bumper face on its boom
    heads, solids = mirrors(params, hues)
    check_mirrors(params, solids)
    merge(shape, heads)
    lens = LAMP["lens_shape"](params["lenses"])
    check_lenses(params, shape, lens)
    return COMMON["export"](OUT_PATH, "cab-shell", hashes, [("cab", shape), ("cab-glass", glass), ("cab-lens", lens)])


RESULT = main()
