/**
 * npm run prove-fix: does a test this change adds or edits fail without the fix?
 *
 * It runs the change's tests twice: in the working tree ("with the fix"), and in a copy of the commit
 * before the change with the change's test files put in ("without the fix"). A test proves the fix
 * when it passes with the fix and fails without it. `npm run prove-fix -- --help` explains the
 * output; .github/workflows/prove-fix.yml runs it on pull requests that are fixes.
 */
import { spawnSync, type SpawnSyncOptions } from 'node:child_process';
import { createRequire } from 'node:module';
import {
  appendFileSync,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readlinkSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const HELP = `usage: npm run prove-fix -- [--base REF] [--summary FILE] [--keep]
       npm run prove-fix -- --decide EVENT [--base REF] [--summary FILE]     (for CI)

Shows whether this change's tests catch the bug it fixes. It runs the change's test files twice (see
"What runs"): in the working tree, with the fix, and in a copy of the commit before the change with
the change's test files put in, without the fix. A test proves the fix when it passes with the fix
and fails without it. Run it after you add a test that reproduces a bug and fix the bug.

The change is everything in this working tree that differs from --base: commits on the branch,
uncommitted edits, and new files git does not ignore. CI checks only what you commit and push, so
the report lists the files that are not committed yet. Files in tests/ or __tests__/ folders, and
*.test.* or *.spec.* files, are tests. Changes to other files in src/, api/, scripts/, public/,
index.html or vite.config.ts are the fix. A change with none of those has no fix to prove.

What runs:
  unit tests     every *.test.* or *.spec.* file (.ts, .tsx, .js) the change adds or edits, whole:
                 any of its tests can prove the fix, and the report names the ones the change adds
                 or edits
  browser tests  only the tests the change adds or edits in tests/e2e/test_*.py, offline, each side
                 against its own build (tests that use a changed helper or table count as edited)

A test cannot prove the fix, and is not counted, when it would fail without the fix whatever it
checks: its file does not type-check (tsc) against the code before the fix, or imports a changed
test file that does not, and then none of that file's tests count; or it calls a debug action
only the fix adds.

The report is Markdown, the same text CI shows in the job summary. It ends with a table of every
test it compared, collapsed in a <details> block.

options:
  --base REF      the commit before the fix (default: the merge base of HEAD and origin/main, or
                  of HEAD and main when there is no origin/main)
  --summary FILE  also append the report to FILE (CI passes $GITHUB_STEP_SUMMARY)
  --keep          do not delete the copy without the fix afterwards (its path is printed when the
                  run starts), to look into a result
  --decide EVENT  for CI: read the pull request from a GitHub event file, say whether it is a fix
                  (its title starts with fix: or fix(scope):, or it closes an issue labelled bug),
                  and write fix=true|false and browser=true|false to $GITHUB_OUTPUT

exit status: 0 a test proves the fix, or there is no fix to prove; 1 no test proves the fix;
2 it could not run (an unknown --base, a git error, or a test run that could not start)`;

export type Kind = 'test' | 'code' | 'other';

/** Tests: tests/, __tests__/ folders and *.test.* / *.spec.* files. Code: what the app is built and served from. */
export function kindOf(file: string): Kind {
  if (file.startsWith('tests/') || /(^|\/)__tests__\//.test(file) || isUnitTest(file)) return 'test';
  if (/^(src|api|scripts|public)\//.test(file) || file === 'index.html' || file === 'vite.config.ts') return 'code';
  return 'other';
}

export const isUnitTest = (file: string): boolean => /\.(test|spec)\.[cm]?[jt]sx?$/.test(file);
export const isBrowserTest = (file: string): boolean => /^tests\/e2e\/test_[^/]+\.py$/.test(file);
const isTypeScript = (file: string): boolean => /\.[cm]?tsx?$/.test(file) && !file.endsWith('.d.ts');

export interface Change {
  readonly file: string;
  readonly status: 'added' | 'edited' | 'deleted';
}

export interface Outcome {
  readonly status: 'passed' | 'failed' | 'skipped';
  /** The first line of what went wrong, for a failure. */
  readonly message?: string;
  /** The line its test starts on, when the runner says. */
  readonly line?: number;
}

/** One test file's results: whether it loaded, and each of its tests by name. */
export interface FileResults {
  readonly loaded: boolean;
  readonly error?: string;
  readonly tests: ReadonlyMap<string, Outcome>;
}

/** Results by file, relative to the tree's root. */
export type Results = ReadonlyMap<string, FileResults>;

export interface Row {
  readonly file: string;
  readonly test: string;
  readonly kind: 'unit' | 'browser';
  readonly withFix?: Outcome;
  readonly withoutFix?: Outcome;
  /** Why this test cannot prove the fix, when it cannot. */
  readonly excluded?: string;
  /** Whether the change adds or edits this test; undefined when that is not known. */
  readonly changed?: boolean;
}

/** A failure that is the tool's or the environment's, not the change's: exit 2. */
export class CannotRun extends Error {}

/** The first line of an error, without ANSI colours, at most 240 characters. */
export function firstLine(text: string | undefined): string {
  // ANSI colour codes start with the escape character, U+001B.
  const plain = (text ?? '').replace(/\u001b\[[0-9;]*m/g, '');
  const line = plain.split('\n').map((l) => l.trim()).find(Boolean) ?? '';
  return line.length > 240 ? `${line.slice(0, 239)}…` : line;
}

/** Reads `vitest run --reporter=json`'s report into results by file, relative to root. */
export function readVitestReport(report: unknown, root: string): Results {
  const files = new Map<string, FileResults>();
  const testResults = (report as { testResults?: unknown[] }).testResults ?? [];
  for (const raw of testResults) {
    const file = raw as {
      name: string;
      status: string;
      message?: string;
      assertionResults?: Array<{
        fullName: string;
        ancestorTitles?: string[];
        title?: string;
        status: string;
        failureMessages?: string[];
        location?: { line: number };
      }>;
    };
    const tests = new Map<string, Outcome>();
    for (const a of file.assertionResults ?? []) {
      // describe › test, as the report shows a file › test.
      const full = a.title === undefined ? a.fullName.trim() : [...(a.ancestorTitles ?? []), a.title].join(' › ');
      let name = full;
      for (let n = 2; tests.has(name); n += 1) name = `${full} (${n})`;
      const status = a.status === 'passed' ? 'passed' : a.status === 'failed' ? 'failed' : 'skipped';
      const outcome: Outcome = status === 'failed' ? { status, message: firstLine(a.failureMessages?.[0]) } : { status };
      tests.set(name, a.location ? { ...outcome, line: a.location.line } : outcome);
    }
    const loaded = tests.size > 0 || file.status === 'passed';
    const relative = path.relative(root, file.name).split(path.sep).join('/');
    files.set(relative, loaded ? { loaded, tests } : { loaded, tests, error: firstLine(file.message) });
  }
  return files;
}

/**
 * The lines of the new version that a `git diff -U0` adds or changes. A removal counts as the gap
 * after the line it follows (that line + 0.5), so it falls inside the test it was removed from.
 */
export function touchedLines(diff: string): number[] {
  const out: number[] = [];
  for (const m of diff.matchAll(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/gm)) {
    const start = Number(m[1]);
    const count = m[2] === undefined ? 1 : Number(m[2]);
    if (count === 0) out.push(start + 0.5);
    for (let line = start; line < start + count; line += 1) out.push(line);
  }
  return out;
}

/**
 * The tests a change adds or edits: those with a touched line between their first line and the last
 * line of the call that starts there (spans: first line -> last line). Undefined when no test has a line.
 */
export function touchedTests(
  tests: ReadonlyMap<string, Outcome>,
  spans: ReadonlyMap<number, number>,
  touched: readonly number[],
): Set<string> | undefined {
  if (![...tests.values()].some((o) => o.line !== undefined)) return undefined;
  const out = new Set<string>();
  for (const [name, { line }] of tests) {
    if (line === undefined) continue;
    const last = spans.get(line) ?? line;
    if (touched.some((t) => t >= line && t <= last)) out.add(name);
  }
  return out;
}

/** The first type error in each file of `tsc --pretty false` output, as "line N: message". */
export function readTypeErrors(output: string): Map<string, string> {
  const errors = new Map<string, string>();
  for (const line of output.split('\n')) {
    const m = /^(.+?)\((\d+),\d+\): error TS\d+: (.*)$/.exec(line.trim());
    const file = m?.[1].split(path.sep).join('/');
    if (m && file && !errors.has(file)) errors.set(file, `line ${m[2]}: ${m[3]}`);
  }
  return errors;
}

/** Relative imports in a TypeScript file, resolved against `files` (paths from the root). */
export function localImports(file: string, source: string, files: ReadonlySet<string>): string[] {
  const found: string[] = [];
  const specifiers = source.matchAll(/(?:\bfrom\s*|\bimport\s*\(?\s*)['"](\.{1,2}\/[^'"]+)['"]/g);
  for (const [, spec] of specifiers) {
    const target = path.posix.normalize(path.posix.join(path.posix.dirname(file), spec));
    const candidates = [target, `${target}.ts`, `${target}.tsx`, `${target}/index.ts`, `${target}/index.tsx`, target.replace(/\.js$/, '.ts'), target.replace(/\.jsx?$/, '.tsx')];
    const hit = candidates.find((c) => files.has(c));
    if (hit) found.push(hit);
  }
  return found;
}

/**
 * Which unit test files cannot prove the fix, and why: the ones that do not compile against the code
 * before the fix, or import (through changed test files) one that does not.
 */
export function uncompiled(
  unitTests: readonly string[],
  errors: ReadonlyMap<string, string>,
  sources: ReadonlyMap<string, string>,
): Map<string, string> {
  const files = new Set(sources.keys());
  const out = new Map<string, string>();
  for (const test of unitTests) {
    const seen = new Set<string>();
    const queue = [test];
    while (queue.length) {
      const file = queue.shift() as string;
      if (seen.has(file)) continue;
      seen.add(file);
      const error = errors.get(file);
      if (error) {
        const where = file === test ? '' : ` in ${file}, which it imports`;
        out.set(test, `does not compile against the code before the fix (${error}${where})`);
        break;
      }
      queue.push(...localImports(file, sources.get(file) ?? '', files));
    }
  }
  return out;
}

const XML_ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const unescapeXml = (s: string): string =>
  s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (whole, e: string) =>
    e[0] === '#'
      ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1)))
      : (XML_ENTITIES[e] ?? whole),
  );
const attributes = (tag: string): Record<string, string> =>
  Object.fromEntries([...tag.matchAll(/([\w:-]+)="([^"]*)"/g)].map(([, k, v]) => [k, unescapeXml(v)]));

/** Reads pytest's JUnit XML into results by file (tests/e2e/x.py) and test (test_y, TestZ::test_y[...]). */
export function readJunit(xml: string): Results {
  const files = new Map<string, { loaded: boolean; tests: Map<string, Outcome> }>();
  for (const m of xml.matchAll(/<testcase\b([^>]*?)(\/>|>([\s\S]*?)<\/testcase>)/g)) {
    const { classname = '', name = '' } = attributes(m[1]);
    const [module, ...classes] = classname.split('.');
    const file = `tests/e2e/${module}.py`;
    const test = [...classes, name].join('::');
    const body = m[3] ?? '';
    const failure = /<(failure|error)\b([^>]*)>([\s\S]*?)<\/\1>|<(failure|error)\b([^>]*)\/>/.exec(body);
    let outcome: Outcome;
    if (failure) {
      const message = attributes(failure[2] ?? failure[5] ?? '').message || unescapeXml(failure[3] ?? '');
      outcome = { status: 'failed', message: firstLine(message) };
    } else if (/<skipped\b/.test(body)) outcome = { status: 'skipped' };
    else outcome = { status: 'passed' };
    const entry = files.get(file) ?? { loaded: true, tests: new Map<string, Outcome>() };
    entry.tests.set(test, outcome);
    files.set(file, entry);
  }
  return files;
}

/** A browser test that calls a debug action only the fix adds fails without the fix whatever it checks. */
export const usesNewAction = (outcome: Outcome | undefined): boolean =>
  outcome?.status === 'failed' && /Unknown action "/.test(outcome.message ?? '');

/** One row per test in either run, for the files the change touches. */
export function compare(
  kind: Row['kind'],
  withFix: Results,
  withoutFix: Results,
  excluded: ReadonlyMap<string, string>,
  /** The tests the change adds or edits, by file; without it every test counts as changed. */
  changed?: ReadonlyMap<string, ReadonlySet<string>>,
): Row[] {
  const rows: Row[] = [];
  for (const file of new Set([...withFix.keys(), ...withoutFix.keys()])) {
    const a = withFix.get(file);
    const b = withoutFix.get(file);
    if (a && !a.loaded) {
      rows.push({ file, test: '(the whole file)', kind, withFix: { status: 'failed', message: a.error }, withoutFix: undefined });
      continue;
    }
    const names = new Set([...(a?.tests.keys() ?? []), ...(b?.tests.keys() ?? [])]);
    for (const test of names) {
      const withoutOutcome: Outcome | undefined =
        b?.tests.get(test) ?? (b && !b.loaded ? { status: 'failed', message: b.error } : undefined);
      let why = excluded.get(file);
      if (!why && b && !b.loaded) why = `its file could not run without the fix (${b.error ?? 'no error given'})`;
      const withFixOutcome = a?.tests.get(test);
      // An action that is unknown only without the fix is one the fix adds.
      if (!why && withFixOutcome?.status === 'passed' && usesNewAction(withoutOutcome)) {
        why = 'it calls a debug action only the fix adds';
      }
      const touched = changed ? changed.get(file)?.has(test) : true;
      rows.push({ file, test, kind, withFix: withFixOutcome, withoutFix: withoutOutcome, excluded: why, changed: touched });
    }
  }
  return rows;
}

export const proves = (row: Row): boolean =>
  !row.excluded && row.withFix?.status === 'passed' && row.withoutFix?.status === 'failed';

export interface Verdict {
  readonly exitCode: 0 | 1;
  readonly report: string;
}

const short = (sha: string): string => sha.slice(0, 7);
/** "a; b; c and 2 more", for a report line. */
const names = (items: readonly string[], most: number): string =>
  items.length > most ? `${items.slice(0, most).join('; ')} and ${items.length - most} more` : items.join('; ');
const cell = (o: Outcome | undefined): string =>
  !o ? 'did not run' : o.status === 'failed' && o.message ? `failed: ${o.message}` : o.status;
const escapeCell = (s: string): string => s.replaceAll('|', '\\|').replaceAll('\n', ' ');

/** The report, in Markdown, and the exit status. */
export function judge(input: {
  readonly base: string;
  readonly code: readonly Change[];
  readonly tests: readonly Change[];
  readonly rows: readonly Row[];
  /** The change's files that are not committed yet. */
  readonly uncommitted?: readonly string[];
}): Verdict {
  const { base, code, tests, rows } = input;
  const pending = input.uncommitted?.length
    ? `\n\nNot committed yet: ${names(input.uncommitted.map((f) => `\`${f}\``), 5)}. CI checks only what you commit and push.`
    : '';
  const head = '## Does a test fail without the fix?\n\n';
  const compared = `Compared the working tree (with the fix) with commit ${short(base)} plus this change's test files (without the fix).`;
  if (code.length === 0) {
    return {
      exitCode: 0,
      report: `${head}**No fix to prove.** This change edits no code outside tests (src/, api/, scripts/, public/, index.html, vite.config.ts).\n`,
    };
  }
  const advice =
    'Add a test that reproduces the bug through code that existed before the fix: it fails on the commit before the change and passes with the fix. Then check again with `npm run prove-fix`.';
  if (tests.filter((t) => t.status !== 'deleted').length === 0) {
    return {
      exitCode: 1,
      report: `${head}**No.** This change edits code (${code.length} ${code.length === 1 ? 'file' : 'files'}) but adds or edits no test. The fix, compared with commit ${short(base)}: ${names(code.map((c) => `\`${c.file}\``), 5)}.${pending}\n\n${advice}\n`,
    };
  }
  const proof = rows.filter(proves);
  const edited = (r: Row): string => (r.changed === true ? 'yes' : r.changed === false ? 'no' : '');
  const table = [
    '| Test | Added or edited | With the fix | Without the fix |',
    '|---|---|---|---|',
    ...[...rows.filter((r) => r.changed !== false), ...rows.filter((r) => r.changed === false)].map(
      (r) =>
        `| \`${escapeCell(r.file)}\` › ${escapeCell(r.test)}${r.excluded ? ' (not counted)' : ''} | ${edited(r)} | ${escapeCell(cell(r.withFix))} | ${escapeCell(cell(r.withoutFix))} |`,
    ),
  ].join('\n');
  const details = rows.length
    ? `\n<details><summary>All ${rows.length} ${rows.length === 1 ? 'test' : 'tests'} this compared</summary>\n\n${table}\n\n</details>\n`
    : '';
  if (proof.length > 0) {
    const list = proof
      .map((r) => `- \`${r.file}\` › ${r.test}\n  - without the fix: ${r.withoutFix?.message || 'failed'}`)
      .join('\n');
    return {
      exitCode: 0,
      report: `${head}**Yes.** ${proof.length} ${proof.length === 1 ? 'test passes' : 'tests pass'} with the fix and ${proof.length === 1 ? 'fails' : 'fail'} without it:\n\n${list}\n\n${compared}${pending}\n${details}`,
    };
  }
  const reasons: string[] = [];
  const both = rows.filter((r) => !r.excluded && r.withFix?.status === 'passed' && r.withoutFix?.status === 'passed');
  const mine = both.filter((r) => r.changed === true);
  const unknown = both.filter((r) => r.changed === undefined);
  const others = both.filter((r) => r.changed === false);
  if (mine.length) {
    const what = mine.length === 1 ? 'test this change adds or edits passes' : 'tests this change adds or edits pass';
    reasons.push(`- ${mine.length} ${what} without the fix too, so ${mine.length === 1 ? 'it does' : 'they do'} not check the bug: ${names(mine.map((r) => `\`${r.file}\` › ${r.test}`), 3)}.`);
  }
  if (unknown.length) reasons.push(`- ${unknown.length} ${unknown.length === 1 ? 'test passes' : 'tests pass'} without the fix too, so ${unknown.length === 1 ? 'it does' : 'they do'} not check the bug.`);
  if (others.length) reasons.push(`- ${others.length} more ${others.length === 1 ? 'test' : 'tests'} in those files, which the change does not edit, ${others.length === 1 ? 'passes' : 'pass'} without the fix too.`);
  const broken = rows.filter((r) => r.withFix?.status === 'failed');
  if (broken.length) reasons.push(`- ${broken.length} ${broken.length === 1 ? 'test fails' : 'tests fail'} with the fix as well: ${broken.slice(0, 3).map((r) => `\`${r.file}\` › ${r.test}`).join('; ')}.`);
  const why = new Map<string, string>();
  for (const r of rows) if (r.excluded && !why.has(r.file)) why.set(r.file, r.excluded);
  for (const [file, reason] of why) reasons.push(`- \`${file}\` cannot count: ${reason}. A test that fails whatever it checks shows nothing about the bug.`);
  if (rows.length === 0) reasons.push('- None of the changed test files has a test that ran: the change edits only test helpers or data, or browser tests that are skipped offline.');
  return {
    exitCode: 1,
    report: `${head}**No.** None of the tests compared passes with the fix and fails without it.\n\n${reasons.join('\n')}\n\n${advice}\n\n${compared}${pending}\n${details}`,
  };
}

