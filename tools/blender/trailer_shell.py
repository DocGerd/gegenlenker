"""THW trailer shell for the Gegenlenker mirrors (issue #133).

Run inside Blender with runpy.run_path(<this file>, init_globals={...}):
  PARAMS_PATH  path of tools/blender/params/<id>.trailer.json
  PARAMS_JSON  the same JSON as text; wins over PARAMS_PATH (for hosts that cannot read the path)
  OUT_PATH     where the raw .glb is written
  EXPECTED_SHA256  optional {"scriptSha256": ..., "commonSha256": ..., "lampCommonSha256": ...}; the run aborts on a mismatch

Vertex-coloured meshes, one node each (blender_common.py):
  "trailer"       in the trailer body frame, origin at the effective rear axle, +X forward
  "dolly"         in the dolly frame, origin at the turntable centre, +X forward (towards the drawbar eye)
  "drawbar"       in the dolly frame at its rest pitch (the eye at the jaw's height); the renderer
                  pitches it about the hinge axis (`dolly.kink`, `dolly.plateMid`, along Y)
  "trailer-lens"  the shell's own lamp lenses (`lenses`, src/render/lamp-layout.ts), when it has any
  "jockey"        a rigid trailer's jockey wheel tube and crank, in the body frame, upright in its
                  clamp; the renderer swings it about the clamp (`jockey.pivot`, along Y)
  "jockey-leg"    the leg and wheel telescoping out of that tube, let down to level ground; the
                  renderer winds it up the tube and swings it with it
Livery is colours only: no lettering, emblems or maker logos. Kinds: "low-loader" (a machine
transporter for a wheel loader: a dark plank deck between THW-blue side bands with four wheel troughs
under galvanised covers, a raised front section and a grated rear section sloping down to tall
aluminium ramps folded upright behind it, perforated treads forward and solid backs with ECE R70
plates; THW-blue side members, crossmembers and beams, lashing points, a rear lamp carrier,
galvanised boxes ahead of and between the tandem axles and retracted rear support legs) and "lafette"
(a bare swap-body chassis: black frame on I-beam rails, white side guard carrying the side contour and
marker lamps, silver toolbox and air tanks, brake chambers, four container locks with yellow heads,
a parking valve with a red knob behind the toolbox).
Both kinds have black half-shell mudguards over the body's tyres (not the dolly's: the deck leaves them
no room at the turntable) and a silver turntable ring: the lower race on the dolly plate, the upper
race under the frame. The low-loader's ramps hang on spring struts beside them; the lafette's axle
rides on trailing arms and air springs. The dolly carries its axle on leaf springs under a frame below
the plate, a brace joins its arms, and the two brake lines (left) and the cable (right) run along the
arms and over the hinge to the drawbar head, where the coupling heads (red supply, yellow control) and
the plug are parked: a static mesh cannot show them plugged into the truck.

A rigid-drawbar trailer ("light-mast": a THW-blue generator housing between the wheels of a central-axle tandem) exports
"trailer" (and its lenses), "jockey" and "jockey-leg" only, in the body frame: the housing with louvred doors between a frame of
rails and posts, the retracted light mast and its floodlight head standing in a well at the housing
front, the chassis rails, axles and mudguards, and the braced A-frame drawbar with its eye, overrun
coupling (bellows, handbrake lever) and the jockey wheel's clamp, at its level pose (the eye at `aFrame.eyeZ`). A "compressor" (a
THW-blue canopy on a single axle) exports the same way: square end frames carrying the lamps, a hood
with chamfered top edges and hinge lines over an anthracite tub, cooling louvres and a service door on
each side, an instrument door and the two air outlets on the front, and the same chassis and A-frame.

The shell stays inside the procedural trailer's footprint and clear of what the procedural detail
owns: the lamps (`mounts`, which need a face of the shell: the ramps, a lamp carrier), the underrun guard,
and the side marking on the deck slab's sides (the shell never passes the half width). Nothing
below the underside enters the swing of the dolly's tyres about the turntable.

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
# low-loader
MARKING_STEP = 0.05  # spacing of the side marking's coverage check
PLATE = 0.08  # deck plating
SIDE_MEMBER = (0.12, 0.06)  # width, and rise above the deck top
SKIRT = (0.12, 0.1)  # side members hang this much deeper, from this far ahead of the tandem tyres
STEP = 0.3  # length of the rise up to the front section
GRATE_DROP = 0.03  # the grating's pan lies this far below the bar tops
GRATE_BAR = 0.04
GRATE_PITCH = 0.12
PAN = 0.01
TROUGH = (0.9, 0.55, 0.06)  # wheel trough length, width and depth
TROUGH_AXLES = 2.2  # loader wheelbase: troughs straddle the main deck's middle
TROUGH_TRACK = 1.6
CROSS = (0.1, 0.1, 0.8)  # crossmember width, depth below the underside, pitch
CROSS_REACH = 0.75  # crossmembers stay inboard of the tyres
BEAM = ((0.38, 0.52), 0.15)  # main beams: lateral range, depth below the underside
LASHING = (0.08, 0.03, 1.0)  # lashing point length and height, pitch
LASHING_MARGIN = 0.4  # lashing points keep this much of the main deck's length clear, split between both ends
PLANK = (0.525, 5, 0.012)  # wooden centre band: half width, plank count, gap between planks
COVER_BAR = (0.04, 0.03, 0.1, 0.01)  # trough cover bar width, height, pitch, drop below the deck top
BOXES = (((1.25, 1.85), (-0.3, 0.15)), (0.78, 1.12), 0.3)  # x ranges, lateral range, bottom
LEG = (-1.95, 0.1, 0.07, 0.98, (0.2, 0.03), 0.36)  # x, sleeve and leg width, lateral centre, foot pad size and height, sleeve bottom
STRINGER = 0.08  # ramp side rails
RAMP_BACK = 0.012  # solid ramp back
TREAD = (0.02, 0.003, 0.04, 4, 0.16, 0.1)  # depth, row bars' set-back, bar width, columns, row pitch, start above the rear deck
TREAD_PAN = 0.04  # dark backing this far behind the tread
RAMP_CAP = 0.06
R70 = (0.45, 0.4, 0.5, 0.05, 0.006)  # plate width and height, top below the ramp top, red border, relief
HINGE = (0.12, 0.04, 0.08)  # hinge block width, reach below and above the rear deck
RAMP_STRUT = (0.045, 0.95, 0.55, (0.03, 0.014), 0.6)  # lateral centre off the ramp, upper end above the rear deck, lower end ahead of the ramp, barrel and rod radius, barrel's share of the length
# lafette; the lamp bar and side guard come from params["lafette"]
CROSS_WIDTH = 0.12
CROSS_DEPTH = 0.14
CROSS_PITCH = 1.0
FLANGE = (0.02, 0.04)  # rail flange thickness, web width
LOCKS = (1.06, 0.8, 5.853, 1.1295)  # front stop ahead of the turntable, stop to front lock, lock spacing (Krone datasheet drawing), lateral centre (ISO castings)
LOCK_CASTING = (0.16, 0.12, 0.06)  # length, width, height
LOCK_HEAD = ((0.1, 0.06), (0.05, 0.03), 0.07)  # base and top (length, width), height
LOCK_HANDLE = (0.02, 0.03)  # square section, reach outboard
STAY = (0.06, 0.2)  # width and reach inboard
TOOLBOX = ((1.3, 2.5), (0.6, 1.15), 0.4)  # x, y, height below the frame
AIR_TANK = (0.12, 0.85, 0.02)  # radius, length, clearance from the rail
AIR_TANKS = ((1.0, -1), (2.65, 1))  # rear end, side: clear of the toolbox and the side guard's stays
STRAP = (0.04, 0.006, 0.15)  # width, thickness, inset from the tank ends
BRAKE = (0.06, 0.16, 0.7)  # chamber radius, length behind the axle, lateral centre
AIR_SPRING = (0.5, 0.12, 0.08, 0.06, -0.28, ((0.08, 0.08), (0.11, 0.22)))  # hanger ahead of the axle and its length, arm width and height, bellows behind the axle, piston and bellows (radius, height)
VALVE = (0.04, (0.95, 1.07), (0.16, 0.06), (0.018, 0.03))  # parking valve block: depth behind the toolbox, lateral range, bottom and top below the frame, knob radius and length
# both kinds
MUDGUARD = (0.03, 0.01, 0.02, 10)  # gap over the tyre, thickness, lateral margin, lowest angle above the axle in degrees
RACE = (0.06, 0.04, 0.06)  # turntable race width, lower race height, upper race height
# light mast: render estimates (m)
FRAME = (0.02, 0.15, 0.08, 0.06)  # wall inset behind the frame, bottom and top rail height, post width
DOORS = 3  # door panels per side between the posts
LOUVRE = (0.03, 0.06, 0.01)  # slat height, pitch, depth off the wall
HANDLE = (0.12, 0.03, 0.012)  # door handle length, height, depth off the wall
WELL = (0.55, 0.45, 1.0)  # mast well: length behind the housing front, half width, depth below the top
MAST = (0.07, 0.09, 3)  # mast tube radius, collar radius, sections
HEAD = (0.8, 0.05, 0.18, 0.16, 0.06)  # crossbar length and section, floodlight width, height and depth
# compressor: render estimates (m)
CANOPY = (0.06, 0.15, 0.02, 0.12)  # end frame thickness, tub height, hood inset, top chamfer
VENT = (0.02, 0.035, 0.01)  # louvre slat height, pitch, depth off the hood
OUTLET = (0.025, 0.08, (0.25, 0.4), 0.25)  # valve radius, reach ahead of the front, lateral centres, height above the deck
# rigid drawbars
BELLOWS = ((0.06, 0.048, 0.06), 0.02)  # rib radii from the eye block's rear, rib length
HANDBRAKE = ((0.08, 0.2), 0.05, 0.14, 0.3, 50, (0.012, 0.018), 0.1)  # ratchet x range ahead of the coupler's rear and its height, pivot, lever length and lean back in degrees, rod and grip radius, grip length
BRACE = (0.45, 0.035)  # A-frame cross brace: share of the arms' length, radius
# dolly
LEAF = (0.62, 0.08, (0.46, 0.3), 0.03, 0.06)  # leaf springs: lateral centre, width, half length per leaf from the axle up, leaf height, hanger length
SUBFRAME = 0.06  # depth of the frame under the plate that the springs hang from
DOLLY_BRACE = (0.6, 0.035)  # share of the rear arms' length, radius
LINES = (0.012, 0.014, 0.003, (0.2, 0.9))  # brake line and cable radius, the two lines' offset above and below the arm's axis, clearance off the knuckle, run along the rear arm
PARKED = ((0.02, 0.07), 0.045, 0.025, 0.02, (0.02, 0.012))  # coupling heads on the drawbar head: start ahead of its rear and length, reach off its side, centres above and below the eye, half height, cover radius and depth
PLUG = (0.024, 0.09, 0.028, 0.015)  # the cable's plug: radius and length, collar radius and length
SEGMENTS = 16
TUBE_SEGMENTS = 8
COIL_SEGMENTS = 6
COIL_STEPS = 10  # tube pieces per turn


def swing_radius(p):
    """Plan radius about the turntable of the dolly's tyre corners, which sweep as the body turns."""
    d = p["dolly"]
    return math.hypot(abs(d["axleX"]) + p["wheelRadius"], p["track"] / 2 + p["wheelWidth"] / 2)


