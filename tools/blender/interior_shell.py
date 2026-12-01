"""THW truck cab interior for the Gegenlenker cockpit view (issue #159).

Run inside Blender with runpy.run_path(<this file>, init_globals={...}):
  PARAMS_PATH  path of tools/blender/params/<id>.interior.json
  PARAMS_JSON  the same JSON as text; wins over PARAMS_PATH (for hosts that cannot read the path)
  OUT_PATH     where the raw .glb is written
  EXPECTED_SHA256  optional {"scriptSha256": ..., "commonSha256": ..., "paramsSha256": ...}; the run aborts on a mismatch

The geometry is derived in src/render/interior-dims.ts and only exported here: every mesh in the
params is a list of solids (vertices, faces, hue key, surface, optional per-vertex normals) whose faces
wind counter-clockwise seen from the front. A solid's surface goes into its colour's alpha, the byte the
params' "surfaces" give it, for the interior material to shade it by. A solid with normals (the wheel, the round pads of doors and
seats) shades smooth; one without shades flat. Four vertex-coloured meshes in the sim body frame
(blender_common.py): "interior" (dashboard with binnacle, doors, seats, the cab around them),
"wheel", "header" (shade band, roof lining, visor) and "pillars" (both A-pillars).

Ambient occlusion (#692): every corner but the wheel's carries the float attribute "_AO", which the
interior material multiplies into the albedo: how little of a short, cosine-weighted hemisphere of
fixed rays the cab's faces and the windscreen ("glass") block. A flat face the params' eye sees, where
its occlusion varies, gets points about SPACING apart along its edges and, beside the shaded ones,
inside it. An edge is cut at points of its own alone and on both its faces, so they still meet corner
to corner; an edge of an unseen face is never cut, so outlines stay straight. The wheel neither takes
nor casts occlusion: it turns, and interior-glb.ts splits its mesh by triangle centroid.

Tested Blender version: 5.3.0 (bpy.app.version_string is printed and recorded in the manifest).
"""

import json
import math
import os
import runpy

import bpy
from mathutils import Vector
from mathutils.bvhtree import BVHTree
from mathutils.geometry import delaunay_2d_cdt

HERE = os.path.dirname(__file__)
COMMON_FILE = os.path.join(HERE, "blender_common.py")
COMMON = runpy.run_path(COMMON_FILE)
Shape = COMMON["Shape"]
srgb = COMMON["srgb_to_linear"]

MESHES = ("interior", "wheel", "header", "pillars")
UNOCCLUDED = "wheel"
AO_ATTRIBUTE = "_AO"

# metres: sample spacing on a cut face, how far a ray looks, and how far a sample sits off its face
SPACING = 0.1
REACH = 0.25
INSET = 0.004
LIFT = 0.001
RAYS = 64
# a face whose samples differ by no more than this keeps its corners only; a sample this far under 1 is shaded
EVEN = 0.06
# the cosine between a face's normal and its corner's way to the eye under which it counts as unseen
GRAZING = 0.1
# rounding of the stored occlusion, so a rebuild writes the same bytes
STEP = 1 / 256
# the power on the open share: a crease reads darker than its plain share would show under sRGB output
CONTRAST = 2


def hemisphere():
    """Fixed cosine-weighted directions about +z, on a Fibonacci spiral."""
    golden = math.pi * (3 - math.sqrt(5))
    out = []
    for i in range(RAYS):
        s = (i + 0.5) / RAYS
        r = math.sqrt(s)
        out.append(Vector((r * math.cos(i * golden), r * math.sin(i * golden), math.sqrt(1 - s))))
    return out


DIRECTIONS = hemisphere()


def ambient(tree, point, normal, centre):
    """1 where nothing is near above the point, less the more and the nearer the faces that block its rays."""
    n = normal.normalized()
    t = n.cross(Vector((1.0, 0.0, 0.0)) if abs(n.x) < 0.9 else Vector((0.0, 1.0, 0.0))).normalized()
    b = n.cross(t)
    inward = centre - point
    origin = point + n * LIFT
    if inward.length > 0:
        origin += inward.normalized() * min(INSET, inward.length / 2)
    blocked = 0.0
    for d in DIRECTIONS:
        hit, _, _, distance = tree.ray_cast(origin, t * d.x + b * d.y + n * d.z, REACH)
        if hit is not None:
            blocked += 1 - distance / REACH
    return round((1 - blocked / RAYS) ** CONTRAST / STEP) * STEP


def key(p):
    return tuple(round(c, COMMON["DECIMALS"]) for c in p)


def edge_key(a, b):
    return tuple(sorted((key(a), key(b))))


def edges_of(corners):
    return [edge_key(c, corners[(i + 1) % len(corners)]) for i, c in enumerate(corners)]


