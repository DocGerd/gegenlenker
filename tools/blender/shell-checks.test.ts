import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { TRAILER_IDS, TRUCK_IDS } from '../../src/contracts/vehicle';
import type { bodyShellParams } from '../../src/render/body-dims';
import type { cabShellParams } from '../../src/render/cab-dims';
import type { CouplingShellParams } from '../../src/render/coupling-dims';
import type {
  bodyLampParams,
  cabLampParams,
  trailerLampParams,
} from '../../src/render/lamp-layout';
import type { cabMirrorParams } from '../../src/render/mirror-fields';
import type { rigidShellParams, trailerShellParams } from '../../src/render/trailer-dims';
import { assetByKey, ROOT } from './glb-build';

/*
 * Runs the shell scripts' geometry checks outside Blender: `bpy` is a stub that raises `Reached`
 * once a script gets past the checks and starts to build the scene.
 */
const RUNNER = `
import contextlib, io, json, runpy, sys, types
class Reached(Exception):
    pass
bpy = types.ModuleType("bpy")
def missing(name):
    raise Reached(name)
bpy.__getattr__ = missing
sys.modules["bpy"] = bpy
try:
    # the scripts' progress lines are for the Blender console
    with contextlib.redirect_stdout(io.StringIO()):
        runpy.run_path(sys.argv[1], init_globals={"PARAMS_JSON": sys.argv[2], "OUT_PATH": sys.argv[3]})
except Reached:
    print("passes")
except ValueError as error:
    print("ValueError: " + str(error))
`;

const python = spawnSync('python3', ['-I', '-c', 'import sys'], { encoding: 'utf8' }).status === 0;

function runScript(name: string, params: object): string {
  return execFileSync(
    'python3',
    [
      '-I',
      '-c',
      RUNNER,
      join(ROOT, 'tools/blender', name),
      JSON.stringify(params),
      join(tmpdir(), 'shell-checks.glb'),
    ],
    { encoding: 'utf8' },
  ).trim();
}

const run = (params: object): string => runScript('trailer_shell.py', params);

type TrailerParams = ReturnType<typeof trailerShellParams> & ReturnType<typeof trailerLampParams>;
type BodyParams = ReturnType<typeof bodyShellParams> & ReturnType<typeof bodyLampParams>;
type CabParams = ReturnType<typeof cabShellParams> &
  ReturnType<typeof cabLampParams> &
  ReturnType<typeof cabMirrorParams>;
const trailerParams = (id: string): TrailerParams =>
  assetByKey(`${id}-trailer`).build() as unknown as TrailerParams;
const bodyParams = (id: string): BodyParams =>
  assetByKey(`${id}-body`).build() as unknown as BodyParams;
const cabParams = (id: string): CabParams =>
  assetByKey(`${id}-cab`).build() as unknown as CabParams;
/** The lens list with lens `id` moved by dz. */
const raise = <L extends { id: string; box: readonly (readonly number[])[] }>(
  lenses: readonly L[],
  id: string,
  dz: number,
): L[] =>
  lenses.map((l) =>
    l.id === id ? { ...l, box: [l.box[0], l.box[1], (l.box[2] ?? []).map((z) => z + dz)] } : l,
  );

const krone = JSON.parse(
  readFileSync(join(ROOT, 'tools/blender/params/krone-azw-18.trailer.json'), 'utf8'),
) as TrailerParams;

