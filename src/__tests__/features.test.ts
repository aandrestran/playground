import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import catalog from '@/debug/actions.json';

/**
 * features.json maps each feature to its code, its tests and `npm run drive` steps that reach it.
 * A map that points at a moved file, misses a new one, or names an unknown action sends the next
 * contributor the wrong way, so these checks keep it current.
 */
const ROOT = fileURLToPath(new URL('../../', import.meta.url));

interface Feature {
  readonly summary: string;
  readonly files: readonly string[];
  readonly tests: readonly string[];
  readonly drive: readonly string[];
}
interface FeatureMap {
  readonly shared: readonly string[];
  readonly features: Readonly<Record<string, Feature>>;
}

const map = JSON.parse(readFileSync(join(ROOT, 'features.json'), 'utf8')) as FeatureMap;
const features = Object.entries(map.features);

/** The flags drive.py defines, and whether each takes a value. */
function driveFlags(): Map<string, boolean> {
  const source = readFileSync(join(ROOT, 'tests/e2e/drive.py'), 'utf8');
  return new Map(
    [...source.matchAll(/add_argument\("(--[\w-]+)"(.*)\)$/gm)].map(([, flag, rest]) => [flag, !rest.includes('store_true')]),
  );
}

/** What is wrong with a recipe: unknown flags, missing values, unknown actions. */
export function recipeProblems(recipe: readonly string[], flags: Map<string, boolean>, actions: readonly string[]): string[] {
  const problems: string[] = [];
  for (let index = 0; index < recipe.length; index++) {
    const flag = recipe[index];
    const takesValue = flags.get(flag);
    if (takesValue === undefined || flag === '--recipe' || flag === '--url' || flag === '--out') {
      problems.push(`"${flag}" is not a step drive.py takes in a recipe`);
      continue;
    }
    if (!takesValue) continue;
    const value = recipe[++index];
    if (value === undefined || value.startsWith('--')) problems.push(`${flag} needs a value`);
    else if (flag === '--act' && !actions.includes(value.split(/\s+/)[0])) problems.push(`unknown action in --act "${value}"`);
  }
  if (!recipe.some((flag) => flag === '--act' || flag === '--click' || flag === '--key' || flag === '--link')) {
    problems.push('the recipe never reaches the feature: add an --act, --click, --key or --link step');
  }
  return problems;
}

describe('the feature map', () => {
  it('points only at paths that exist', () => {
    const listed = [...map.shared, ...features.flatMap(([, feature]) => [...feature.files, ...feature.tests])];
    const missing = listed.filter((path) => {
      const full = join(ROOT, path);
      return !existsSync(full) || statSync(full).isDirectory() !== path.endsWith('/');
    });
    expect(missing, 'Fix or remove these entries in features.json (folders end with /)').toEqual([]);
  });

  it('gives every source and test file a feature, or lists it as shared', () => {
    const entries = [...map.shared, ...features.flatMap(([, feature]) => [...feature.files, ...feature.tests])];
    const covered = (file: string) => entries.some((entry) => (entry.endsWith('/') ? file.startsWith(entry) : file === entry));
    const tracked = execFileSync('git', ['ls-files', 'src', 'api', 'tests/e2e'], { cwd: ROOT, encoding: 'utf8' })
      .split('\n')
      .filter((file) => /^(src|api)\//.test(file) || /^tests\/e2e\/test_\w+\.py$/.test(file));
    expect(tracked.length).toBeGreaterThan(100);
    expect(tracked.filter((file) => !covered(file)), 'Add each file to a feature in features.json, or to shared').toEqual([]);
  });

  it('describes each feature with code, tests and drive steps that reach it', () => {
    const flags = driveFlags();
    expect([...flags.keys()]).toEqual(expect.arrayContaining(['--act', '--click', '--shot', '--recipe']));
    const actions = Object.keys(catalog.actions);
    const problems = features.flatMap(([name, { summary, files, tests, drive }]) => [
      ...(summary && files.length > 0 && tests.length > 0 ? [] : [`${name}: needs a summary, files and tests`]),
      ...recipeProblems(drive, flags, actions).map((problem) => `${name}: ${problem}`),
    ]);
    expect(problems).toEqual([]);
  });

  it('flags recipes that drive.py could not run', () => {
    const flags = new Map([
      ['--act', true],
      ['--shot', false],
      ['--recipe', true],
    ]);
    expect(recipeProblems(['--act', 'focusLocation paris', '--shot'], flags, ['focusLocation'])).toEqual([]);
    expect(recipeProblems(['--act', 'teleport home', '--sleep', '--shot'], flags, ['focusLocation'])).toEqual([
      'unknown action in --act "teleport home"',
      '"--sleep" is not a step drive.py takes in a recipe',
    ]);
    expect(recipeProblems(['--shot', '--act'], flags, [])).toEqual(['--act needs a value']);
    expect(recipeProblems(['--shot'], flags, [])).toEqual([
      'the recipe never reaches the feature: add an --act, --click, --key or --link step',
    ]);
  });
});