def mirror(side, a, b):
    """Lateral range (a, b) measured outward from the centreline, on the side +1 (left) or -1."""
    return (a, b) if side > 0 else (-b, -a)


def sloped(shape, xs, bottoms, tops, y, colour):
    """A beam between upright ends at xs[0] and xs[1], its bottom and top edges straight between them."""
    (xa, xb), (ba, bb), (ta, tb) = xs, bottoms, tops
    # the "zx" frame takes (z, x) pairs and extrudes along y
    shape.prism([(ba, xa), (bb, xb), (tb, xb), (ta, xa)], y[0], y[1], colour, frame="zx")


def troughs(p, start, end):
    """Plan rectangles of the four wheel troughs, centred on the main deck."""
    length, width, _ = TROUGH
    mid = (start + end) / 2
    out = []
    for xc in (mid - TROUGH_AXLES / 2, mid + TROUGH_AXLES / 2):
        for yc in (-TROUGH_TRACK / 2, TROUGH_TRACK / 2):
            out.append(((xc - length / 2, xc + length / 2), (yc - width / 2, yc + width / 2)))
    return out


def plating(shape, xs, ys, holes, z, colour):
    """Deck plating over xs by ys with rectangular holes, laid as the grid cells outside them."""
    for hx, hy in holes:
        if hx[0] < xs[0] - EPS or hx[1] > xs[1] + EPS or hy[0] < ys[0] - EPS or hy[1] > ys[1] + EPS:
            raise ValueError("a wheel trough leaves the deck plating")
    cuts_x = sorted({xs[0], xs[1], *(c for (x, _) in holes for c in x)})
    cuts_y = sorted({ys[0], ys[1], *(c for (_, y) in holes for c in y)})
    for x0, x1 in zip(cuts_x, cuts_x[1:]):
        for y0, y1 in zip(cuts_y, cuts_y[1:]):
            inside = any(hx[0] <= x0 + EPS and x1 <= hx[1] + EPS and hy[0] <= y0 + EPS and y1 <= hy[1] + EPS for hx, hy in holes)
            if not inside:
                shape.box((x0, x1), (y0, y1), z, colour)


