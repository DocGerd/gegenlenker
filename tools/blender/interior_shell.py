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

Tested Blender version: 5.3.0 (bpy.app.version_string is printed and recorded in the manifest).
"""

import os
import runpy

HERE = os.path.dirname(__file__)
COMMON_FILE = os.path.join(HERE, "blender_common.py")
COMMON = runpy.run_path(COMMON_FILE)
Shape = COMMON["Shape"]
srgb = COMMON["srgb_to_linear"]

MESHES = ("interior", "wheel", "header", "pillars")


def build(solids, hues, surfaces):
    shape = Shape()
    for solid in solids:
        normals = solid.get("normals")
        corners = None if normals is None else [[normals[i] for i in face] for face in solid["faces"]]
        colour = hues[solid["hue"]][:3] + [surfaces[solid["surface"]] / 255]
        shape.add(solid["verts"], solid["faces"], colour, corners)
    return shape


def main():
    params = COMMON["load_params"](globals())
    if sorted(params["meshes"]) != sorted(MESHES):
        raise ValueError("expected the meshes " + ", ".join(MESHES))
    hashes = COMMON["provenance"](__file__, {"commonSha256": COMMON_FILE}, params)
    COMMON["check_expected"](hashes, globals().get("EXPECTED_SHA256"))
    hues = {key: srgb(value) for key, value in sorted(params["hues"].items())}
    objects = []
    for name in MESHES:
        solids = params["meshes"][name]
        if not solids:
            raise ValueError("mesh " + name + " has no solids")
        objects.append((name, build(solids, hues, params["surfaces"])))
        print("interior_shell: built mesh %s (%d solids)" % (name, len(solids)))
    return COMMON["export"](OUT_PATH, "cockpit-interior", hashes, objects)


RESULT = main()