// --- Pull requests --------------------------------------------------------------------------

/** Issue numbers a pull request description closes in `repo` (owner/name), by GitHub's keywords. */
export function closingIssues(body: string, repo: string): number[] {
  const out = new Set<number>();
  const pattern =
    /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?):?\s+(?:([\w.-]+\/[\w.-]+)#(\d+)|#(\d+)|https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/issues\/(\d+))/gi;
  for (const m of body.matchAll(pattern)) {
    const where = m[1] ?? m[4];
    if (where && where.toLowerCase() !== repo.toLowerCase()) continue;
    out.add(Number(m[2] ?? m[3] ?? m[5]));
  }
  return [...out];
}

/** Why a pull request is a fix, or null when it is not one. */
export function whyAFix(
  pr: { readonly title: string; readonly body: string | null },
  repo: string,
  labelsOf: (issue: number) => readonly string[],
): string | null {
  if (/^fix(\([^)]*\))?!?:/i.test(pr.title.trim())) return `its title, "${pr.title.trim()}", says it is a fix`;
  for (const issue of closingIssues(pr.body ?? '', repo)) {
    if (labelsOf(issue).includes('bug')) return `it closes #${issue}, an issue labelled bug`;
  }
  return null;
}

// --- Running --------------------------------------------------------------------------------