describe.skipIf(!python)('trailer_shell.py geometry checks', () => {
  it.each(TRAILER_IDS)('pass the params of %s', (id) => {
    expect(run(trailerParams(id))).toBe('passes');
  });

  it('refuse a face below the underside that crosses the underrun guard, even when it is wider than the guard', () => {
    // a shorter side guard keeps clear of the wider dolly tyres' swing
    const [start] = krone.lafette?.guardSpan ?? [0];
    const lafette = krone.lafette && { ...krone.lafette, guardSpan: [start, start + 1] as const };
    const wide = { ...krone, lafette, track: 2.5, rearAxleXs: [krone.rearX + 0.075] };
    expect(run(wide)).toMatch(/underrun guard/);
  });

  it('refuse a face below the underside that enters the swing of the dolly wheels', () => {
    const near = { ...krone, rearAxleXs: [5] };
    expect(run(near)).toMatch(/swing/);
  });

  it('refuse a low-loader whose tail lamps rise above the lamp carrier', () => {
    const params = trailerParams('hueffermann-hpa-24-81-l');
    if (params.lowLoader === undefined) throw new Error('the Hüffermann has no low-loader deck');
    const short = { ...params, lowLoader: { ...params.lowLoader, carrierTop: 0.7 } };
    expect(run(short)).toMatch(/lamp tail-\d-\w+ has no surface/);
  });

  it('refuse mudguards with no room between the tyres and the deck', () => {
    const tall = { ...trailerParams('hueffermann-hpa-24-81-l'), wheelRadius: 0.55 };
    expect(run(tall)).toMatch(/no room for the mudguards/);
  });

  it('refuse a drawbar head that reaches back to the hinge', () => {
    const eye = { ...krone.drawbar.eye, shank: krone.dolly.eyeX - krone.dolly.kink };
    expect(run({ ...krone, drawbar: { ...krone.drawbar, eye } })).toMatch(/reaches back/);
  });

  it('refuse a Haltefeder wider than the gap between the knuckles', () => {
    const [, ...rest] = krone.drawbar.spring;
    const drawbar = { ...krone.drawbar, spring: [0.2, ...rest] };
    expect(run({ ...krone, drawbar })).toMatch(/Haltefeder does not fit/);
  });

  it('refuse a Haltefeder coil that rises above the plate behind the hinge', () => {
    const [length, , wire, turns] = krone.drawbar.spring;
    const drawbar = { ...krone.drawbar, spring: [length, 0.06, wire, turns] };
    expect(run({ ...krone, drawbar })).toMatch(/rises into the trailer's swing/);
  });

  it('refuse a lafette marker lens off the side guard', () => {
    expect(run({ ...krone, lenses: raise(krone.lenses, 'side-marker-0-left', 0.3) })).toMatch(
      /lamp side-marker-0-left has no surface/,
    );
  });

  it('refuse an axle too high for its air springs under the rails', () => {
    expect(run({ ...krone, axleZ: [0.6, 0.74] })).toMatch(/no room for the air springs/);
  });

  it('refuse a dolly plate too low for the springs over its axle', () => {
    const dolly = { ...krone.dolly, plateBottom: 0.6 };
    expect(run({ ...krone, dolly })).toMatch(/no room for the dolly's springs/);
  });
});

describe.skipIf(!python)('trailer_shell.py low-loader checks', () => {
  const params = trailerParams('hueffermann-hpa-24-81-l');
  const deck = params.lowLoader;
  if (deck === undefined) throw new Error('the Hüffermann has no low-loader deck');

  it('refuse a side marking that has no face to sit on', () => {
    const wide = { ...params, marking: { ...params.marking, strip: 0.4 } };
    expect(run(wide)).toMatch(/side marking has no face/);
  });

  it('refuse deck breaks out of order', () => {
    const swapped = { ...params, lowLoader: { ...deck, slopeStart: deck.slopeEnd - 0.1 } };
    expect(run(swapped)).toMatch(/out of order/);
  });
});

describe.skipIf(!python)('trailer_shell.py light-mast checks', () => {
  type RigidParams = ReturnType<typeof rigidShellParams> & ReturnType<typeof trailerLampParams>;
  const params = assetByKey('avs-dw-50-de-15-trailer').build() as unknown as RigidParams;

  it('refuse a tail lamp below the housing it sits on', () => {
    expect(run({ ...params, mounts: raise(params.mounts, 'tail-0-left', -0.5) })).toMatch(
      /lamp tail-0-left has no surface/,
    );
  });

  it('refuse a mast well wider than the housing', () => {
    expect(run({ ...params, housingWidth: 0.9 })).toMatch(/mast well does not fit/);
  });

  it('refuse an A-frame part beyond the eye', () => {
    const aFrame = { ...params.aFrame, eyeBlock: { ...params.aFrame.eyeBlock, back: -0.2 } };
    expect(run({ ...params, aFrame })).toMatch(/leaves the A-frame/);
  });
});

describe.skipIf(!python)('trailer_shell.py compressor checks', () => {
  const params = assetByKey('kaeser-m42-thw-trailer').build() as ReturnType<
    typeof rigidShellParams
  >;

  it('refuse a canopy too low for its hood', () => {
    expect(run({ ...params, top: params.deck + 0.2 })).toMatch(/too low for its hood/);
  });
});

describe.skipIf(!python)('body_shell.py geometry checks', () => {
  const body = (params: object): string => runScript('body_shell.py', params);
  const arocs = bodyParams('arocs-1835-ak');

  it.each(TRUCK_IDS)('pass the params of %s', (id) => {
    expect(body(bodyParams(id))).toBe('passes');
  });

  it('refuse a tail lamp above the faces at the rear', () => {
    const high = { ...arocs, mounts: raise(arocs.mounts, 'tail-0-left', 0.4) };
    expect(body(high)).toMatch(/lamp tail-0-left has no surface/);
  });

  it('refuse a side marking that runs past the faces it sits on', () => {
    const long = { ...arocs, marking: { ...arocs.marking, endMargin: -0.2 } };
    expect(body(long)).toMatch(/side marking has no face/);
  });

  it('refuse a face that crosses the side marking band', () => {
    const band = { ...arocs, marking: { ...arocs.marking, zLow: 1.5, zHigh: 1.6 } };
    expect(body(band)).toMatch(/crosses the side marking band/);
  });

  it('refuse tarp bows that overlap on a short body', () => {
    const man = bodyParams('man-le-18-280');
    expect(body({ ...man, bodyFront: man.rearX + 0.6 })).toMatch(/tarp bows overlap/);
  });

  it('refuse a stripe that does not fit on the drop sides', () => {
    if (arocs.tipper === undefined) throw new Error('the Arocs has no tipper');
    const high = { ...arocs, tipper: { ...arocs.tipper, stripe: [1.85, 1.95] } };
    expect(body(high)).toMatch(/stripe does not fit/);
  });
});

describe.skipIf(!python)('cab_shell.py geometry checks', () => {
  const cab = (params: object): string => runScript('cab_shell.py', params);
  const arocs = cabParams('arocs-1835-ak');

  it.each(TRUCK_IDS)('pass the params of %s', (id) => {
    expect(cab(cabParams(id))).toBe('passes');
  });

  it('refuse a headlamp below the bumper', () => {
    const low = { ...arocs, lenses: raise(arocs.lenses, 'headlamp-2-right', -0.3) };
    expect(cab(low)).toMatch(/lamp headlamp-2-right has no surface/);
  });

  it('refuse a mirror camera inside another mirror head', () => {
    const { mirrors } = arocs;
    // the class IV camera 5 cm into the class II housing
    const inside = { ...mirrors.mirrorLeft, x: mirrors.mirrorLeft.x + 0.05 };
    expect(cab({ ...arocs, mirrors: { ...mirrors, wideLeft: inside } })).toMatch(
      /a mirror head reaches its camera/,
    );
  });

  it('refuse side mirror arms that miss the A-pillar', () => {
    const { mirrors } = arocs;
    const back = (m: typeof mirrors.mirrorLeft) => ({ ...m, x: m.x - 0.3 });
    const moved = {
      ...mirrors,
      mirrorLeft: back(mirrors.mirrorLeft),
      wideLeft: back(mirrors.wideLeft),
    };
    expect(cab({ ...arocs, mirrors: moved })).toMatch(/the mirrorLeft arms miss the A-pillar/);
  });
});

describe.skipIf(!python)('coupling_shell.py geometry checks', () => {
  const coupling = (params: CouplingShellParams): string => runScript('coupling_shell.py', params);
  const committed = assetByKey('coupling').build() as unknown as CouplingShellParams;

  it('pass the committed params', () => {
    expect(coupling(committed)).toMatch(/passes$/);
  });

  it('refuse a bolt whose lift leaves it in the eye', () => {
    const bolt = { ...committed.bolt, lift: 0.05 };
    expect(coupling({ ...committed, bolt })).toMatch(
      /the lifted bolt does not clear the eye's slot/,
    );
  });

  it('refuse a lever that rises above the frame top', () => {
    const lever = { ...committed.lever, arm: [0.12, 0.009] };
    expect(coupling({ ...committed, lever })).toMatch(/lever rises above the frame top/);
  });

  it('refuse a funnel wider than the rails leave room for', () => {
    const mouth = { ...committed.mouth, width: 0.72 };
    expect(coupling({ ...committed, mouth })).toMatch(/housing reaches past the rails/);
  });

  it('refuse a funnel whose lip swings into the crossmember fittings', () => {
    const mouth = { ...committed.mouth, depth: 0.2 };
    expect(coupling({ ...committed, mouth })).toMatch(/fitting stands in the funnel's swing/);
  });
});