def deck_low_loader(p, shape, hues):
    hw, rear, front = p["width"] / 2, p["rearX"], p["frontX"]
    under, deck = p["underside"], p["deck"]
    d = p["lowLoader"]
    base, wood, silver, black = hues["base"], hues["wood"], hues["silver"], hues["black"]
    drop = deck - d["rearDeck"]
    width, rise = SIDE_MEMBER
    inner = hw - width
    step = d["frontStart"] - STEP
    # beams below the underside end clear of the dolly tyres' swing
    reach = p["dolly"]["turntableX"] - swing_radius(p) - p["swingMargin"] - 0.05
    skirt = (max(p["rearAxleXs"]) + p["wheelRadius"] + SKIRT[1], reach)
    order = (rear, d["carrierX"], d["slopeEnd"], d["slopeEnd"] + GRATE_BAR, d["slopeStart"], skirt[0], skirt[1], step, d["frontStart"], front)
    if any(a >= b for a, b in zip(order, order[1:])) or d["slopeStart"] + CROSS[0] >= reach or step - d["slopeStart"] < LASHING_MARGIN:
        raise ValueError("the low-loader's deck breaks are out of order or leave too little room")

    # side members, following the deck: sloped rear, main deck, step and raised front; between the
    # tandem's mudflaps and the dolly's swing they hang deeper
    for side in (-1, 1):
        y = mirror(side, inner, hw)
        shape.box((d["carrierX"], d["slopeEnd"]), y, (under - drop, d["rearDeck"] + rise), base)
        sloped(shape, (d["slopeEnd"], d["slopeStart"]), (under - drop, under), (d["rearDeck"] + rise, deck + rise), y, base)
        shape.box((d["slopeStart"], skirt[0]), y, (under, deck + rise), base)
        shape.box(skirt, y, (under - SKIRT[0], deck + rise), base)
        shape.box((skirt[1], step), y, (under, deck + rise), base)
        sloped(shape, (step, d["frontStart"]), (under, under), (deck + rise, d["frontDeck"] + rise), y, base)
        shape.box((d["frontStart"], front), y, (under, d["frontDeck"] + rise), base)
    shape.box((front - 0.1, front), (-inner, inner), (under, d["frontDeck"]), base)

    # lamp carrier across the rear, the ramps' hinges just ahead of it
    shape.box((rear, d["carrierX"]), (-hw, hw), (under, d["carrierTop"]), base)

    # main deck: wooden planks on a dark pan between steel side bands, whose wheel troughs carry
    # galvanised grid covers; then the step and the raised front section
    holes = troughs(p, d["slopeStart"], step)
    band, planks, gap = PLANK
    if not all(band <= min(abs(y[0]), abs(y[1])) + EPS for _, y in holes):
        raise ValueError("a wheel trough reaches into the plank band")
    main = (d["slopeStart"], step)
    shape.box(main, (-band, band), (deck - PLATE - PAN, deck - PLATE), black)
    plank = (2 * band - (planks - 1) * gap) / planks
    for i in range(planks):
        y0 = -band + i * (plank + gap)
        shape.box(main, (y0, y0 + plank), (deck - PLATE, deck), wood)
    for side in (-1, 1):
        own = [h for h in holes if h[1][0] * side > 0]
        plating(shape, main, mirror(side, band, inner), own, (deck - PLATE, deck), base)
    trough_floor = deck - TROUGH[2]
    bar_w, bar_h, bar_pitch, bar_drop = COVER_BAR
    for x, y in holes:
        shape.box(x, y, (trough_floor - PAN, trough_floor), black)
        bars = int((x[1] - x[0] - bar_w) / bar_pitch + EPS) + 1
        lead = (x[1] - x[0] - bar_w - (bars - 1) * bar_pitch) / 2
        for i in range(bars):
            bx = x[0] + lead + i * bar_pitch
            shape.box((bx, bx + bar_w), y, (deck - bar_drop - bar_h, deck - bar_drop), silver)
    sloped(shape, (step, d["frontStart"]), (deck - PLATE, d["frontDeck"] - PLATE), (deck, d["frontDeck"]), (-inner, inner), base)
    shape.box((d["frontStart"], front - 0.1), (-inner, inner), (d["frontDeck"] - PLATE, d["frontDeck"]), base)

    # rear section: a grating over a black pan, sloping down to the ramps
    run = d["slopeStart"] - d["slopeEnd"]

    def top_at(x):
        return d["rearDeck"] + drop * (x - d["slopeEnd"]) / run

    sloped(
        shape,
        (d["slopeEnd"], d["slopeStart"]),
        (d["rearDeck"] - GRATE_DROP - PAN, deck - GRATE_DROP - PAN),
        (d["rearDeck"] - GRATE_DROP, deck - GRATE_DROP),
        (-inner, inner),
        black,
    )
    bars = int((run - GRATE_BAR) / GRATE_PITCH + EPS) + 1
    for i in range(bars):
        x = d["slopeEnd"] + i * GRATE_PITCH
        z = top_at(x + GRATE_BAR / 2)
        shape.box((x, x + GRATE_BAR), (-inner, inner), (z - GRATE_DROP, z), base)

    # structure below the deck: crossmembers, two main beams and the axles
    cross_w, cross_d, pitch = CROSS
    span = reach - d["slopeStart"] - cross_w
    count = max(2, round(span / pitch) + 1)
    for i in range(count):
        x = d["slopeStart"] + span * i / (count - 1)
        shape.box((x, x + cross_w), (-CROSS_REACH, CROSS_REACH), (under - cross_d, deck - PLATE - PAN), base)
    (beam_in, beam_out), beam_d = BEAM
    for side in (-1, 1):
        shape.box((d["slopeStart"], reach), mirror(side, beam_in, beam_out), (under - beam_d, deck - PLATE - PAN), base)
    for x in p["rearAxleXs"]:
        shape.box((x - p["axleHalf"], x + p["axleHalf"]), (-p["track"] / 2, p["track"] / 2), p["axleZ"], black)
    mudguards(p, shape, under, black)
    if p["dolly"]["turntableX"] - p["dolly"]["plateRadius"] < d["frontStart"]:
        raise ValueError("the turntable ring reaches back past the raised front section")
    upper_race(p, shape, silver, base, d["frontDeck"] - PLATE)

    # lashing points along the side members' tops
    length, height, spacing = LASHING
    count = int((step - d["slopeStart"] - LASHING_MARGIN) / spacing + EPS) + 1
    for i in range(count):
        x = d["slopeStart"] + LASHING_MARGIN / 2 + i * spacing
        for side in (-1, 1):
            shape.box((x, x + length), mirror(side, inner + 0.02, hw - 0.02), (deck + rise, deck + rise + height), black)

    boxes(p, shape, silver, black)
    leg_top = top_at(LEG[0] + LEG[1]) - GRATE_DROP - PAN
    support_legs(p, shape, silver, leg_top)
    ramps(p, shape, hues)


def boxes(p, shape, silver, black):
    """Galvanised boxes under the deck, ahead of and between the tandem's axles, clear of tyres and flaps."""
    xs, (y0, y1), bottom = BOXES
    under = p["underside"]
    for x0, x1 in xs:
        for side in (-1, 1):
            shape.box((x0, x1), mirror(side, y0, y1), (bottom, under), silver)
            # the lid's seam and latch on the outer face
            face = mirror(side, y1, y1 + 0.005)
            shape.box((x0 + 0.02, x1 - 0.02), face, (under - 0.07, under - 0.06), black)
            mid = (x0 + x1) / 2
            shape.box((mid - 0.04, mid + 0.04), face, (under - 0.12, under - 0.07), black)


def support_legs(p, shape, silver, top):
    """Galvanised rear support legs, retracted: a sleeve from the sloped deck, the inner leg and its foot pad."""
    x, outer, leg, yc, (pad, pad_h), sleeve = LEG
    foot = p["axleZ"][0] + 0.01
    cx = x + outer / 2
    for side in (-1, 1):
        y = side * yc
        shape.box((x, x + outer), (y - outer / 2, y + outer / 2), (sleeve, top), silver)
        shape.box((cx - leg / 2, cx + leg / 2), (y - leg / 2, y + leg / 2), (foot + pad_h, sleeve), silver)
        shape.box((cx - pad / 2, cx + pad / 2), (y - pad / 2, y + pad / 2), (foot, foot + pad_h), silver)


def ramps(p, shape, hues):
    """Aluminium ramps folded upright between the lamp carrier and the sloped deck: a perforated tread
    faces forward, a solid back with an ECE R70 plate faces rearward."""
    d, ramp = p["lowLoader"], p["ramp"]
    silver, black = hues["silver"], hues["black"]
    back, front = d["carrierX"], d["slopeEnd"]
    xs = (back, front)
    z0, top = d["rearDeck"], d["rampTop"]
    depth, set_back, bar, columns, pitch, start = TREAD
    hinge_w, below, above = HINGE
    width, height, below_top, border, relief = R70
    rows = int((top - RAMP_CAP - z0 - start - bar) / pitch + EPS)
    if rows < 1:
        raise ValueError("the folded ramps are too short for a tread row")
    tread = (z0 + start, z0 + start + rows * pitch + bar)
    for side in (-1, 1):
        a, b = ramp["gap"], ramp["gap"] + ramp["width"]
        for y in (mirror(side, a, a + STRINGER), mirror(side, b - STRINGER, b)):
            shape.box(xs, y, (z0, top), silver)
        inner = (a + STRINGER, b - STRINGER)
        shape.box((back, back + RAMP_BACK), mirror(side, *inner), (z0, top - RAMP_CAP), silver)
        pan = front - depth - TREAD_PAN
        shape.box((pan, pan + PAN), mirror(side, *inner), tread, black)
        # the tread: row bars set back behind full-height column bars, the holes between them
        for k in range(rows + 1):
            z = tread[0] + k * pitch
            shape.box((front - depth, front - set_back), mirror(side, *inner), (z, z + bar), silver)
        hole = (inner[1] - inner[0] - (columns + 1) * bar) / columns
        for k in range(columns + 1):
            y = inner[0] + k * (hole + bar)
            shape.box((front - depth, front), mirror(side, y, y + bar), tread, silver)
        shape.box(xs, mirror(side, a, b), (top - RAMP_CAP, top), silver)
        for inset in (0.02, ramp["width"] - hinge_w - 0.02):
            # proud of the stringers' and back's faces, which it would otherwise share
            shape.box((back - 0.005, front + 0.005), mirror(side, a + inset, a + inset + hinge_w), (z0 - below, z0 + above), black)
        # spring strut outboard of the ramp, from a lug on its stringer down to the sloped deck
        off, up, ahead, (barrel, rod), share = RAMP_STRUT
        yc = b + off
        upper = (front + barrel, side * yc, z0 + up)
        slope = (p["deck"] - z0) / (d["slopeStart"] - front)
        lower = (front + ahead, side * yc, z0 + slope * ahead + rod)
        knee = tuple(u + share * (v - u) for u, v in zip(upper, lower))
        shape.box((back + 0.02, front + 2 * barrel), mirror(side, b, yc + barrel), (z0 + up - 0.04, z0 + up + 0.04), silver)
        shape.tube(upper, knee, barrel, black, TUBE_SEGMENTS)
        shape.tube(knee, lower, rod, silver, COIL_SEGMENTS)
        shape.box((lower[0] - 0.04, lower[0] + 0.04), mirror(side, yc - barrel, yc + barrel), (lower[2] - rod - 0.02, lower[2] + 0.03), hues["base"])
        # ECE R70 marking plate on the back: a yellow field in a red border
        mid, plate_top = (a + b) / 2, top - below_top
        span, rise = (mid - width / 2, mid + width / 2), (plate_top - height, plate_top)
        shape.box((back - relief / 2, back), mirror(side, *span), rise, hues["red"])
        field = ((span[0] + border, span[1] - border), (rise[0] + border, rise[1] - border))
        shape.box((back - relief, back - relief / 2), mirror(side, *field[0]), field[1], hues["yellow"])