interface Ran {
  readonly status: number;
  readonly stdout: string;
  readonly stderr: string;
}

/** Lists a pytest file's new and edited tests; it ships with this script, so older commits can be checked too. */
const CHANGED_TESTS = decodeURIComponent(new URL('../tests/e2e/changed_tests.py', import.meta.url).pathname);

function run(cmd: string, args: readonly string[], options: SpawnSyncOptions = {}): Ran {
  const r = spawnSync(cmd, args, { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, ...options });
  if (r.error) throw new CannotRun(`${cmd} could not start: ${r.error.message}`);
  // Ctrl-C reaches the child too: stop here, so the copy without the fix is still removed.
  if (r.signal === 'SIGINT' || r.signal === 'SIGTERM' || r.status === 130) throw new CannotRun('stopped');
  return { status: r.status ?? 1, stdout: String(r.stdout ?? ''), stderr: String(r.stderr ?? '') };
}

function git(root: string, args: readonly string[]): string {
  const r = run('git', args, { cwd: root });
  if (r.status !== 0) throw new CannotRun(`git ${args.join(' ')} failed: ${firstLine(r.stderr)}`);
  return r.stdout;
}

const say = (line: string): void => {
  process.stderr.write(`prove-fix: ${line}\n`);
};

function resolveBase(root: string, base: string | undefined): string {
  if (base) {
    const r = run('git', ['rev-parse', '--verify', '--quiet', `${base}^{commit}`], { cwd: root });
    if (r.status !== 0) throw new CannotRun(`--base ${base} is not a commit in this repository`);
    return r.stdout.trim();
  }
  for (const upstream of ['origin/main', 'main']) {
    const r = run('git', ['merge-base', 'HEAD', upstream], { cwd: root });
    if (r.status === 0) return r.stdout.trim();
  }
  throw new CannotRun('neither origin/main nor main exists here: name the commit before the fix with --base');
}

