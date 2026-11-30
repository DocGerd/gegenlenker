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
}

const FULL: Scope = { e2e: true, gate: true };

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

export const isDocsLike = (path: string): boolean => DOCS_LIKE.some((re) => re.test(path));
export const isGateIrrelevant = (path: string): boolean =>
  GATE_IRRELEVANT.some((re) => re.test(path));

export const classify = (files: readonly string[]): Scope =>
  files.length === 0
    ? FULL
    : { e2e: !files.every(isDocsLike), gate: !files.every(isGateIrrelevant) };

/**
 * Paths a PR changes: its merge commit against the base tip it was merged into. `--no-renames`
 * lists both sides of a rename, so moving a source file into `docs/` still counts. Undefined unless
 * `cwd` checks out a merge whose second parent is `headSha`: a PR head that merged its base in has
 * two parents too, and its first-parent diff is what the base brought in.
 */
export const changedFiles = (cwd: string, headSha: string): string[] | undefined => {
  try {
    const git = (...args: string[]): string =>
      execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    if (git('rev-parse', '--verify', '--quiet', 'HEAD^2').trim() !== headSha) return undefined;
    return git('diff', '--name-only', '--no-renames', '-z', 'HEAD^1', 'HEAD')
      .split('\0')
      .filter((path) => path !== '');
  } catch {
    return undefined;
  }
};

/** Only a PR into a branch other than `main` is narrowed; every other run is full. */
export const scopeFor = (event: string, baseRef: string, headSha: string, cwd: string): Scope => {
  if (event !== 'pull_request' || baseRef === 'main') return FULL;
  const files = changedFiles(cwd, headSha);
  return files === undefined ? FULL : classify(files);
};

if (import.meta.main) {
  const { EVENT = '', BASE_REF = '', HEAD_SHA = '' } = process.env;
  const scope = scopeFor(EVENT, BASE_REF, HEAD_SHA, process.cwd());
  const lines = `e2e=${String(scope.e2e)}\ngate=${String(scope.gate)}\n`;
  console.log(lines);
  const out = process.env['GITHUB_OUTPUT'];
  if (out !== undefined) appendFileSync(out, lines);
}