def side_marking(p, shape, side, outer, span, hues):
    """ECE R48 side contour on the guard's top bar, which stands in for the swap body's; its marker lamps are lenses."""
    mark, guard = p["marking"], p["lafette"]
    x0, x1 = span[0] + mark["endMargin"], span[1] - mark["endMargin"]
    z_mid = sum(guard["guardBars"][-1]) / 2
    strip = (z_mid - mark["strip"] / 2, z_mid + mark["strip"] / 2)
    relief = guard["markRelief"][0]
    across = (outer, outer + relief) if side > 0 else (-outer - relief, -outer)
    shape.box((x0, x1), across, strip, hues["contour"])


def deck_lafette(p, shape, hues):
    hw, rear, front = p["width"] / 2, p["rearX"], p["frontX"]
    z0, deck = p["underside"], p["deck"]
    base, white, silver, yellow = hues["base"], hues["white"], hues["silver"], hues["yellow"]
    dark = hues.get("black", base)
    rail = p["rail"]
    flange, web = FLANGE
    for side in (-1, 1):
        yc = side * rail["halfGap"]
        y = (yc - rail["width"] / 2, yc + rail["width"] / 2)
        shape.box((rear, front), y, (z0, z0 + flange), base)
        shape.box((rear, front), (yc - web / 2, yc + web / 2), (z0 + flange, deck - flange), base)
        shape.box((rear, front), y, (deck - flange, deck), base)
    reach = hw - 0.1
    span = front - rear - CROSS_WIDTH
    count = int(span / CROSS_PITCH + EPS) + 1
    for i in range(count + 1):
        x = rear + span * i / count
        shape.box((x, x + CROSS_WIDTH), (-reach, reach), (deck - CROSS_DEPTH, deck), base)
    guard = p["lafette"]
    bar = guard["lampBar"]
    # the frame's depth only: a swap body sets down over the whole deck
    shape.box((rear, rear + bar["depth"]), (-hw, hw), (z0, deck), base)
    container_locks(p, shape, base, yellow, silver)
    start, end = guard["guardSpan"]
    bars = guard["guardBars"]
    stay_w, stay_reach = STAY
    for side in (-1, 1):
        inner, outer = hw - guard["guardY"][0], hw - guard["guardY"][1]
        y = (inner, outer) if side > 0 else (-outer, -inner)
        for z in bars:
            shape.box((start, end), y, z, white)
        reach_y = (outer - stay_reach, outer + 0.01)
        stay_y = reach_y if side > 0 else (-reach_y[1], -reach_y[0])
        for x in (start + 0.03, (start + end) / 2, end - stay_w - 0.03):
            shape.box((x, x + stay_w), stay_y, (bars[0][0] + 0.02, deck - CROSS_DEPTH), base)
        side_marking(p, shape, side, outer, (start, end), hues)
    for x, y, z in p["brackets"]:
        shape.box(x, y, z, base)
    (x0, x1), (y0, y1), drop = TOOLBOX
    shape.box((x0, x1), (y0, y1), (z0 - drop, z0), silver)
    shape.box((1.85, 1.95), (y1, y1 + 0.02), (z0 - drop + 0.1, z0 - drop + 0.2), base)
    # parking and release valve behind the toolbox, its red and black knobs outboard
    depth, (vy0, vy1), (low, high), (knob, reach_out) = VALVE
    shape.box((x0 - depth, x0), (vy0, vy1), (z0 - low, z0 - high), base)
    for z, hue in ((z0 - high - 0.03, hues["red"]), (z0 - low + 0.03, dark)):
        shape.tube((x0 - depth / 2, vy1, z), (x0 - depth / 2, vy1 + reach_out, z), knob, hue, TUBE_SEGMENTS)
    for x in p["rearAxleXs"]:
        shape.box((x - p["axleHalf"], x + p["axleHalf"]), (-p["track"] / 2, p["track"] / 2), p["axleZ"], base)
    # after the axles, so a misplaced axle reports its own fault first
    brake_chambers(p, shape, p["rearAxleXs"], dark)
    air_springs(p, shape, base, silver, dark)
    top = mudguards(p, shape, deck - CROSS_DEPTH, dark)
    if top is not None:
        # a stay from the rail out to each mudguard's crown
        rail_out = rail["halfGap"] + rail["width"] / 2
        for x in p["rearAxleXs"]:
            for side in (-1, 1):
                shape.box((x - 0.03, x + 0.03), mirror(side, rail_out, p["track"] / 2), (top - MUDGUARD[1], z0 + 0.04), dark)
    air_tanks(p, shape, silver, dark)
    upper_race(p, shape, silver)


def container_locks(p, shape, base, yellow, silver):
    """Four container locks on 20 ft centres, each pair on its own crossmember: a casting, a tapered head
    and a handle outboard."""
    stop, front_offset, spacing, yc = LOCKS
    length, width, height = LOCK_CASTING
    head_base, head_top, head_h = LOCK_HEAD
    handle, reach = LOCK_HANDLE
    deck, span = p["deck"], p["width"] / 2 - 0.1
    front = p["dolly"]["turntableX"] + stop - front_offset
    if front + length / 2 > p["frontX"]:
        raise ValueError("the front container lock passes the deck front")
    for xc in (front, front - spacing):
        shape.box((xc - length / 2, xc + length / 2), (-span, span), (deck - CROSS_DEPTH, deck), base)
        for side in (-1, 1):
            y = side * yc
            shape.box((xc - length / 2, xc + length / 2), (y - width / 2, y + width / 2), (deck, deck + height), base)
            frustum(shape, (xc, y), head_base, head_top, (deck + height, deck + height + head_h), yellow)
            shape.box((xc - handle / 2, xc + handle / 2), mirror(side, yc + width / 2, yc + width / 2 + reach), (deck + 0.02, deck + 0.02 + handle), silver)


def frustum(shape, centre, base, top, z, colour):
    """A rectangular frustum about a vertical axis; base and top are (length, width)."""
    cx, cy = centre
    verts = []
    for (length, width), h in ((base, z[0]), (top, z[1])):
        verts += [(cx - length / 2, cy - width / 2, h), (cx + length / 2, cy - width / 2, h), (cx + length / 2, cy + width / 2, h), (cx - length / 2, cy + width / 2, h)]
    faces = [(3, 2, 1, 0), (4, 5, 6, 7)] + [(i, (i + 1) % 4, 4 + (i + 1) % 4, 4 + i) for i in range(4)]
    shape.add(verts, faces, colour)


def air_tanks(p, shape, silver, dark):
    """Air tanks hung beside the rails below the frame, each on two strapped brackets."""
    radius, length, clearance = AIR_TANK
    strap_w, strap_t, inset = STRAP
    rail_out = p["rail"]["halfGap"] + p["rail"]["width"] / 2
    yc = rail_out + clearance + radius
    zc = p["underside"] - clearance - radius
    for x0, side in AIR_TANKS:
        y = side * yc
        shape.tube((x0, y, zc), (x0 + length, y, zc), radius, silver, 12)
        for x in (x0 + inset, x0 + length - inset - strap_w):
            shape.tube((x, y, zc), (x + strap_w, y, zc), radius + strap_t, dark, 12)
            shape.box((x, x + strap_w), mirror(side, rail_out, yc), (zc, p["underside"]), dark)


def air_springs(p, shape, base, silver, dark):
    """Under each rail: a hanger ahead of the axle, a trailing arm over it and an air spring behind it, up to the rail."""
    ahead, length, width, height, behind, ((piston, piston_h), (bellows, bellows_h)) = AIR_SPRING
    yc, top, under = p["rail"]["halfGap"], p["axleZ"][1], p["underside"]
    seat = top + height
    if seat + piston_h + bellows_h > under - 0.02:
        raise ValueError("no room for the air springs under the rails")
    for x in p["rearAxleXs"]:
        for side in (-1, 1):
            y = mirror(side, yc - width / 2, yc + width / 2)
            shape.box((x + ahead - length / 2, x + ahead + length / 2), y, (top, under), base)
            shape.box((x + behind - bellows, x + ahead - length / 2), y, (top, seat), base)
            xc = x + behind
            shape.tube((xc, side * yc, seat), (xc, side * yc, seat + piston_h), piston, silver, 12)
            shape.tube((xc, side * yc, seat + piston_h), (xc, side * yc, seat + piston_h + bellows_h), bellows, dark, 12)
            shape.box((xc - piston, xc + piston), y, (seat + piston_h + bellows_h, under), base)