/** What the working tree changes since base, untracked files included, the shared folders aside. */
function changesSince(root: string, base: string): Change[] {
  const out: Change[] = [];
  const fields = git(root, ['diff', '--name-status', '--no-renames', '-z', base]).split('\0').filter(Boolean);
  for (let i = 0; i + 1 < fields.length; i += 2) {
    const code = fields[i][0];
    out.push({ file: fields[i + 1], status: code === 'A' ? 'added' : code === 'D' ? 'deleted' : 'edited' });
  }
  for (const file of git(root, ['ls-files', '--others', '--exclude-standard', '-z']).split('\0').filter(Boolean)) {
    out.push({ file, status: 'added' });
  }
  // .gitignore names node_modules/ as a folder, so a link to one (as in a worktree) shows as untracked.
  return out.filter((c) => !SHARED.some((shared) => c.file === shared || c.file.startsWith(`${shared}/`)));
}

/** The change's files that differ between HEAD and the working tree, or that git does not track yet. */
function uncommittedFiles(root: string, changes: readonly Change[]): string[] {
  const inChange = new Set(changes.map((c) => c.file));
  const edited = git(root, ['diff', '--name-only', '--no-renames', '-z', 'HEAD']).split('\0');
  const untracked = git(root, ['ls-files', '--others', '--exclude-standard', '-z']).split('\0');
  return [...new Set([...edited, ...untracked])].filter((f) => inChange.has(f)).sort();
}