def edge_points(a, b, cut):
    """a, then the cut points towards b; from the edge alone, so the face on its other side gets the same."""
    if not cut:
        return [a]
    flip = key(b) < key(a)
    p, q = (b, a) if flip else (a, b)
    count = max(1, math.ceil((q - p).length / SPACING - 1e-9))
    points = [p.lerp(q, i / count) for i in range(count + 1)]
    return (points[::-1] if flip else points)[:-1]


def frame(corners):
    normal = Vector((0.0, 0.0, 0.0))
    for i, p in enumerate(corners):
        normal += p.cross(corners[(i + 1) % len(corners)])
    u = (corners[1] - corners[0]).normalized()
    normal.normalize()
    return u, normal.cross(u), normal


def inside(poly, point, margin):
    """Whether point lies in the counter-clockwise convex poly, at least margin from every edge."""
    x, y = point
    for i, (x0, y0) in enumerate(poly):
        x1, y1 = poly[(i + 1) % len(poly)]
        length = math.hypot(x1 - x0, y1 - y0)
        if length > 0 and ((x1 - x0) * (y - y0) - (y1 - y0) * (x - x0)) / length < margin:
            return False
    return True


def triangulate(corners, cut, pick=None):
    """The face with its edges cut where cut(a, b) says, and the points of its inner grid that
    pick({(i, j): point}) keeps (none without pick), as (points, triangles) winding as the face does;
    the face itself where nothing is cut or kept."""
    boundary = []
    for i, a in enumerate(corners):
        boundary.extend(edge_points(a, corners[(i + 1) % len(corners)], cut(a, corners[(i + 1) % len(corners)])))
    u, v, normal = frame(corners)
    origin = corners[0]
    flat = [((p - origin).dot(u), (p - origin).dot(v)) for p in boundary]
    inner = []
    if pick is not None:
        (u0, u1), (v0, v1) = [(min(c), max(c)) for c in zip(*flat)]
        nu, nv = max(1, round((u1 - u0) / SPACING)), max(1, round((v1 - v0) / SPACING))
        grid = {}
        for i in range(1, nu):
            for j in range(1, nv):
                p = (u0 + (u1 - u0) * i / nu, v0 + (v1 - v0) * j / nv)
                if inside(flat, p, SPACING / 2):
                    grid[(i, j)] = p
        kept = pick({k: origin + u * x + v * y for k, (x, y) in grid.items()})
        inner = [grid[k] for k in sorted(kept)]
    if len(boundary) == len(corners) and not inner:
        return corners, [tuple(range(len(corners)))]
    planar = flat + inner
    edges = [(i, (i + 1) % len(flat)) for i in range(len(flat))]
    out, _, triangles, origins, _, _ = delaunay_2d_cdt(planar, edges, [], 0, 1e-9)
    if len(out) != len(planar):
        raise RuntimeError("the triangulation added or merged points")
    points = []
    for (src, *_rest) in origins:
        points.append(boundary[src] if src < len(boundary) else origin + u * planar[src][0] + v * planar[src][1])
    wound = []
    for a, b, c in triangles:
        # the hull's collinear edge points can come back as slivers, dropped here
        side = (points[b] - points[a]).cross(points[c] - points[a]).dot(normal)
        if abs(side) > 1e-10:
            wound.append((a, b, c) if side > 0 else (a, c, b))
    return points, wound


def occluders(meshes, glass):
    """Every face that shades the interior: its own but the wheel's, and the glass the cab shell draws."""
    verts, polys = [], []
    for face in glass:
        polys.append(list(range(len(verts), len(verts) + len(face))))
        verts.extend(face)
    for name in MESHES:
        if name == UNOCCLUDED:
            continue
        for solid in meshes[name]:
            base = len(verts)
            verts.extend(solid["verts"])
            polys.extend([base + i for i in face] for face in solid["faces"])
    return BVHTree.FromPolygons(verts, polys, epsilon=0.0)


def shade(points, corners, normal, tree):
    centre = sum(corners, Vector((0.0, 0.0, 0.0))) / len(corners)
    return [ambient(tree, p, normal, centre) for p in points]


def near_shade(corners, normal, tree):
    """A pick for triangulate: the grid points beside a shaded one, so open stretches stay coarse."""

    def pick(grid):
        values = dict(zip(grid, shade(list(grid.values()), corners, normal, tree)))
        dark = {k for k, a in values.items() if a < 1 - EVEN}
        return {(i, j) for i, j in grid if any((i + di, j + dj) in dark for di in (-1, 0, 1) for dj in (-1, 0, 1))}

    return pick


def colour(solid, hues, surfaces):
    return hues[solid["hue"]][:3] + [surfaces[solid["surface"]] / 255]


def corner_normals(solid):
    normals = solid.get("normals")
    return None if normals is None else [[normals[i] for i in face] for face in solid["faces"]]


