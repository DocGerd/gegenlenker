// Usage: pnpm glb:build [--jobs <n>] [--allow-version] [key...]
// Builds the committed glbs with a headless Blender (`-b --factory-startup`), optimises them, then
// rewrites the manifests. No key builds every asset, the yard kit and its atlases included.
// BLENDER_BIN overrides the binary (default ~/.local/opt/blender-5.3.0, else `blender` on PATH).
// Everything is staged in a temp directory first and installed only once every key has built; that
// directory (with each key's log) is removed on success and kept, with its path printed, on failure.
import { spawn, spawnSync } from 'node:child_process';
import console from 'node:console';
import {
  closeSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  rmSync,
} from 'node:fs';
import { availableParallelism, homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { clearInterval, clearTimeout, setInterval, setTimeout } from 'node:timers';
import { parseArgs } from 'node:util';
import { runnerImport } from 'vite';
import {
  jobCount,
  parseBlenderVersion,
  pythonExpr,
  runPool,
  selectKeys,
  versionMismatches,
} from '../tools/blender/headless.ts';

const root = join(import.meta.dirname, '..');
const load = async (file) =>
  (await runnerImport(file, { root, configFile: false, logLevel: 'error' })).module;

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { jobs: { type: 'string' }, 'allow-version': { type: 'boolean' } },
});
const jobsOverride = values.jobs === undefined ? undefined : Number(values.jobs);
if (jobsOverride !== undefined && !Number.isInteger(jobsOverride)) {
  throw new Error(`--jobs must be an integer, got "${values.jobs}"`);
}

const { ASSETS, assetByKey, runHashes } = await load('/tools/blender/glb-build.ts');
const { KIT_BAKE_DIR, KIT_TEXTURES } = await load('/tools/blender/kit-build.ts');
const { ASSET_SOURCES, KIT_INPUT_DIR } = await load('/tools/assets/sources.ts');

const bundled = join(homedir(), '.local/opt/blender-5.3.0/blender-5.3.0-linux-x64/blender');
const blender = process.env.BLENDER_BIN ?? (existsSync(bundled) ? bundled : 'blender');

const probe = spawnSync(blender, ['--version'], {
  stdio: ['ignore', 'pipe', 'inherit'],
  encoding: 'utf8',
  timeout: 60_000,
  killSignal: 'SIGKILL',
});
if (probe.error !== undefined || probe.status !== 0) {
  throw new Error(
    `cannot run Blender "${blender}": ${probe.error?.message ?? `exit ${probe.status}`}; install it or set BLENDER_BIN`,
  );
}
const version = parseBlenderVersion(probe.stdout);

const keys = selectKeys(
  positionals,
  ASSETS.map((a) => a.key),
);
const isKit = (key) => assetByKey(key).kind === 'kit';
const kitBuilding = keys.some(isKit);
// The kit is the heaviest build: start it first.
keys.sort((a, b) => Number(isKit(b)) - Number(isKit(a)));

const recorded = ASSETS.map((a) => join(root, a.manifest))
  .filter((file) => existsSync(file))
  .map((file) => JSON.parse(readFileSync(file, 'utf8')).blenderVersion);
const differing = versionMismatches(version, recorded);
if (differing.length > 0 && values['allow-version'] !== true) {
  throw new Error(
    `Blender ${version} differs from the manifests (${differing.join(', ')}); a version change can change the glbs. Use --allow-version to rebuild anyway.`,
  );
}

if (kitBuilding) {
  const missing = Object.values(ASSET_SOURCES)
    .flatMap((source) => source.files)
    .filter((file) => file.path.startsWith(KIT_INPUT_DIR) && !existsSync(join(root, file.path)));
  if (missing.length > 0) {
    throw new Error(`yard-kit sources missing (${missing[0].path}, ...); run pnpm assets:fetch`);
  }
}

const work = mkdtempSync(join(tmpdir(), 'glb-build-'));
const cores = availableParallelism();
const jobs = jobCount(keys.length, cores, jobsOverride);
console.log(`Blender ${version}: ${keys.length} key(s), ${jobs} at a time, staging in ${work}`);

const TIMED_OUT = 'timeout';
const GRACE_MS = 10_000;
/** Kit builds share one bake directory: they run one at a time. */
let kitQueue = Promise.resolve();

/** Children run in their own process group, so a signal reaches whatever they spawned. */
const live = new Set();
const signalGroup = (child, name) => {
  try {
    process.kill(-child.pid, name);
  } catch {
    // already gone
  }
};