/** Folders the copy shares with the working tree instead of installing its own. */
const SHARED = ['node_modules', 'tests/e2e/.venv'];

/** A copy of base with the change's test files put in, as the working tree has them. */
function makeWithoutFix(root: string, base: string, tests: readonly Change[], dir: string): void {
  git(root, ['worktree', 'add', '--detach', '--quiet', dir, base]);
  // Deletions first, so that nothing is removed through a link this copy has just made.
  const ordered = [...tests.filter((t) => t.status === 'deleted'), ...tests.filter((t) => t.status !== 'deleted')];
  for (const t of ordered) {
    const from = path.join(root, t.file);
    const to = path.join(dir, t.file);
    rmSync(to, { recursive: true, force: true });
    if (t.status === 'deleted') continue;
    mkdirSync(path.dirname(to), { recursive: true });
    // git keeps a link as a link, whether it leads to a file or a folder: so does the copy.
    if (lstatSync(from).isSymbolicLink()) symlinkSync(readlinkSync(from), to);
    else copyFileSync(from, to);
  }
  for (const shared of SHARED) {
    const from = path.join(root, shared);
    const to = path.join(dir, shared);
    if (existsSync(from) && !existsSync(to)) {
      mkdirSync(path.dirname(to), { recursive: true });
      symlinkSync(from, to, 'dir');
    }
  }
}

