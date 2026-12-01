import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { changedFiles, classify, isDocsLike, isGateIrrelevant, scopeFor } from './ci-changes.ts';
import { resolveRelative, runtimeSpecifiers } from './import-graph.ts';

const ROOT = join(import.meta.dirname, '..');
const FULL = { e2e: true, gate: true };

describe('classify', () => {
  it('skips e2e and the gate for docs-like paths only', () => {
    const docs = ['docs/usage.md', 'README.md', '.claude/skills/release/SKILL.md', 'CLAUDE.md'];
    expect(classify(docs)).toEqual({ e2e: false, gate: false });
    expect(classify(['.github/CODEOWNERS', '.github/ISSUE_TEMPLATE/bug.yml'])).toEqual({
      e2e: false,
      gate: false,
    });
  });

  it('runs everything for anything the build or a test can read', () => {
    for (const path of [
      'src/sim/simulation.ts',
      'changelog.d/12.fix.md',
      'changelog.d/released.json',
      'e2e/layout-helpers.ts',
      'tools/changelog.ts',
      'public/favicon.svg',
      'package.json',
      'pnpm-lock.yaml',
      '.github/workflows/ci.yml',
      'src/README.md',
      'LICENSE',
      'index.html',
    ]) {
      expect(classify(['docs/usage.md', path]).e2e, path).toBe(true);
    }
  });

  it('runs the gate only for what it depends on', () => {
    for (const path of ['src/sim/a.ts', 'src/einweiser/a.ts', 'src/new-dir/a.ts', 'package.json']) {
      expect(classify([path]).gate, path).toBe(true);
    }
    for (const path of ['src/render/a.ts', 'e2e/a.spec.ts', 'changelog.d/1.fix.md', 'tools/x.ts']) {
      expect(classify([path]), path).toEqual({ e2e: true, gate: false });
    }
    expect(classify(['tools/ci-changes.ts']).gate).toBe(true);
  });

  it('runs everything for an empty list', () => {
    expect(classify([])).toEqual(FULL);
  });

  it('never skips the gate while running e2e less', () => {
    for (const path of ['docs/a.md', 'a.md', '.claude/a', '.github/CODEOWNERS']) {
      expect(isDocsLike(path) && !isGateIrrelevant(path), path).toBe(false);
    }
  });
});

// The gate's real import closure must stay inside the paths `classify` treats as relevant.
it('no file the gate imports is classed as gate-irrelevant', () => {
  const seen = new Set<string>();
  const stack = readdirSync(join(ROOT, 'src/einweiser'))
    .filter((name) => /^gate-.*\.test\.ts$/.test(name) && name !== 'gate-recovery.test.ts')
    .map((name) => `src/einweiser/${name}`);
  expect(stack.length).toBeGreaterThan(0);
  // A specifier the walk cannot follow (`./x.js`, `./x.json`) would hide what it loads.
  const unresolved: string[] = [];
  for (let file = stack.pop(); file !== undefined; file = stack.pop()) {
    if (seen.has(file)) continue;
    seen.add(file);
    for (const { text } of runtimeSpecifiers(file)) {
      if (!text.startsWith('.')) continue;
      const next = resolveRelative(file, text);
      if (next === undefined) unresolved.push(`${file}: ${text}`);
      else stack.push(next);
    }
  }
  expect(unresolved).toEqual([]);
  expect([...seen].filter(isGateIrrelevant)).toEqual([]);
});