def brake_chambers(p, shape, axles, colour):
    """A brake chamber behind each axle, inboard of the tyres."""
    radius, length, yc = BRAKE
    zc = sum(p["axleZ"]) / 2
    for x in axles:
        back = x - p["axleHalf"]
        for side in (-1, 1):
            shape.tube((back, side * yc, zc), (back - length, side * yc, zc), radius, colour, TUBE_SEGMENTS)


def mudguards(p, shape, ceiling, colour):
    """Half-shell mudguards over the body's tyres, split around the crown where the structure above
    leaves no room over the tread; returns the crown's height when whole, else None."""
    gap, thickness, margin, low = MUDGUARD
    cz = p["wheelRadius"]
    radii = (cz + gap, cz + gap + thickness)
    crown = cz + radii[1]
    if crown <= ceiling:
        spans = [(low, 180 - low)]
    else:
        clip = math.degrees(math.asin((ceiling - cz) / radii[1]))
        if clip <= low:
            raise ValueError("no room for the mudguards under the deck")
        spans = [(low, clip), (180 - clip, 180 - low)]
    half = p["wheelWidth"] / 2 + margin
    for x in p["rearAxleXs"]:
        for side in (-1, 1):
            for a0, a1 in spans:
                segments = max(2, round((a1 - a0) / 12))
                shape.arch((x, cz), radii, (a0, a1), mirror(side, p["track"] / 2 - half, p["track"] / 2 + half), colour, segments)
    return crown if len(spans) == 1 else None


def upper_race(p, shape, colour, spacer_colour=None, mount=None):
    """The turntable's upper race under the frame, above the bearing gap over the dolly plate, and a spacer
    ring up to `mount` where the frame above starts higher; rings about the turntable axis clear the dolly
    at every turntable angle."""
    d = p["dolly"]
    width, _, height = RACE
    bore, outer = 2 * (d["plateRadius"] - width), 2 * d["plateRadius"]
    top = p["underside"] + height
    ring(shape, (d["turntableX"], 0.0, top - height / 2), bore, outer, height, colour)
    if mount is not None and mount > top + EPS:
        ring(shape, (d["turntableX"], 0.0, (top + mount) / 2), bore, outer, mount - top, spacer_colour)


def arm_y(d):
    """Lateral offset of each arm at the hinge, on the line from the turntable end to the eye."""
    return d["spread"] * (1 - d["kink"] / d["eyeX"])


def dolly(p, shape, hues):
    """The dolly's frame up to the drawbar hinge: rear arms, hinge knuckles and pin, plate under the
    turntable's lower race, post, axle and brake chambers."""
    d, b = p["dolly"], p["drawbar"]
    base = hues["base"]
    dark = hues.get("black", base)
    kink, mid, half = d["kink"], d["plateMid"], arm_y(d)
    knuckle, knuckle_half = b["knuckle"]
    for side in (-1, 1):
        shape.tube((0.0, side * d["spread"], mid), (kink, side * half, mid), d["armRadius"], base, TUBE_SEGMENTS)
        y = side * half
        shape.tube((kink, y - knuckle_half, mid), (kink, y + knuckle_half, mid), knuckle, dark, TUBE_SEGMENTS)
    shape.tube((kink, -half, mid), (kink, half, mid), b["hingeRadius"], dark, TUBE_SEGMENTS)
    outline = [
        (d["plateRadius"] * math.cos(2 * math.pi * i / SEGMENTS), d["plateRadius"] * math.sin(2 * math.pi * i / SEGMENTS))
        for i in range(SEGMENTS)
    ]
    width, height, _ = RACE
    shape.prism(outline, d["plateBottom"], d["plateTop"] - height, base)
    ring(shape, (0.0, 0.0, d["plateTop"] - height / 2), 2 * (d["plateRadius"] - width), 2 * d["plateRadius"], height, hues["silver"])
    ax, post = d["axleX"], d["postHalf"]
    shape.box((ax - post, ax + post), (-post, post), (p["axleZ"][1], d["plateBottom"]), base)
    shape.box((ax - p["axleHalf"], ax + p["axleHalf"]), (-p["track"] / 2, p["track"] / 2), p["axleZ"], dark)
    brake_chambers(p, shape, [ax], dark)
    leaf_springs(p, shape, base, dark)
    at, radius = DOLLY_BRACE
    ends = [(at * kink, side * (d["spread"] + at * (half - d["spread"])), mid) for side in (-1, 1)]
    shape.tube(ends[0], ends[1], radius, base, TUBE_SEGMENTS)
    radius, _, _, (t0, t1) = LINES
    for side, dz in LINE_RUNS:
        a, b = (0.0, side * d["spread"], mid + dz), (kink, side * half, mid + dz)
        off = d["armRadius"] + radius
        hose(shape, [beside(a, b, t0, side, off), beside(a, b, t1, side, off), hinge_point(p, side, dz)], radius, dark)


def leaf_springs(p, shape, base, dark):
    """A frame under the plate, and on each side a leaf spring over the axle hung from it."""
    d = p["dolly"]
    yc, width, halves, leaf, hanger = LEAF
    ax, z = d["axleX"], p["axleZ"][1]
    frame = (d["plateBottom"] - SUBFRAME, d["plateBottom"])
    if z + leaf * len(halves) > frame[0] + EPS:
        raise ValueError("no room for the dolly's springs under its plate")
    inner = yc - width / 2
    for side in (-1, 1):
        y = mirror(side, inner, yc + width / 2)
        shape.box((ax - halves[0], ax + halves[0]), y, frame, base)
        for k, half in enumerate(halves):
            shape.box((ax - half, ax + half), y, (z + k * leaf, z + (k + 1) * leaf), dark)
        for end in (-1, 1):
            x = sorted((ax + end * halves[0], ax + end * (halves[0] - hanger)))
            shape.box(x, y, (z + leaf, frame[0]), base)
    for end in (-1, 1):
        x = sorted((ax + end * halves[0], ax + end * (halves[0] - hanger)))
        shape.box(x, (-inner, inner), frame, base)


# (side, height off the arm's axis): the two brake lines along the left arm, the cable along the right
LINE_RUNS = ((1, LINES[1]), (1, -LINES[1]), (-1, 0.0))


def beside(a, b, t, side, offset):
    """The point at `t` along the arm a -> b, `offset` off its axis in plan, outboard on `side`."""
    dx, dy = b[0] - a[0], b[1] - a[1]
    length = math.hypot(dx, dy)
    return (a[0] + t * dx - side * offset * dy / length, a[1] + t * dy + side * offset * dx / length, a[2] + t * (b[2] - a[2]))


def hinge_point(p, side, dz):
    """Where a line crosses from the dolly to the drawbar: on the hinge axis outboard of the knuckle, so the pitch does not part it."""
    d = p["dolly"]
    radius, _, clearance, _ = LINES
    return (d["kink"], side * (arm_y(d) + p["drawbar"]["knuckle"][1] + radius + clearance), d["plateMid"] + dz)


def hose(shape, points, radius, colour):
    for a, b in zip(points, points[1:]):
        shape.tube(a, b, radius, colour, COIL_SEGMENTS)


def ring(shape, centre, bore, width, thickness, colour):
    """A flat ring about a vertical axis (the Zugöse, the turntable races), its bore and rim shaded round."""
    cx, cy, cz = centre
    r_in, r_out = bore / 2, width / 2
    z0, z1 = cz - thickness / 2, cz + thickness / 2
    n = SEGMENTS
    unit = [(math.cos(2 * math.pi * i / n), math.sin(2 * math.pi * i / n)) for i in range(n)]
    verts = []
    for r in (r_out, r_in):
        for z in (z0, z1):
            verts.extend((cx + r * u, cy + r * v, z) for u, v in unit)
    out_lo, out_hi, in_lo, in_hi = (k * n for k in range(4))
    faces, normals = [], []
    for i in range(n):
        j = (i + 1) % n
        faces.append((out_hi + i, out_hi + j, in_hi + j, in_hi + i))
        normals.append(None)
        faces.append((out_lo + j, out_lo + i, in_lo + i, in_lo + j))
        normals.append(None)
        faces.append((out_lo + i, out_lo + j, out_hi + j, out_hi + i))
        normals.append([(unit[k][0], unit[k][1], 0.0) for k in (i, j, j, i)])
        faces.append((in_lo + j, in_lo + i, in_hi + i, in_hi + j))
        normals.append([(-unit[k][0], -unit[k][1], 0.0) for k in (j, i, i, j)])
    shape.add(verts, faces, colour, normals)


