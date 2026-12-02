// Decides which heavy CI jobs a PR needs, from the paths its merge commit changes. Anything not
// named below counts as relevant: a new path runs every job until it is listed here.

import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import process from 'node:process';

export interface Scope {
  /** `e2e`, `channels` and `webgpu` build and drive the app. */
  readonly e2e: boolean;
  /** `einweiser-gate` runs the sim-side vitest gate. */
  readonly gate: boolean;
  /** `verify-layout` runs the viewport sweep (`LAYOUT_COVERED`). */
  readonly layout: boolean;
}

const FULL: Scope = { e2e: true, gate: true, layout: true };

/**
 * Paths neither the build nor e2e reads (`lint` and `unit` always run and still see them).
 * `changelog.d/` is not here: the app bundles it (`src/app/whats-new-source.ts`).
 */
const DOCS_LIKE: readonly RegExp[] = [
  /^docs\//,
  /^\.claude\//,
  /^[^/]+\.md$/,
  /^\.github\/(CODEOWNERS|PULL_REQUEST_TEMPLATE\.md|dependabot\.yml|ISSUE_TEMPLATE\/)/,
];

/** The gate's import closure is `src/{einweiser,sim,contracts,vehicles,content,scoring}` (`ci-changes.test.ts` pins it). */
const GATE_IRRELEVANT: readonly RegExp[] = [
  ...DOCS_LIKE,
  /^changelog\.d\//,
  /^(e2e|dev|public|scripts)\//,
  /^index\.html$/,
  /^src\/(render|hud|input|app|pwa|i18n|styles)\//,
  // This file decides the gate: editing it runs everything.
  /^tools\/(?!ci-changes\.ts$)/,
];

/**
 * The files `.claude/skills/verify-viewport-layout/SKILL.md` lists as covered (`ci-changes.test.ts`
 * pins both lists to this one), and the sweep's own spec and CSS reader.
 */
export const LAYOUT_COVERED: readonly string[] = [
  'src/render/viewports.ts',
  'src/render/cockpit-band.ts',
  'src/render/cockpit-camera.ts',
  'src/render/close-mirror.ts',
  'src/render/quality.ts',
  'src/contracts/render.ts',
  'src/i18n/en.ts',
  'src/i18n/de.ts',
  'src/styles/tokens.css',
  'src/input/controls.css',
  'src/hud/hud.css',
  'src/hud/hud.ts',
  'src/hud/pane-layout.ts',
  'src/hud/hud-markup.ts',
  'src/hud/toast.ts',
  'src/hud/goal-cue.ts',
  'src/hud/sight-cue.ts',
  'src/input/legend.ts',
];

const LAYOUT_SWEEP: readonly string[] = [
  'src/render/viewports.verify.ts',
  'src/render/viewports-css.ts',
  'vitest.verify.config.ts',
];

export const isLayoutRelevant = (path: string): boolean =>
  LAYOUT_COVERED.includes(path) || LAYOUT_SWEEP.includes(path);

export const isDocsLike = (path: string): boolean => DOCS_LIKE.some((re) => re.test(path));
export const isGateIrrelevant = (path: string): boolean =>
  GATE_IRRELEVANT.some((re) => re.test(path));

export const classify = (files: readonly string[]): Scope =>
  files.length === 0
    ? FULL
    : {
        e2e: !files.every(isDocsLike),
        gate: !files.every(isGateIrrelevant),
        layout: files.some(isLayoutRelevant),
      };

const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

const diffNames = (cwd: string): string[] =>
  git(cwd, 'diff', '--name-only', '--no-renames', '-z', 'HEAD^1', 'HEAD')
    .split('\0')
    .filter((path) => path !== '');

/**
 * Paths a PR changes: its merge commit against the base tip it was merged into. `--no-renames`
 * lists both sides of a rename, so moving a source file into `docs/` still counts. Undefined unless
 * `cwd` checks out a merge whose second parent is `headSha`: a PR head that merged its base in has
 * two parents too, and its first-parent diff is what the base brought in.
 */
export const changedFiles = (cwd: string, headSha: string): string[] | undefined => {
  try {
    if (git(cwd, 'rev-parse', '--verify', '--quiet', 'HEAD^2').trim() !== headSha) return undefined;
    return diffNames(cwd);
  } catch {
    return undefined;
  }
};

/**
 * Paths a push brings: `HEAD` against its first parent, which is exact only when that parent is the
 * pushed-over tip (`beforeSha`); a push of several commits, or a new branch, is undefined.
 */
export const pushedFiles = (cwd: string, beforeSha: string): string[] | undefined => {
  try {
    if (git(cwd, 'rev-parse', '--verify', '--quiet', 'HEAD^1').trim() !== beforeSha)
      return undefined;
    return diffNames(cwd);
  } catch {
    return undefined;
  }
};

/**
 * A PR into a branch other than `main` is narrowed; so is a push for `layout` alone (`e2e` and the
 * gate run on every push). Every other run is full.
 */
export const scopeFor = (
  event: string,
  baseRef: string,
  headSha: string,
  cwd: string,
  beforeSha = '',
): Scope => {
  if (event === 'push') {
    const files = pushedFiles(cwd, beforeSha);
    return { ...FULL, layout: files === undefined || files.some(isLayoutRelevant) };
  }
  if (event !== 'pull_request' || baseRef === 'main') return FULL;
  const files = changedFiles(cwd, headSha);
  return files === undefined ? FULL : classify(files);
};

if (import.meta.main) {
  const { EVENT = '', BASE_REF = '', HEAD_SHA = '', BEFORE_SHA = '' } = process.env;
  const scope = scopeFor(EVENT, BASE_REF, HEAD_SHA, process.cwd(), BEFORE_SHA);
  const lines = `e2e=${String(scope.e2e)}\ngate=${String(scope.gate)}\nlayout=${String(scope.layout)}\n`;
  console.log(lines);
  const out = process.env['GITHUB_OUTPUT'];
  if (out !== undefined) appendFileSync(out, lines);
}