function removeWithoutFix(root: string, dir: string): void {
  for (const shared of SHARED) {
    const link = path.join(dir, shared);
    try {
      if (lstatSync(link).isSymbolicLink()) unlinkSync(link);
    } catch {
      // not there
    }
  }
  run('git', ['worktree', 'remove', '--force', dir], { cwd: root });
  run('git', ['worktree', 'prune'], { cwd: root });
}

function runUnitTests(dir: string, files: readonly string[], out: string): Results {
  const vitest = path.join(dir, 'node_modules', '.bin', 'vitest');
  const r = run(vitest, ['run', '--reporter=json', `--outputFile=${out}`, '--includeTaskLocation', ...files], {
    cwd: dir,
    env: { ...process.env, FORCE_COLOR: '0', NO_COLOR: '1' },
  });
  if (!existsSync(out)) throw new CannotRun(`vitest did not run in ${dir}: ${firstLine(r.stderr || r.stdout)}`);
  return readVitestReport(JSON.parse(readFileSync(out, 'utf8')), dir);
}

/** For each line where a call starts (an it() or test()), the last line of the longest call starting there. */
function callSpans(root: string, file: string): Map<number, number> {
  const spans = new Map<number, number>();
  let ts: typeof import('typescript');
  try {
    ts = createRequire(path.join(root, 'package.json'))('typescript') as typeof import('typescript');
  } catch {
    return spans; // without TypeScript, a test counts as edited only when its first line is
  }
  const source = ts.createSourceFile(file, readFileSync(path.join(root, file), 'utf8'), ts.ScriptTarget.Latest, true);
  const lineOf = (pos: number): number => source.getLineAndCharacterOfPosition(pos).line + 1;
  const visit = (node: import('typescript').Node): void => {
    if (ts.isCallExpression(node)) {
      const first = lineOf(node.getStart(source));
      spans.set(first, Math.max(spans.get(first) ?? first, lineOf(node.getEnd())));
    }
    node.forEachChild(visit);
  };
  visit(source);
  return spans;
}

/** The tests in each unit test file that the change adds or edits, where that is known. */
function changedUnitTests(root: string, base: string, tests: readonly Change[], withFix: Results): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  for (const [file, results] of withFix) {
    const change = tests.find((t) => t.file === file);
    if (!change || !results.loaded) continue;
    if (change.status === 'added') {
      out.set(file, new Set(results.tests.keys()));
      continue;
    }
    const touched = touchedLines(git(root, ['diff', '-U0', '--no-color', base, '--', file]));
    const found = touchedTests(results.tests, callSpans(root, file), touched);
    if (found) out.set(file, found);
  }
  return out;
}