def coil(shape, axis_x, axis_z, length, radius, wire, turns, colour):
    """A torsion spring wound about the lateral hinge axis; returns the point where its forward leg starts."""
    steps = COIL_STEPS * turns
    points = []
    for k in range(steps + 1):
        a = 2 * math.pi * k / COIL_STEPS
        points.append((axis_x + radius * math.cos(a), -length / 2 + length * k / steps, axis_z + radius * math.sin(a)))
    for p0, p1 in zip(points, points[1:]):
        shape.tube(p0, p1, wire, colour, COIL_SEGMENTS)
    return points[-1]


def drawbar(p, shape, hues):
    """The drawbar ahead of the hinge: front arms, head, damper sleeve, shank, the eye and the Haltefeder."""
    d, b = p["dolly"], p["drawbar"]
    base, silver = hues["base"], hues["silver"]
    dark = hues.get("black", base)
    kink, mid, half = d["kink"], d["plateMid"], arm_y(d)
    ex, ez = d["eyeX"], d["eyeZ"]
    eye = b["eye"]
    head_length, head_half_width, head_half_height = b["head"]
    rear = ex - eye["shank"]  # the shank's tip behind the eye is what enters the funnel
    front = rear + head_length
    knuckle, knuckle_half = b["knuckle"]
    if rear - d["armRadius"] < kink + knuckle:
        raise ValueError("the drawbar head reaches back to the hinge")
    tip = head_half_width - d["armRadius"]
    for side in (-1, 1):
        shape.tube((kink, side * half, mid), (rear + d["armRadius"], side * tip, ez), d["armRadius"], base, TUBE_SEGMENTS)
    shape.box((rear, front), (-head_half_width, head_half_width), (ez - head_half_height, ez + head_half_height), base)
    sleeve_length, sleeve_radius = b["sleeve"]
    shape.tube((front, 0.0, ez), (front + sleeve_length, 0.0, ez), sleeve_radius, dark, TUBE_SEGMENTS)
    rim = eye["width"] / 2
    shape.tube((front + sleeve_length, 0.0, ez), (ex - rim + b["shankOverlap"], 0.0, ez), b["shankRadius"], dark, TUBE_SEGMENTS)
    ring(shape, (ex, 0.0, ez), eye["bore"], eye["width"], eye["thickness"], silver)
    length, radius, wire, turns = b["spring"]
    if length / 2 + wire > half - knuckle_half or radius - wire < b["hingeRadius"]:
        raise ValueError("the Haltefeder does not fit between the arms around the hinge pin")
    start = coil(shape, kink, mid, length, radius, wire, turns, silver)
    shape.tube(start, (rear, 0.0, ez - head_half_height / 2), wire, silver, COIL_SEGMENTS)
    # the lines from the hinge along the outside of the arms to the head's sides
    radius, _, _, _ = LINES
    (lead, body), reach, rise, body_half, (cover, depth) = PARKED
    for side, dz in LINE_RUNS:
        a, b = (kink, side * half, mid + dz), (rear + d["armRadius"], side * tip, ez + dz)
        end = (rear + lead, side * (head_half_width + reach / 2), ez + (math.copysign(rise, dz) if dz else 0.0))
        hose(shape, [hinge_point(p, side, dz), beside(a, b, 0.5, side, d["armRadius"] + radius), end], radius, dark)
    # parked on the left: the coupling heads, covers outboard; on the right: the cable's plug
    for up, hue in ((1, hues["red"]), (-1, hues["yellow"])):
        zc = ez + up * rise
        shape.box((rear + lead, rear + lead + body), (head_half_width, head_half_width + reach), (zc - body_half, zc + body_half), dark)
        xc = rear + lead + body / 2
        shape.tube((xc, head_half_width + reach, zc), (xc, head_half_width + reach + depth, zc), cover, hue, 10)
    plug, plug_length, collar, collar_length = PLUG
    y = -(head_half_width + reach / 2)
    shape.tube((rear + lead, y, ez), (rear + lead + plug_length, y, ez), plug, dark, TUBE_SEGMENTS)
    shape.tube((rear + lead + plug_length, y, ez), (rear + lead + plug_length + collar_length, y, ez), collar, silver, TUBE_SEGMENTS)


def swing_gap(p, xs, ys):
    """Plan distance from the turntable to a face's footprint, less the dolly tyres' swing radius."""
    tx = p["dolly"]["turntableX"]
    dx = max(xs[0] - tx, 0.0, tx - xs[1])
    dy = max(ys[0], 0.0, -ys[1])
    return math.hypot(dx, dy) - swing_radius(p)


def inside(poly, x, z, tol=1e-5):
    """Whether (x, z) lies in the convex polygon, within tol."""
    signs = set()
    for (x0, z0), (x1, z1) in zip(poly, poly[1:] + poly[:1]):
        length = math.hypot(x1 - x0, z1 - z0)
        if length < EPS:
            continue
        cross = ((x1 - x0) * (z - z0) - (z1 - z0) * (x - x0)) / length
        if abs(cross) > tol:
            signs.add(cross > 0)
    return len(signs) < 2


def check_marking(p, shape):
    """The side marking, which follows the deck down its slope, keeps a face on each side to sit on."""
    d, mark, hw = p["lowLoader"], p["marking"], p["width"] / 2
    centre = (p["deck"] + p["underside"]) / 2
    half = max(mark["strip"], min(mark["markerHeight"], p["deck"] - p["underside"])) / 2
    start, end = p["rearX"] + mark["endMargin"], p["frontX"] - mark["endMargin"]
    steps = math.ceil((end - start) / MARKING_STEP)
    for side in (-1, 1):
        faces = []
        for face in shape.faces:
            points = [shape.verts[i] for i in face]
            if all(abs(y - side * hw) < EPS for _, y, _ in points):
                faces.append([(x, z) for x, _, z in points])
        for i in range(steps + 1):
            x = start + (end - start) * i / steps
            slope = min(1.0, max(0.0, (x - d["slopeEnd"]) / (d["slopeStart"] - d["slopeEnd"])))
            z = centre + (d["rearDeck"] - p["deck"]) * (1 - slope)
            for edge in (z - half, z + half):
                if not any(inside(poly, x, edge) for poly in faces):
                    raise ValueError("the side marking has no face to sit on")


def check_trailer(p, shape):
    hw = p["width"] / 2
    guard = p["guard"]
    half_guard = hw - guard["inset"]
    for (x0, x1), (y0, y1), (z0, z1) in shape.extents():
        if x0 < p["rearX"] - EPS:
            raise ValueError("a face lies behind the rear face, where the tail lamps are")
        if x1 > p["frontX"] + EPS:
            raise ValueError("a face reaches past the deck front")
        if max(abs(y0), abs(y1)) > hw + EPS:
            raise ValueError("a face passes the half width, where the side marking is")
        if x0 < p["rearX"] + guard["depth"] - EPS and y0 < half_guard - EPS and y1 > -half_guard + EPS:
            if z0 < p["underside"] - EPS:
                raise ValueError("a face lies in the underrun guard")
        if z0 < p["underside"] - EPS and swing_gap(p, (x0, x1), (y0, y1)) < p["swingMargin"] - EPS:
            raise ValueError("a face below the underside enters the dolly wheels' swing")
    if p["kind"] == "low-loader":
        check_marking(p, shape)
    else:
        start, end = p["lafette"]["guardSpan"]
        if not max(p["rearAxleXs"]) + p["wheelRadius"] < start < end:
            raise ValueError("the side guard reaches the rear tyres")
    LAMP["check_seated"](shape, p["mounts"] + p["lenses"])


def check_dolly(p, shape):
    """Behind the hinge, nothing rises above the plate into the trailer's swing."""
    d = p["dolly"]
    for (x0, x1), _, (z0, z1) in shape.extents():
        if x1 <= d["kink"] + 1e-5 and z1 > d["plateTop"] + 1e-5:
            raise ValueError("a drawbar part rises into the trailer's swing")