describe('changed paths of a PR merge commit', () => {
  const GIT_ENV = {
    ...process.env,
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_AUTHOR_NAME: 'Test',
    GIT_AUTHOR_EMAIL: 'test@example.com',
    GIT_COMMITTER_NAME: 'Test',
    GIT_COMMITTER_EMAIL: 'test@example.com',
  };
  const dirs: string[] = [];
  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  const repo = (): { dir: string; git: (...args: string[]) => string } => {
    const dir = mkdtempSync(join(tmpdir(), 'ci-changes-'));
    dirs.push(dir);
    const git = (...args: string[]): string =>
      execFileSync('git', args, { cwd: dir, env: GIT_ENV, encoding: 'utf8', stdio: 'pipe' });
    git('init', '-q', '-b', 'develop');
    return { dir, git };
  };
  const write = (dir: string, path: string, text: string): void => {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  };

  // A PR branch from `base`, then a newer base commit, then the merge ref GitHub builds.
  const merged = (
    pr: (dir: string, git: (...args: string[]) => string) => void,
  ): { dir: string; head: string } => {
    const { dir, git } = repo();
    write(dir, 'src/old.ts', 'export const a = 1;\nexport const b = 2;\nexport const c = 3;\n');
    // A second source file keeps git from reading the move as a directory rename.
    write(dir, 'src/keep.ts', 'export const k = 1;\n');
    write(dir, 'docs/a.md', 'a\n');
    git('add', '.');
    git('commit', '-q', '-m', 'base');
    git('switch', '-q', '-c', 'pr');
    pr(dir, git);
    git('add', '-A');
    git('commit', '-q', '-m', 'pr');
    git('switch', '-q', 'develop');
    write(dir, 'src/newer-on-base.ts', 'export {};\n');
    git('add', '.');
    git('commit', '-q', '-m', 'base moved');
    git('merge', '-q', '--no-ff', '-m', 'merge', 'pr');
    return { dir, head: git('rev-parse', 'pr').trim() };
  };

  it('lists the PR changes only, not what the base gained since the branch point', () => {
    const { dir, head } = merged((d) => write(d, 'docs/b.md', 'b\n'));
    expect(changedFiles(dir, head)).toEqual(['docs/b.md']);
    expect(scopeFor('pull_request', 'develop', head, dir)).toEqual({ e2e: false, gate: false });
  });

  it('lists both sides of a rename, so source moved into docs still runs e2e', () => {
    const { dir, head } = merged((_dir, git) => {
      git('mv', 'src/old.ts', 'docs/moved.md');
    });
    expect(changedFiles(dir, head)?.sort()).toEqual(['docs/moved.md', 'src/old.ts']);
    expect(scopeFor('pull_request', 'develop', head, dir)).toEqual(FULL);
  });

  it('is full for a PR head that merged its base in, whose first-parent diff is docs only', () => {
    const { dir, git } = repo();
    write(dir, 'src/a.ts', 'export {};\n');
    git('add', '.');
    git('commit', '-q', '-m', 'base');
    git('switch', '-q', '-c', 'pr');
    write(dir, 'src/b.ts', 'export {};\n');
    git('add', '.');
    git('commit', '-q', '-m', 'pr code');
    git('switch', '-q', 'develop');
    write(dir, 'docs/b.md', 'b\n');
    git('add', '.');
    git('commit', '-q', '-m', 'docs on base');
    git('switch', '-q', 'pr');
    git('merge', '-q', '--no-ff', '-m', 'merge develop', 'develop');
    expect(git('diff', '--name-only', 'HEAD^1', 'HEAD').trim()).toBe('docs/b.md');
    const head = git('rev-parse', 'HEAD').trim();
    expect(changedFiles(dir, head)).toBeUndefined();
    expect(scopeFor('pull_request', 'develop', head, dir)).toEqual(FULL);
  });

  it('is full outside a merge checkout, for pushes, and for PRs into main', () => {
    const { dir } = repo();
    write(dir, 'docs/a.md', 'a\n');
    execFileSync('git', ['add', '.'], { cwd: dir, env: GIT_ENV });
    execFileSync('git', ['commit', '-q', '-m', 'one'], { cwd: dir, env: GIT_ENV });
    expect(changedFiles(dir, '')).toBeUndefined();
    expect(scopeFor('pull_request', 'develop', '', dir)).toEqual(FULL);
    const docsOnly = merged((d) => write(d, 'docs/b.md', 'b\n'));
    expect(changedFiles(docsOnly.dir, '')).toBeUndefined();
    expect(scopeFor('push', '', '', docsOnly.dir)).toEqual(FULL);
    expect(scopeFor('workflow_dispatch', '', '', docsOnly.dir)).toEqual(FULL);
    expect(scopeFor('pull_request', 'main', docsOnly.head, docsOnly.dir)).toEqual(FULL);
    expect(scopeFor('pull_request', 'release/1.0.0', docsOnly.head, docsOnly.dir)).toEqual({
      e2e: false,
      gate: false,
    });
  });
});