/** The first type error in each changed TypeScript test file, compiled against dir's code. */
function typeErrorsIn(dir: string, files: readonly string[]): Map<string, string> {
  const config = path.join(dir, 'tsconfig.prove-fix.json');
  writeFileSync(config, JSON.stringify({ extends: './tsconfig.json', include: [...files, 'src/**/*.d.ts'] }));
  const tsc = path.join(dir, 'node_modules', '.bin', 'tsc');
  const r = run(tsc, ['--noEmit', '--pretty', 'false', '-p', config], { cwd: dir });
  rmSync(config, { force: true });
  const errors = readTypeErrors(r.stdout);
  if (r.status !== 0 && errors.size === 0) say(`could not type-check without the fix: ${firstLine(r.stdout || r.stderr)}`);
  return errors;
}

/** The tests a change adds or edits in its browser test files, as pytest ids from tests/e2e. */
function changedBrowserTests(root: string, base: string, changed: readonly Change[], scratch: string): string[] {
  const ids: string[] = [];
  for (const c of changed) {
    if (!isBrowserTest(c.file) || c.status === 'deleted') continue;
    const args = [CHANGED_TESTS, path.join(root, c.file)];
    if (c.status === 'edited') {
      const old = path.join(scratch, `before-${path.basename(c.file)}`);
      writeFileSync(old, git(root, ['show', `${base}:${c.file}`]));
      args.push(old);
    }
    const r = run('python3', ['-I', ...args]);
    if (r.status !== 0) throw new CannotRun(`could not read the tests in ${c.file}: ${firstLine(r.stderr)}`);
    for (const name of r.stdout.split('\n').filter(Boolean)) ids.push(`${path.basename(c.file)}::${name}`);
  }
  return ids;
}

/**
 * Puts the change's test files outside tests/ (the ones the type check and the build see) back as
 * base had them, so the copy builds as base did: a unit test written for the fix may not compile
 * against the code before it, and the browser tests do not need it.
 */
function putBackCompiledTests(dir: string, tests: readonly Change[]): void {
  const compiled = tests.filter((t) => !t.file.startsWith('tests/'));
  for (const t of compiled) if (t.status === 'added') rmSync(path.join(dir, t.file), { force: true });
  const inBase = compiled.filter((t) => t.status !== 'added').map((t) => t.file);
  if (inBase.length) git(dir, ['checkout', 'HEAD', '--', ...inBase]);
}

function runBrowserTests(dir: string, ids: readonly string[], log: string): Results {
  const junit = path.join(dir, 'tests/e2e/artifacts/junit.xml');
  rmSync(junit, { force: true });
  const env: NodeJS.ProcessEnv = { ...process.env, E2E_OFFLINE: '1' };
  delete env.E2E_BASE_URL;
  delete env.E2E_SKIP_BUILD;
  const r = run(path.join(dir, 'tests/e2e/run.sh'), ids, { cwd: dir, env });
  writeFileSync(log, `${r.stdout}\n${r.stderr}`);
  if (r.status === 2 || !existsSync(junit)) {
    const tail = `${r.stdout}\n${r.stderr}`.split('\n').filter(Boolean).slice(-6).join('\n');
    throw new CannotRun(`the browser tests could not run in ${dir} (log: ${log}):\n${tail}`);
  }
  return readJunit(readFileSync(junit, 'utf8'));
}

