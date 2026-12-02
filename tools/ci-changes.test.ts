import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  LAYOUT_COVERED,
  changedFiles,
  classify,
  isDocsLike,
  isGateIrrelevant,
  isLayoutRelevant,
  pushedFiles,
  scopeFor,
} from './ci-changes.ts';
import { resolveRelative, runtimeSpecifiers } from './import-graph.ts';

const ROOT = join(import.meta.dirname, '..');
const FULL = { e2e: true, gate: true, layout: true };
const NONE = { e2e: false, gate: false, layout: false };

describe('classify', () => {
  it('skips e2e and the gate for docs-like paths only', () => {
    const docs = ['docs/usage.md', 'README.md', '.claude/skills/release/SKILL.md', 'CLAUDE.md'];
    expect(classify(docs)).toEqual(NONE);
    expect(classify(['.github/CODEOWNERS', '.github/ISSUE_TEMPLATE/bug.yml'])).toEqual(NONE);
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
      expect(classify([path]), path).toEqual({ e2e: true, gate: false, layout: false });
    }
    expect(classify(['tools/ci-changes.ts']).gate).toBe(true);
  });

  it('runs the layout sweep only for a covered file or the sweep itself', () => {
    for (const path of ['src/hud/pane-layout.ts', 'src/render/viewports.ts', 'src/i18n/de.ts']) {
      expect(classify(['docs/a.md', path]).layout, path).toBe(true);
    }
    for (const path of ['src/sim/a.ts', 'src/hud/other.ts', 'docs/a.md', 'src/render/skyline.ts']) {
      expect(classify([path]).layout, path).toBe(false);
    }
    expect(classify(['src/render/viewports.verify.ts']).layout).toBe(true);
    expect(classify(['src/render/viewports-css.ts']).layout).toBe(true);
    expect(classify(['vitest.verify.config.ts']).layout).toBe(true);
    expect(classify(['src/render/viewports-css.test.ts']).layout).toBe(false);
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

// `.claude/skills/verify-viewport-layout/SKILL.md` names the covered files twice: the bullets of
// "When" and the staleness command of "Coverage record". Both must match what CI scopes on.
describe('the layout sweep covers what its skill lists', () => {
  const skill = readFileSync(join(ROOT, '.claude/skills/verify-viewport-layout/SKILL.md'), 'utf8');
  const sorted = [...LAYOUT_COVERED].sort();

  it('lists the same files in its When bullets', () => {
    const when = skill.slice(skill.indexOf('## When'), skill.indexOf('## Run'));
    const listed = [...when.matchAll(/`(src\/[^`\s]+\.(?:ts|css))`/g)].map((m) => m[1] ?? '');
    expect([...new Set(listed)].sort()).toEqual(sorted);
  });

  it('lists the same files in its staleness command', () => {
    const command = /^git log .* -- (.+)$/m.exec(skill)?.[1] ?? '';
    expect(command.split(' ').sort()).toEqual(sorted);
  });

  it('names files that exist', () => {
    for (const path of LAYOUT_COVERED) expect(existsSync(join(ROOT, path)), path).toBe(true);
    expect(isLayoutRelevant('src/render/viewports.verify.ts')).toBe(true);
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
    expect(scopeFor('pull_request', 'develop', head, dir)).toEqual(NONE);
  });

  it('lists both sides of a rename, so source moved into docs still runs e2e', () => {
    const { dir, head } = merged((_dir, git) => {
      git('mv', 'src/old.ts', 'docs/moved.md');
    });
    expect(changedFiles(dir, head)?.sort()).toEqual(['docs/moved.md', 'src/old.ts']);
    expect(scopeFor('pull_request', 'develop', head, dir)).toEqual({ ...FULL, layout: false });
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
    expect(scopeFor('pull_request', 'release/1.0.0', docsOnly.head, docsOnly.dir)).toEqual(NONE);
  });

  it('lists the PR changes of a covered path, and runs the sweep for it', () => {
    const { dir, head } = merged((d) => write(d, 'src/hud/pane-layout.ts', 'export {};\n'));
    expect(changedFiles(dir, head)).toEqual(['src/hud/pane-layout.ts']);
    expect(scopeFor('pull_request', 'develop', head, dir)).toEqual({
      e2e: true,
      gate: false,
      layout: true,
    });
  });

  describe('a push', () => {
    // `e2e` and the gate run on every push; only the sweep is narrowed, and only for a push of one
    // commit on top of the tip it was pushed over.
    const pushed = (path: string): { dir: string; before: string; after: string } => {
      const { dir, git } = repo();
      write(dir, 'src/a.ts', 'export {};\n');
      git('add', '.');
      git('commit', '-q', '-m', 'base');
      const before = git('rev-parse', 'HEAD').trim();
      git('switch', '-q', '-c', 'pr');
      write(dir, path, 'x\n');
      git('add', '.');
      git('commit', '-q', '-m', 'pr');
      git('switch', '-q', 'develop');
      git('merge', '-q', '--no-ff', '-m', 'merge', 'pr');
      return { dir, before, after: git('rev-parse', 'HEAD').trim() };
    };

    it('skips the sweep when the merge leaves the covered files alone', () => {
      const { dir, before } = pushed('docs/b.md');
      expect(pushedFiles(dir, before)).toEqual(['docs/b.md']);
      expect(scopeFor('push', '', '', dir, before)).toEqual({ ...FULL, layout: false });
    });

    it('runs the sweep when the merge touches a covered file', () => {
      const { dir, before } = pushed('src/hud/hud.ts');
      expect(scopeFor('push', '', '', dir, before)).toEqual(FULL);
    });

    it('runs the sweep when the pushed-over tip is not the first parent', () => {
      const { dir } = pushed('docs/b.md');
      expect(pushedFiles(dir, '0'.repeat(40))).toBeUndefined();
      expect(scopeFor('push', '', '', dir, '0'.repeat(40))).toEqual(FULL);
      expect(scopeFor('push', '', '', dir, '')).toEqual(FULL);
    });
  });
});
