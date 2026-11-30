// Imported by scripts/glb-build.mjs through Node's type stripping: no enums, type-only imports.

export const BLENDER_VERSION_LINE = /^Blender (\d+(?:\.\d+)*)/m;
export const MAX_JOBS = 4;

/** The requested keys without repeats, in the given order; none requested means every key. */
export function selectKeys(requested: readonly string[], all: readonly string[]): string[] {
  const unknown = requested.filter((key) => !all.includes(key));
  if (unknown.length > 0) {
    throw new Error(`unknown key ${unknown.join(', ')}; one of ${all.join(', ')}`);
  }
  return requested.length === 0 ? [...all] : [...new Set(requested)];
}

export const jobCount = (keys: number, cores: number, override?: number): number =>
  Math.max(1, override ?? Math.min(keys, cores, MAX_JOBS));

/** The version from `blender --version`, e.g. `5.3.0`. */
export function parseBlenderVersion(output: string): string {
  const version = BLENDER_VERSION_LINE.exec(output)?.[1];
  if (version === undefined) throw new Error(`no Blender version in: ${output.slice(0, 200)}`);
  return version;
}

/** The recorded versions that differ from the one about to build. */
export const versionMismatches = (version: string, recorded: readonly string[]): string[] => [
  ...new Set(recorded.filter((v) => v !== version)),
];

/** A `--python-expr` that runs `script` unmodified with `globals` pre-set. */
export const pythonExpr = (script: string, globals: Readonly<Record<string, unknown>>): string =>
  `import json, runpy; runpy.run_path(${JSON.stringify(script)}, init_globals=json.loads(${JSON.stringify(JSON.stringify(globals))}))`;

/** Runs every item with at most `limit` in flight; a failure does not stop the others. */
export async function runPool<T>(
  items: readonly T[],
  limit: number,
  run: (item: T) => Promise<void>,
): Promise<{ item: T; error: unknown }[]> {
  const failures: { item: T; error: unknown }[] = [];
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const item = items[next++] as T;
      try {
        await run(item);
      } catch (error) {
        failures.push({ item, error });
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return failures;
}