def check_drawbar(p, shape):
    """The drawbar starts at the hinge and ends at the eye's rim."""
    d, eye = p["dolly"], p["drawbar"]["eye"]
    check_dolly(p, shape)
    for (x0, x1), _, _ in shape.extents():
        if x1 > d["eyeX"] + eye["width"] / 2 + EPS:
            raise ValueError("a drawbar part reaches past the eye")


def housing(p, shape, hues):
    """The generator housing: a wall set back behind a frame of bottom and top rails and posts on each
    side (the side marking and its lamps sit on the rails), louvred doors with handles, a full rear
    wall for the lamps, and the mast well cut into the front. Returns the well's floor."""
    hw, rear, front, deck, top = p["housingWidth"] / 2, p["rearX"], p["frontX"], p["deck"], p["top"]
    base, black, grey = hues["base"], hues["black"], hues["grey"]
    inset, bottom, top_rail, post = FRAME
    wall = hw - inset
    well_len, well_half, well_depth = WELL
    well_x = front - well_len
    floor = top - well_depth
    if not (rear + post < well_x and well_half < wall and deck < floor):
        raise ValueError("the mast well does not fit the housing")
    shape.box((rear, rear + post), (-hw, hw), (deck, top), base)
    shape.box((rear + post, well_x), (-wall, wall), (deck, top), base)
    for side in (-1, 1):
        shape.box((well_x, front), mirror(side, well_half, wall), (deck, top), base)
    shape.box((well_x, front), (-well_half, well_half), (deck, floor), base)
    doors = [rear + post + (well_x - rear - post) * i / DOORS for i in range(DOORS + 1)]
    slat_h, pitch, depth = LOUVRE
    length, height, reach = HANDLE
    for side in (-1, 1):
        rails = mirror(side, wall, hw)
        shape.box((rear + post, front), rails, (deck, deck + bottom), base)
        shape.box((rear + post, front), rails, (top - top_rail, top), base)
        for x in [*doors[1:], front - post / 2]:
            shape.box((x - post / 2, x + post / 2), rails, (deck + bottom, top - top_rail), base)
        for x0, x1 in zip(doors, doors[1:]):
            # a louvre in the upper half of each door, its handle below
            span = (x0 + post / 2 + 0.1, x1 - post / 2 - 0.1)
            z = (deck + top) / 2
            while z + slat_h < top - top_rail - 0.1:
                shape.box(span, mirror(side, wall, wall + depth), (z, z + slat_h), grey)
                z += pitch
            hx = x1 - post / 2 - 0.08
            hz = (deck + top) / 2 - 0.15
            shape.box((hx - length, hx), mirror(side, wall, wall + reach), (hz - height, hz), black)
    return floor


def mast(p, shape, hues, floor):
    """The retracted telescopic mast in the well and its stowed head of four floodlights facing forward."""
    radius, collar, sections = MAST
    length, section, lamp_w, lamp_h, lamp_d = HEAD
    mx = p["frontX"] - WELL[0] / 2
    head = p["top"] - lamp_h - 0.01
    if length / 2 > WELL[1] or mx + lamp_d / 2 + 0.005 > p["frontX"]:
        raise ValueError("the mast head leaves its well")
    step = (head - section - floor) / sections
    for i in range(sections):
        z0 = floor + i * step
        shape.tube((mx, 0.0, z0), (mx, 0.0, z0 + step), radius - 0.01 * i, hues["silver"], TUBE_SEGMENTS)
        shape.tube((mx, 0.0, z0 + step - 0.03), (mx, 0.0, z0 + step), collar - 0.01 * i, hues["black"], TUBE_SEGMENTS)
    shape.box((mx - section / 2, mx + section / 2), (-length / 2, length / 2), (head - section, head), hues["black"])
    for yc in (-0.3, -0.1, 0.1, 0.3):
        y = (yc - lamp_w / 2, yc + lamp_w / 2)
        shape.box((mx - lamp_d / 2, mx + lamp_d / 2), y, (head, head + lamp_h), hues["grey"])
        shape.box((mx + lamp_d / 2, mx + lamp_d / 2 + 0.005), (y[0] + 0.015, y[1] - 0.015), (head + 0.015, head + lamp_h - 0.015), hues["lens"])


def chassis_rigid(p, shape, hues):
    """Rails under the housing, cross members at its ends, the axles and the mudguards."""
    black = hues["black"]
    rear, front, under, deck = p["rearX"], p["frontX"], p["underside"], p["deck"]
    rail = p["rail"]
    for side in (-1, 1):
        yc = side * rail["halfGap"]
        shape.box((rear + 0.1, front), (yc - rail["width"] / 2, yc + rail["width"] / 2), (under, deck), black)
    for x in (rear + 0.1, front - 0.1):
        shape.box((x, x + 0.1), (-rail["halfGap"], rail["halfGap"]), (under + 0.05, deck), black)
    for x in p["rearAxleXs"]:
        shape.box((x - p["axleHalf"], x + p["axleHalf"]), (-p["track"] / 2, p["track"] / 2), p["axleZ"], black)
    # wheels outboard of the housing leave their mudguards whole
    outboard = p["track"] / 2 - p["wheelWidth"] / 2 - MUDGUARD[2] > p["housingWidth"] / 2
    mudguards(p, shape, p["top"] if outboard else under, black)


def a_frame(p, shape, hues):
    """Two arms from under the housing front to the overrun coupling's body, the eye block and the eye,
    a handbrake lever on top and the jockey wheel's clamp on the right arm."""
    f, eye = p["aFrame"], p["eye"]
    base, black, silver = hues["base"], hues["black"], hues["silver"]
    r = f["height"] / 2
    ex, ez = f["eyeX"], f["eyeZ"]
    block, coupler = f["eyeBlock"], f["coupler"]
    length, half_w, half_h = coupler["length"], coupler["halfWidth"], coupler["halfHeight"]
    back = ex - block["back"] - length
    for side in (-1, 1):
        shape.tube((f["start"], side * f["spread"], f["z"]), (back + r, side * (half_w - r), ez), r, black, TUBE_SEGMENTS)
    at, radius = BRACE
    ends = [(f["start"] + at * (back + r - f["start"]), side * (f["spread"] + at * (half_w - r - f["spread"])), f["z"] + at * (ez - f["z"])) for side in (-1, 1)]
    shape.tube(ends[0], ends[1], radius, black, TUBE_SEGMENTS)
    shape.box((back, ex - block["back"]), (-half_w, half_w), (ez - half_h, ez + half_h), base)
    shape.box((ex - block["back"], ex - eye["width"] / 2 + 0.01), (-block["halfWidth"] / 2, block["halfWidth"] / 2), (ez - block["halfHeight"] / 2, ez + block["halfHeight"] / 2), black)
    # the overrun coupling's bellows over the eye's shaft
    radii, rib = BELLOWS
    x = ex - block["back"]
    for radius in radii:
        shape.tube((x, 0.0, ez), (x + rib, 0.0, ez), radius, black, 10)
        x += rib
    ring(shape, (ex, 0.0, ez), eye["bore"], eye["width"], eye["thickness"], silver)
    # handbrake: a ratchet on the coupler and the lever leaning back from it
    (r0, r1), ratchet, pivot, length, lean, (rod, grip), grip_length = HANDBRAKE
    yc, top = half_w - 0.03, ez + half_h
    shape.box((back + r0, back + r1), (yc - 0.015, yc + 0.015), (top, top + ratchet), black)
    lean = math.radians(lean)
    foot = (back + pivot, yc, top + ratchet / 2)
    hand = (foot[0] - (length - grip_length) * math.sin(lean), yc, foot[2] + (length - grip_length) * math.cos(lean))
    tip = (foot[0] - length * math.sin(lean), yc, foot[2] + length * math.cos(lean))
    shape.tube(foot, hand, rod, silver, COIL_SEGMENTS)
    shape.tube(hand, tip, grip, black, TUBE_SEGMENTS)
    j = p["jockey"]
    pv, tube_r = j["pivot"], j["tubeRadius"]
    jx, jy, jz = pv["x"], pv["y"], pv["z"]
    shape.box((jx - 0.04, jx + 0.04), (jy + tube_r, jy + tube_r + 0.04), (jz - tube_r - r - 0.02, jz + tube_r), black)