let aborting = false;
function abort(code) {
  if (aborting) return;
  aborting = true;
  console.error(`interrupted; staged files and logs are in ${work}`);
  for (const child of live) signalGroup(child, 'SIGTERM');
  const started = Date.now();
  const timer = setInterval(() => {
    if (live.size > 0 && Date.now() - started < GRACE_MS) return;
    for (const child of live) signalGroup(child, 'SIGKILL');
    clearInterval(timer);
    process.exit(code);
  }, 50);
}
process.on('SIGINT', () => abort(130));
process.on('SIGTERM', () => abort(143));
process.on('SIGHUP', () => abort(129));

/** Runs a child to completion under a SIGTERM-then-SIGKILL timeout; resolves with its exit code. */
function exec(command, args, log, timeoutMs) {
  if (aborting) return Promise.reject(new Error('interrupted'));
  const fd = openSync(log, 'a');
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd: root, stdio: ['ignore', fd, fd], detached: true });
    live.add(child);
    let timedOut = false;
    const killer = setTimeout(() => {
      timedOut = true;
      signalGroup(child, 'SIGTERM');
      setTimeout(() => signalGroup(child, 'SIGKILL'), GRACE_MS).unref();
    }, timeoutMs);
    child.on('error', (error) => {
      live.delete(child);
      clearTimeout(killer);
      closeSync(fd);
      reject(error);
    });
    child.on('close', (code, signal) => {
      live.delete(child);
      clearTimeout(killer);
      closeSync(fd);
      resolve(timedOut ? TIMED_OUT : signal === null ? code : 128);
    });
  });
}

async function check(promise, what, log) {
  const code = await promise;
  if (code === TIMED_OUT) throw new Error(`${what} timed out; see ${log}`);
  if (code !== 0) throw new Error(`${what} failed (exit ${code}); see ${log}`);
}

const staged = [];

/** Builds and optimises one key into `work`; the checkout is not touched. */
async function stage(asset) {
  const { key } = asset;
  const kit = asset.kind === 'kit';
  const log = join(work, `${key}.log`);
  const outDir = join(work, kit ? 'kit-bake' : 'raw');
  mkdirSync(outDir, { recursive: true });
  const raw = join(outDir, `${key}.raw.glb`);
  const glb = join(work, `${key}.glb`);
  const globals = {
    PARAMS_PATH: join(root, asset.params),
    OUT_PATH: raw,
    EXPECTED_SHA256: runHashes(asset, root),
    ...(kit ? { SOURCES_DIR: join(root, KIT_INPUT_DIR) } : {}),
  };
  console.log(`${key}: building, log ${log}`);
  await check(
    exec(
      blender,
      [
        '-b',
        '--factory-startup',
        '--python-exit-code',
        '1',
        '--python-expr',
        pythonExpr(join(root, asset.script), globals),
      ],
      log,
      kit ? 900_000 : 600_000,
    ),
    `${key}: Blender`,
    log,
  );
  await check(
    exec(process.execPath, ['scripts/glb-optimise.mjs', key, raw, glb], log, 300_000),
    `${key}: glb-optimise`,
    log,
  );
  rmSync(raw, { force: true });
  staged.push({ asset, glb, bakeDir: kit ? outDir : undefined });
  console.log(`${key}: staged`);
}

function build(key) {
  const asset = assetByKey(key);
  if (asset.kind !== 'kit') return stage(asset);
  const run = kitQueue.then(() => stage(asset));
  kitQueue = run.catch(() => undefined);
  return run;
}

const failures = await runPool(keys, jobs, build);
if (failures.length > 0) {
  for (const { item, error } of failures) {
    console.error(error instanceof Error ? error.message : `${item}: ${String(error)}`);
  }
  console.error(`${failures.length} of ${keys.length} failed; nothing installed, logs in ${work}`);
  process.exit(1);
}

// Every key built: install. The kit atlases are encoded from the bake directory, which the texture
// tool reads in place, so that step cannot be staged.
try {
  for (const { asset, glb, bakeDir } of staged) {
    copyFileSync(glb, join(root, asset.glb));
    if (bakeDir !== undefined) {
      mkdirSync(join(root, KIT_BAKE_DIR), { recursive: true });
      for (const file of readdirSync(bakeDir)) {
        copyFileSync(join(bakeDir, file), join(root, KIT_BAKE_DIR, file));
      }
    }
  }
  const log = join(work, 'install.log');
  if (kitBuilding) {
    for (const texture of Object.keys(KIT_TEXTURES)) {
      await check(
        exec(process.execPath, ['scripts/texture.mjs', texture], log, 600_000),
        `texture ${texture}`,
        log,
      );
    }
  }
  await check(
    exec(process.execPath, ['scripts/glb-manifest.mjs', version], log, 300_000),
    'glb-manifest',
    log,
  );
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  console.error(
    `install failed part-way: src/render/assets may mix new and old files; rerun pnpm glb:build to finish (logs in ${work})`,
  );
  process.exit(1);
}
rmSync(work, { recursive: true, force: true });
console.log(`built ${keys.length} key(s) with Blender ${version}`);