function prove(root: string, base: string, changes: readonly Change[], keep: boolean): Verdict {
  const uncommitted = uncommittedFiles(root, changes);
  const code = changes.filter((c) => kindOf(c.file) === 'code');
  const tests = changes.filter((c) => kindOf(c.file) === 'test');
  const unitTests = tests.filter((t) => t.status !== 'deleted' && isUnitTest(t.file)).map((t) => t.file);
  const browserFiles = tests.filter((t) => t.status !== 'deleted' && isBrowserTest(t.file));
  if (code.length === 0 || (unitTests.length === 0 && browserFiles.length === 0)) {
    return judge({ base, code, tests, rows: [], uncommitted });
  }
  const scratch = mkdtempSync(path.join(tmpdir(), 'prove-fix-'));
  const dir = path.join(scratch, 'without-fix');
  say(`without the fix: ${short(base)} plus ${tests.length} test ${tests.length === 1 ? 'file' : 'files'}, in ${dir}`);
  try {
    // Inside the try: if making the copy fails or is stopped, finally still removes what it made.
    makeWithoutFix(root, base, tests, dir);
    const rows: Row[] = [];
    if (unitTests.length) {
      const tsFiles = tests.filter((t) => t.status !== 'deleted' && isTypeScript(t.file)).map((t) => t.file);
      say(`type-checking ${tsFiles.length} changed test ${tsFiles.length === 1 ? 'file' : 'files'} against the code before the fix`);
      const errors = typeErrorsIn(dir, tsFiles);
      const sources = new Map(tsFiles.map((f) => [f, readFileSync(path.join(root, f), 'utf8')]));
      const excluded = uncompiled(unitTests, errors, sources);
      say(`running ${unitTests.length} unit test ${unitTests.length === 1 ? 'file' : 'files'} with the fix`);
      const withFix = runUnitTests(root, unitTests, path.join(scratch, 'with-fix.json'));
      say('running them without the fix');
      const withoutFix = runUnitTests(dir, unitTests, path.join(scratch, 'without-fix.json'));
      rows.push(...compare('unit', withFix, withoutFix, excluded, changedUnitTests(root, base, tests, withFix)));
    }
    const ids = changedBrowserTests(root, base, browserFiles, scratch);
    if (ids.length) {
      say(`running ${ids.length} browser ${ids.length === 1 ? 'test' : 'tests'} with the fix: ${ids.join(' ')}`);
      const withFix = runBrowserTests(root, ids, path.join(scratch, 'browser-with-fix.log'));
      putBackCompiledTests(dir, tests);
      say('running them without the fix (with the change\'s other test files as they were, so it builds as it did)');
      const withoutFix = runBrowserTests(dir, ids, path.join(scratch, 'browser-without-fix.log'));
      rows.push(...compare('browser', withFix, withoutFix, new Map()));
    }
    return judge({ base, code, tests, rows, uncommitted });
  } finally {
    if (keep) say(`kept the copy without the fix: ${dir}`);
    else {
      removeWithoutFix(root, dir);
      rmSync(scratch, { recursive: true, force: true });
      run('git', ['worktree', 'prune'], { cwd: root });
    }
  }
}

function labelsOf(repo: string): (issue: number) => string[] {
  return (issue) => {
    const r = run('gh', ['api', `repos/${repo}/issues/${issue}`, '--jq', '.labels[].name']);
    if (r.status !== 0) {
      say(`could not read the labels of #${issue}: ${firstLine(r.stderr)}`);
      return [];
    }
    return r.stdout.split('\n').filter(Boolean);
  };
}

function decide(eventFile: string, changes: readonly Change[], summary: string | undefined): void {
  const event = JSON.parse(readFileSync(eventFile, 'utf8')) as {
    pull_request?: { title: string; body: string | null };
    repository?: { full_name: string };
  };
  if (!event.pull_request) throw new CannotRun(`${eventFile} is not a pull request event`);
  const repo = process.env.GITHUB_REPOSITORY ?? event.repository?.full_name ?? '';
  const why = whyAFix(event.pull_request, repo, labelsOf(repo));
  const browser = changes.some((c) => c.status !== 'deleted' && isBrowserTest(c.file));
  const line = why
    ? `This pull request is a fix: ${why}. So a test it adds or edits must fail without the fix.`
    : 'This pull request is not a fix, so there is nothing to prove: its title does not start with fix: or fix(scope):, and its description closes no issue labelled bug.';
  console.log(line);
  if (summary) appendFileSync(summary, `${line}\n\n`);
  const output = process.env.GITHUB_OUTPUT;
  if (output) appendFileSync(output, `fix=${why ? 'true' : 'false'}\nbrowser=${browser && why ? 'true' : 'false'}\n`);
}

function main(argv: readonly string[]): number {
  const { values } = parseArgs({
    args: [...argv],
    options: {
      base: { type: 'string' },
      summary: { type: 'string' },
      keep: { type: 'boolean', default: false },
      decide: { type: 'string' },
      help: { type: 'boolean', short: 'h', default: false },
    },
    strict: true,
  });
  if (values.help) {
    console.log(HELP);
    return 0;
  }
  const root = git(process.cwd(), ['rev-parse', '--show-toplevel']).trim();
  const base = resolveBase(root, values.base);
  const changes = changesSince(root, base);
  if (values.decide) {
    decide(values.decide, changes, values.summary);
    return 0;
  }
  const verdict = prove(root, base, changes, values.keep);
  console.log(verdict.report);
  if (values.summary) appendFileSync(values.summary, `${verdict.report}\n`);
  return verdict.exitCode;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  // Without a handler Ctrl-C would end this process before it removes its copy; run() stops instead.
  process.on('SIGINT', () => {});
  process.on('SIGTERM', () => {});
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (error) {
    const known = error instanceof CannotRun || (error as { code?: string }).code?.startsWith('ERR_PARSE_ARGS');
    console.error(`prove-fix: ${known ? (error as Error).message : (error as Error).stack}`);
    if ((error as { code?: string }).code?.startsWith('ERR_PARSE_ARGS')) console.error('Run npm run prove-fix -- --help.');
    process.exitCode = 2;
  }
}