def jockey(p, shape, hues):
    """The jockey wheel's tube upright through its clamp, reaching `sleeve` below it, and the crank on top."""
    j = p["jockey"]
    black = hues["black"]
    pv, tube_r = j["pivot"], j["tubeRadius"]
    jx, jy, top = pv["x"], pv["y"], pv["z"] + j["crank"]
    shape.tube((jx, jy, pv["z"] - j["sleeve"]), (jx, jy, top), tube_r, black, TUBE_SEGMENTS)
    shape.box((jx - 0.08, jx + 0.02), (jy - 0.01, jy + 0.01), (top, top + 0.02), black)


def jockey_leg(p, shape, hues):
    """The leg inside that tube, its top `legTop` below the clamp, down to its foot and the wheel on level
    ground; the renderer winds it up the tube."""
    j = p["jockey"]
    black, silver = hues["black"], hues["silver"]
    pv, tube_r, wheel_r, wheel_w = j["pivot"], j["tubeRadius"], j["wheelRadius"], j["wheelWidth"]
    jx, jy = pv["x"], pv["y"]
    shape.tube((jx, jy, 2 * wheel_r), (jx, jy, pv["z"] - j["legTop"]), j["legRadius"], black, TUBE_SEGMENTS)
    shape.box((jx - 0.04, jx + 0.04), (jy - tube_r - 0.01, jy + tube_r + 0.01), (2 * wheel_r - 0.01, 2 * wheel_r + j["foot"]), black)
    shape.tube((jx, jy - wheel_w / 2, wheel_r), (jx, jy + wheel_w / 2, wheel_r), wheel_r, black, SEGMENTS)
    shape.tube((jx, jy - wheel_w / 2 - 0.005, wheel_r), (jx, jy + wheel_w / 2 + 0.005, wheel_r), wheel_r / 3, silver, SEGMENTS)


def check_rigid(p, shape, lamps=True):
    """Inside the overall width and the housing's length and height, but for the A-frame inside its own
    spread up to the eye's rim; clear of the underrun guard; every procedural lamp seated (`lamps`)."""
    hw, f = p["width"] / 2, p["aFrame"]
    half_guard = p["housingWidth"] / 2 - p["guard"]["inset"]
    reach = f["spread"] + f["width"] / 2
    for (x0, x1), (y0, y1), (z0, z1) in shape.extents():
        if x0 < p["rearX"] - EPS:
            raise ValueError("a face lies behind the rear face, where the tail lamps are")
        if max(abs(y0), abs(y1)) > hw + EPS:
            raise ValueError("a face passes the overall half width")
        if z1 > p["top"] + EPS or z0 < -EPS:
            raise ValueError("a face passes the overall height or the road")
        if x1 > p["frontX"] + EPS and (max(abs(y0), abs(y1)) > reach + EPS or x1 > f["eyeX"] + p["eye"]["width"] / 2 + EPS):
            raise ValueError("a face ahead of the housing leaves the A-frame")
        if x0 < p["rearX"] + p["guard"]["depth"] - EPS and y0 < half_guard - EPS and y1 > -half_guard + EPS and z0 < p["underside"] - EPS:
            raise ValueError("a face lies in the underrun guard")
    if lamps:
        LAMP["check_seated"](shape, p["mounts"] + p["lenses"])


def canopy(p, shape, hues):
    """The compressor canopy: square end frames, the tub, the chamfered hood with its hinge lines,
    louvres behind the axle and a service door ahead of it on each side, and the front's instrument
    door and air outlets."""
    hw, rear, front, deck, top = p["width"] / 2, p["rearX"], p["frontX"], p["deck"], p["top"]
    base, black, grey, silver = hues["base"], hues["black"], hues["grey"], hues["silver"]
    end, tub, inset, chamfer = CANOPY
    hood = tub + chamfer
    if not deck + hood < top:
        raise ValueError("the canopy is too low for its hood")
    for x in ((rear, rear + end), (front - end, front)):
        shape.box(x, (-hw, hw), (deck, top), base)
    inner = (rear + end, front - end)
    shape.box(inner, (-hw, hw), (deck, deck + tub), grey)
    wall = hw - inset
    z0 = deck + tub
    hinge = top - chamfer
    section = [(-wall, z0), (wall, z0), (wall, hinge), (wall - chamfer, top), (-wall + chamfer, top), (-wall, hinge)]
    shape.prism(section, inner[0], inner[1], base, frame="yz")
    slat_h, pitch, depth = VENT
    length, height, reach = HANDLE
    for side in (-1, 1):
        shape.box(inner, mirror(side, wall, wall + 0.005), (hinge - 0.01, hinge), black)
        z = z0 + 0.05
        while z + slat_h < hinge - 0.04:
            shape.box((rear + end + 0.15, -0.1), mirror(side, wall, wall + depth), (z, z + slat_h), grey)
            z += pitch
        door = (0.1, front - end - 0.1)
        for x in door:
            shape.box((x - 0.005, x + 0.005), mirror(side, wall, wall + 0.005), (z0 + 0.04, hinge - 0.04), black)
        shape.box((door[1] - 0.05 - length, door[1] - 0.05), mirror(side, wall, wall + reach), (z0 + 0.12, z0 + 0.12 + height), black)
    radius, ahead, ys, rise = OUTLET
    shape.box((front, front + 0.005), (-0.45, 0.1), (deck + 0.1, top - 0.12), grey)
    shape.box((front + 0.005, front + 0.005 + reach), (-0.4, -0.4 + length), (deck + 0.18, deck + 0.18 + height), black)
    for y in ys:
        zc = deck + rise
        shape.tube((front, y, zc), (front + ahead, y, zc), radius, silver, TUBE_SEGMENTS)
        shape.box((front + ahead - 0.04, front + ahead - 0.02), (y - 0.01, y + 0.01), (zc + radius, zc + radius + 0.08), black)


def compressor(params, hues):
    body = Shape()
    print("trailer: canopy")
    canopy(params, body, hues)
    print("trailer: chassis")
    chassis_rigid(params, body, hues)
    print("trailer: A-frame")
    a_frame(params, body, hues)
    print("trailer: jockey wheel")
    tube, leg = Shape(), Shape()
    jockey(params, tube, hues)
    jockey_leg(params, leg, hues)
    print("trailer: checks")
    check_rigid(params, body)
    check_rigid(params, tube, lamps=False)
    check_rigid(params, leg, lamps=False)
    return [("trailer", body), ("jockey", tube), ("jockey-leg", leg)]


def light_mast(params, hues):
    body = Shape()
    print("trailer: housing")
    floor = housing(params, body, hues)
    print("trailer: mast")
    mast(params, body, hues, floor)
    print("trailer: chassis")
    chassis_rigid(params, body, hues)
    print("trailer: A-frame")
    a_frame(params, body, hues)
    print("trailer: jockey wheel")
    tube, leg = Shape(), Shape()
    jockey(params, tube, hues)
    jockey_leg(params, leg, hues)
    print("trailer: checks")
    check_rigid(params, body)
    check_rigid(params, tube, lamps=False)
    check_rigid(params, leg, lamps=False)
    return [("trailer", body), ("jockey", tube), ("jockey-leg", leg)]


def turntable_shells(params, hues):
    body = Shape()
    print("trailer: deck")
    if params["kind"] == "low-loader":
        deck_low_loader(params, body, hues)
    else:
        deck_lafette(params, body, hues)
    check_trailer(params, body)
    print("trailer: dolly")
    tow = Shape()
    dolly(params, tow, hues)
    check_dolly(params, tow)
    print("trailer: drawbar")
    bar = Shape()
    drawbar(params, bar, hues)
    check_drawbar(params, bar)
    return [("trailer", body), ("dolly", tow), ("drawbar", bar)]


def main():
    params = COMMON["load_params"](globals())
    if params["kind"] not in ("low-loader", "lafette", "light-mast", "compressor"):
        raise ValueError("unknown trailer kind " + repr(params["kind"]))
    hashes = COMMON["provenance"](
        __file__, {"commonSha256": COMMON_FILE, "lampCommonSha256": LAMP_FILE}, params
    )
    COMMON["check_expected"](hashes, globals().get("EXPECTED_SHA256"))
    hues = {key: srgb(value) for key, value in sorted(params["hues"].items())}

    print("trailer: " + params["id"])
    rigid = {"light-mast": light_mast, "compressor": compressor}
    objects = rigid.get(params["kind"], turntable_shells)(params, hues)
    if params["lenses"]:
        objects.append(("trailer-lens", LAMP["lens_shape"](params["lenses"])))
    return COMMON["export"](OUT_PATH, "trailer-shell", hashes, objects)


RESULT = main()