def plain(solids, hues, surfaces):
    shape = Shape()
    for solid in solids:
        shape.add(solid["verts"], solid["faces"], colour(solid, hues, surfaces), corner_normals(solid))
    return shape


def flat_faces(solid, eye):
    """The corners and normal of each face of a flat solid, and whether the eye sees its front more
    than edge-on: a cut edge on a silhouette would show the quantised glb's jagged line."""
    for face in solid["faces"]:
        corners = [Vector(solid["verts"][i]) for i in face]
        normal = frame(corners)[2]
        yield corners, normal, (eye - corners[0]).normalized().dot(normal) > GRAZING


def build(solids, hues, surfaces, tree, eye):
    """The mesh's shape and the ambient occlusion of each face corner, in its order. A face the eye
    cannot see stays open, cut only where its edges are."""
    uneven = []
    silhouette = set()
    for solid in solids:
        if solid.get("normals") is None:
            for corners, normal, seen in flat_faces(solid, eye):
                if not seen:
                    silhouette.update(edges_of(corners))
                    continue
                values = shade(triangulate(corners, lambda a, b: True, lambda grid: grid)[0], corners, normal, tree)
                if max(values) - min(values) > EVEN:
                    uneven.append(corners)
    filled = {tuple(key(c) for c in corners) for corners in uneven}
    # an edge an unseen face shares can be an outline, which must stay straight
    cut = {e for corners in uneven for e in edges_of(corners)} - silhouette
    shape = Shape()
    ao = []
    for solid in solids:
        tint = colour(solid, hues, surfaces)
        normals = corner_normals(solid)
        if normals is not None:
            shape.add(solid["verts"], solid["faces"], tint, normals)
            for face, own in zip(solid["faces"], normals):
                ao.extend(ambient(tree, Vector(solid["verts"][i]), Vector(n), Vector(solid["verts"][i])) for i, n in zip(face, own))
            continue
        for corners, normal, seen in flat_faces(solid, eye):
            pick = near_shade(corners, normal, tree) if tuple(key(c) for c in corners) in filled else None
            points, triangles = triangulate(corners, lambda a, b: edge_key(a, b) in cut, pick)
            values = shade(points, corners, normal, tree) if seen else [1.0] * len(points)
            shape.add([tuple(p) for p in points], triangles, tint)
            for tri in triangles:
                ao.extend(values[i] for i in tri)
    return shape, ao


def export(out_path, hashes, objects):
    """blender_common's export, with each corner's occlusion as the AO_ATTRIBUTE."""
    os.makedirs(os.path.dirname(os.path.abspath(out_path)), exist_ok=True)
    COMMON["reset_scene"]("cockpit-interior")
    for k, value in hashes.items():
        bpy.context.scene[k] = value
    for name, shape, ao in objects:
        COMMON["add_object"](name, shape, COMMON["material"](name))
        if ao is None:
            continue
        mesh = bpy.data.objects[name].data
        if len(mesh.loops) != len(ao):
            raise RuntimeError("%s: %d corners, %d occlusion values" % (name, len(mesh.loops), len(ao)))
        mesh.attributes.new(name=AO_ATTRIBUTE, type="FLOAT", domain="CORNER").data.foreach_set("value", ao)
    options = COMMON["export_options"](out_path)
    options["export_attributes"] = True
    if os.path.exists(out_path):
        os.remove(out_path)
    status = bpy.ops.export_scene.gltf(**options)
    if status != {"FINISHED"} or not os.path.isfile(out_path):
        raise RuntimeError("glTF export did not write " + out_path + ": " + repr(status))
    result = {"out": out_path, "blender": bpy.app.version_string, **hashes}
    print(json.dumps(result, sort_keys=True))
    return result


def main():
    params = COMMON["load_params"](globals())
    if sorted(params["meshes"]) != sorted(MESHES):
        raise ValueError("expected the meshes " + ", ".join(MESHES))
    hashes = COMMON["provenance"](__file__, {"commonSha256": COMMON_FILE}, params)
    COMMON["check_expected"](hashes, globals().get("EXPECTED_SHA256"))
    hues = {k: srgb(value) for k, value in sorted(params["hues"].items())}
    tree = occluders(params["meshes"], params["glass"])
    eye = Vector(params["eye"])
    objects = []
    for name in MESHES:
        solids = params["meshes"][name]
        if not solids:
            raise ValueError("mesh " + name + " has no solids")
        if name == UNOCCLUDED:
            shape, ao = plain(solids, hues, params["surfaces"]), None
        else:
            shape, ao = build(solids, hues, params["surfaces"], tree, eye)
        objects.append((name, shape, ao))
        print("interior_shell: built mesh %s (%d solids, %d faces)" % (name, len(solids), len(shape.faces)))
    return export(OUT_PATH, hashes, objects)


RESULT = main()
