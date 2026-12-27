import { describe, expect, it } from 'vitest';
import {
  closingIssues,
  compare,
  firstLine,
  judge,
  kindOf,
  proves,
  readJunit,
  readTypeErrors,
  readVitestReport,
  touchedLines,
  touchedTests,
  uncompiled,
  whyAFix,
  type Change,
  type Results,
  type Row,
} from '../proveFix.ts';

const results = (file: string, tests: Record<string, 'passed' | 'failed' | 'skipped'>, message = 'boom'): Results =>
  new Map([
    [
      file,
      {
        loaded: true,
        tests: new Map(
          Object.entries(tests).map(([name, status]) => [name, status === 'failed' ? { status, message } : { status }]),
        ),
      },
    ],
  ]);

describe('kindOf', () => {
  it.each([
    ['tests/e2e/test_share_link.py', 'test'],
    ['tests/fixtures/providers/api.open-meteo.com/forecast.json', 'test'],
    ['src/engine/__tests__/selectionExplorer.ts', 'test'],
    ['src/ui/Card.test.tsx', 'test'],
    ['scripts/__tests__/proveFix.test.ts', 'test'],
    ['src/engine/selection.ts', 'code'],
    ['api/weather.ts', 'code'],
    ['scripts/proveFix.ts', 'code'],
    ['public/textures/earth.jpg', 'code'],
    ['index.html', 'code'],
    ['vite.config.ts', 'code'],
    ['package.json', 'other'],
    ['.github/workflows/checks.yml', 'other'],
    ['README.md', 'other'],
  ])('%s is %s', (file, kind) => {
    expect(kindOf(file)).toBe(kind);
  });
});

describe('firstLine', () => {
  it('keeps the first line with text, without colours', () => {
    expect(firstLine('\n  \u001b[31mAssertionError\u001b[39m: expected 2 to be 3  \n    at x.ts:1')).toBe(
      'AssertionError: expected 2 to be 3',
    );
  });
  it('shortens a long line and allows nothing', () => {
    expect(firstLine('x'.repeat(300))).toHaveLength(240);
    expect(firstLine(undefined)).toBe('');
  });
});

describe('readVitestReport', () => {
  const report = {
    testResults: [
      {
        name: '/repo/src/__tests__/a.test.ts',
        status: 'failed',
        message: '',
        assertionResults: [
          { fullName: 'sum adds', ancestorTitles: ['sum'], title: 'adds', status: 'passed', failureMessages: [], location: { line: 3, column: 3 } },
          { fullName: 'sum adds', ancestorTitles: ['sum'], title: 'adds', status: 'failed', failureMessages: ['AssertionError: expected 2 to be 3\n    at a.test.ts:4'] },
          { fullName: 'sum later', status: 'skipped', failureMessages: [] },
        ],
      },
      { name: '/repo/src/__tests__/b.test.ts', status: 'failed', message: "Failed to load url ../new (resolved id: ../new)", assertionResults: [] },
    ],
  };
  const read = readVitestReport(report, '/repo');

  it('reads each test as describe › test with its line, telling apart two with one name', () => {
    expect([...(read.get('src/__tests__/a.test.ts')?.tests ?? [])]).toEqual([
      ['sum › adds', { status: 'passed', line: 3 }],
      ['sum › adds (2)', { status: 'failed', message: 'AssertionError: expected 2 to be 3' }],
      ['sum later', { status: 'skipped' }],
    ]);
  });
  it('says when a file could not load', () => {
    expect(read.get('src/__tests__/b.test.ts')).toMatchObject({ loaded: false, error: 'Failed to load url ../new (resolved id: ../new)' });
  });
});

describe('touchedLines and touchedTests', () => {
  const diff = [
    'diff --git a/a.test.ts b/a.test.ts',
    '@@ -4 +4 @@ describe(...)',
    '-  expect(total([])).toBe(0);',
    '+  expect(total([])).toBe(1);',
    '@@ -9,0 +10,3 @@ it(...)',
    '+it(\'new\', () => {',
    '+  expect(1).toBe(1);',
    '+});',
    '@@ -20,2 +22,0 @@',
    '-  // gone',
    '-  // gone too',
  ].join('\n');

  it('reads the lines a diff adds or changes, and a removal as the gap after its line', () => {
    expect(touchedLines(diff)).toEqual([4, 10, 11, 12, 22.5]);
  });
  it('names the tests whose own lines the change touches', () => {
    const tests = new Map([
      ['changed', { status: 'passed' as const, line: 3 }],
      ['new', { status: 'passed' as const, line: 10 }],
      ['alone', { status: 'passed' as const, line: 14 }],
      ['lost a line', { status: 'passed' as const, line: 21 }],
      ['no line', { status: 'passed' as const }],
    ]);
    const spans = new Map([[3, 5], [10, 12], [14, 16], [21, 24]]);
    expect(touchedTests(tests, spans, touchedLines(diff))).toEqual(new Set(['changed', 'new', 'lost a line']));
  });
  it('knows nothing when no test has a line', () => {
    expect(touchedTests(new Map([['t', { status: 'passed' as const }]]), new Map(), [1])).toBeUndefined();
  });
});

describe('readTypeErrors and uncompiled', () => {
  const tsc = [
    "src/__tests__/helper.ts(1,10): error TS2305: Module '\"../sum.ts\"' has no exported member 'sum'.",
    "src/__tests__/helper.ts(3,1): error TS2304: Cannot find name 'later'.",
    '  Some explanation that continues the error above.',
    "src/__tests__/own.test.ts(5,3): error TS2339: Property 'next' does not exist on type 'Engine'.",
  ].join('\n');
  const errors = readTypeErrors(tsc);

  it('keeps the first error of each file', () => {
    expect([...errors]).toEqual([
      ['src/__tests__/helper.ts', "line 1: Module '\"../sum.ts\"' has no exported member 'sum'."],
      ['src/__tests__/own.test.ts', "line 5: Property 'next' does not exist on type 'Engine'."],
    ]);
  });

  it('rules out a test whose own code or a changed file it imports does not compile', () => {
    const sources = new Map([
      ['src/__tests__/helper.ts', "import { sum } from '../sum.ts';"],
      ['src/__tests__/uses.test.ts', "import { it } from 'vitest';\nimport { twice } from './helper';"],
      ['src/__tests__/deep.test.ts', "import { twice } from './uses.test.ts';"],
      ['src/__tests__/own.test.ts', "import { Engine } from '../engine.ts';"],
      ['src/__tests__/clean.test.ts', "import { total } from '../sum.ts';"],
    ]);
    const tests = ['src/__tests__/uses.test.ts', 'src/__tests__/deep.test.ts', 'src/__tests__/own.test.ts', 'src/__tests__/clean.test.ts'];
    const out = uncompiled(tests, errors, sources);
    expect(out.get('src/__tests__/uses.test.ts')).toMatch(/line 1: .* in src\/__tests__\/helper.ts, which it imports\)$/);
    expect(out.get('src/__tests__/deep.test.ts')).toMatch(/in src\/__tests__\/helper.ts, which it imports/);
    expect(out.get('src/__tests__/own.test.ts')).toBe(
      "does not compile against the code before the fix (line 5: Property 'next' does not exist on type 'Engine'.)",
    );
    expect(out.has('src/__tests__/clean.test.ts')).toBe(false);
  });

  it('rules out a test that imports a changed folder whose index.tsx does not compile', () => {
    const broken = new Map([['src/__tests__/harness/index.tsx', "line 3: Cannot find name 'Globe'."]]);
    const sources = new Map([
      ['src/__tests__/harness/index.tsx', 'export const Harness = () => <Globe />;'],
      ['src/__tests__/view.test.tsx', "import { Harness } from './harness';"],
    ]);
    const out = uncompiled(['src/__tests__/view.test.tsx'], broken, sources);
    expect(out.get('src/__tests__/view.test.tsx')).toMatch(/in src\/__tests__\/harness\/index.tsx, which it imports\)$/);
  });

  it('rules out a test that imports a changed .tsx file by its .js name', () => {
    const broken = new Map([['src/__tests__/Widget.tsx', "line 2: Cannot find name 'Globe'."]]);
    const sources = new Map([
      ['src/__tests__/Widget.tsx', 'export const Widget = () => <Globe />;'],
      ['src/__tests__/widget.test.tsx', "import { Widget } from './Widget.js';"],
    ]);
    const out = uncompiled(['src/__tests__/widget.test.tsx'], broken, sources);
    expect(out.get('src/__tests__/widget.test.tsx')).toMatch(/in src\/__tests__\/Widget.tsx, which it imports\)$/);
  });
});

describe('readJunit', () => {
  const xml = `<?xml version="1.0" encoding="utf-8"?><testsuites><testsuite name="pytest">
    <testcase classname="test_share_link" name="test_reopens" time="1.0" />
    <testcase classname="test_share_link" name="test_follow[phone]" time="1.0"><failure message="AssertionError: card &quot;ISS&quot; &lt;open&gt;">long text</failure></testcase>
    <testcase classname="test_tier1_features.TestSatelliteFollow" name="test_hides" time="1.0"><error message="Error: Unknown action &quot;teleport&quot;. Actions: a, b" /></testcase>
    <testcase classname="test_tier1_features.TestSatelliteFollow" name="test_live" time="0"><skipped message="offline" /></testcase>
  </testsuite></testsuites>`;
  const read = readJunit(xml);

  it('reads passes, failures with their message, errors and skips, by file and test', () => {
    expect([...(read.get('tests/e2e/test_share_link.py')?.tests ?? [])]).toEqual([
      ['test_reopens', { status: 'passed' }],
      ['test_follow[phone]', { status: 'failed', message: 'AssertionError: card "ISS" <open>' }],
    ]);
    expect([...(read.get('tests/e2e/test_tier1_features.py')?.tests ?? [])]).toEqual([
      ['TestSatelliteFollow::test_hides', { status: 'failed', message: 'Error: Unknown action "teleport". Actions: a, b' }],
      ['TestSatelliteFollow::test_live', { status: 'skipped' }],
    ]);
  });
});

describe('compare and proves', () => {
  it('counts a test that passes with the fix and fails without it', () => {
    const rows = compare('unit', results('a.test.ts', { t: 'passed', u: 'passed' }), results('a.test.ts', { t: 'failed', u: 'passed' }), new Map());
    expect(rows.filter(proves).map((r) => r.test)).toEqual(['t']);
  });

  it('does not count a file that does not compile without the fix', () => {
    const rows = compare('unit', results('a.test.ts', { t: 'passed' }), results('a.test.ts', { t: 'failed' }), new Map([['a.test.ts', 'does not compile']]));
    expect(rows.filter(proves)).toEqual([]);
    expect(rows[0].excluded).toBe('does not compile');
  });

  it('does not count a file that could not load without the fix', () => {
    const without: Results = new Map([['a.test.ts', { loaded: false, error: 'Failed to load ../new', tests: new Map() }]]);
    const [row] = compare('unit', results('a.test.ts', { t: 'passed' }), without, new Map());
    expect(proves(row)).toBe(false);
    expect(row.excluded).toBe('its file could not run without the fix (Failed to load ../new)');
  });

  it('does not count a browser test that calls a debug action only the fix adds', () => {
    const [row] = compare('browser', results('tests/e2e/test_x.py', { t: 'passed' }), results('tests/e2e/test_x.py', { t: 'failed' }, 'Error: Unknown action "newThing". Actions: a'), new Map());
    expect(row.excluded).toBe('it calls a debug action only the fix adds');
  });

  it('does not blame the fix for an action that is unknown with it too', () => {
    const unknown = results('tests/e2e/test_x.py', { t: 'failed' }, 'Error: Unknown action "typo". Actions: a');
    const [row] = compare('browser', unknown, unknown, new Map());
    expect(row.excluded).toBeUndefined();
    expect(proves(row)).toBe(false);
  });

  it('marks the tests the change adds or edits, when that is known', () => {
    const withFix = results('a.test.ts', { mine: 'passed', other: 'passed' });
    const rows = compare('unit', withFix, withFix, new Map(), new Map([['a.test.ts', new Set(['mine'])]]));
    expect(rows.map((r) => [r.test, r.changed])).toEqual([['mine', true], ['other', false]]);
    expect(compare('unit', withFix, withFix, new Map(), new Map()).map((r) => r.changed)).toEqual([undefined, undefined]);
    expect(compare('browser', withFix, withFix, new Map()).map((r) => r.changed)).toEqual([true, true]);
  });

  it('shows a file that cannot load even with the fix', () => {
    const withFix: Results = new Map([['a.test.ts', { loaded: false, error: 'SyntaxError', tests: new Map() }]]);
    expect(compare('unit', withFix, new Map(), new Map())).toEqual([
      { file: 'a.test.ts', test: '(the whole file)', kind: 'unit', withFix: { status: 'failed', message: 'SyntaxError' }, withoutFix: undefined },
    ]);
  });
});

describe('judge', () => {
  const base = '0123456789abcdef';
  const code: Change[] = [{ file: 'src/sum.ts', status: 'edited' }];
  const tests: Change[] = [{ file: 'src/__tests__/sum.test.ts', status: 'edited' }];
  const row = (withFix: 'passed' | 'failed', withoutFix: 'passed' | 'failed', excluded?: string): Row => ({
    file: 'src/__tests__/sum.test.ts',
    test: 'counts the first number',
    kind: 'unit',
    withFix: { status: withFix, message: withFix === 'failed' ? 'boom' : undefined },
    withoutFix: { status: withoutFix, message: withoutFix === 'failed' ? 'expected 2 to be 3' : undefined },
    excluded,
  });

  it('has nothing to prove without code', () => {
    expect(judge({ base, code: [], tests, rows: [] })).toMatchObject({ exitCode: 0, report: expect.stringContaining('**No fix to prove.**') });
  });
  it('asks for a test when there is none, naming the fix and the commit it compares with', () => {
    const v = judge({ base, code, tests: [], rows: [] });
    expect(v.exitCode).toBe(1);
    expect(v.report).toContain('but adds or edits no test. The fix, compared with commit 0123456: `src/sum.ts`.');
  });
  it('asks for a test when the change only deletes tests', () => {
    const v = judge({ base, code, tests: [{ file: 'src/__tests__/old.test.ts', status: 'deleted' }], rows: [] });
    expect(v.exitCode).toBe(1);
    expect(v.report).toContain('but adds or edits no test.');
    expect(v.report).not.toContain('test helpers or data');
  });
  it('names the changed tests that pass either way, apart from the rest of their files', () => {
    const named = (test: string, changed?: boolean): Row => ({ ...row('passed', 'passed'), test, changed });
    const v = judge({ base, code, tests, rows: [named('mine', true), named('a', false), named('b', false)] });
    expect(v.report).toContain('- 1 test this change adds or edits passes without the fix too, so it does not check the bug: `src/__tests__/sum.test.ts` › mine.');
    expect(v.report).toContain('- 2 more tests in those files, which the change does not edit, pass without the fix too.');
    // The table puts the tests the change adds or edits first, and says which they are.
    expect(v.report).toContain('| `src/__tests__/sum.test.ts` › mine | yes | passed | passed |\n| `src/__tests__/sum.test.ts` › a | no |');
    const many = judge({ base, code, tests, rows: ['p', 'q', 'r', 's', 't'].map((n) => named(n, true)) });
    expect(many.report).toContain('› r and 2 more.');
  });
  it('lists the files that are not committed yet', () => {
    const v = judge({ base, code, tests, rows: [row('passed', 'failed')], uncommitted: ['src/__tests__/sum.test.ts'] });
    expect(v.report).toContain('Not committed yet: `src/__tests__/sum.test.ts`. CI checks only what you commit and push.');
    expect(judge({ base, code, tests, rows: [row('passed', 'failed')] }).report).not.toContain('Not committed');
  });
  it('names the test that proves the fix, and why it fails without it', () => {
    const v = judge({ base, code, tests, rows: [row('passed', 'failed'), row('passed', 'passed')] });
    expect(v.exitCode).toBe(0);
    expect(v.report).toContain('**Yes.** 1 test passes with the fix and fails without it:');
    expect(v.report).toContain('- `src/__tests__/sum.test.ts` › counts the first number\n  - without the fix: expected 2 to be 3');
    expect(v.report).toContain('commit 0123456 plus');
  });
  it('says why no test proves the fix', () => {
    const v = judge({ base, code, tests, rows: [row('passed', 'passed'), row('failed', 'failed'), row('passed', 'failed', 'it calls a debug action only the fix adds')] });
    expect(v.exitCode).toBe(1);
    expect(v.report).toContain('- 1 test passes without the fix too, so it does not check the bug.');
    expect(v.report).toContain('- 1 test fails with the fix as well');
    expect(v.report).toContain('cannot count: it calls a debug action only the fix adds.');
  });
  it('says when no changed test ran', () => {
    expect(judge({ base, code, tests, rows: [] }).report).toContain('None of the changed test files has a test that ran');
  });
});

describe('pull requests', () => {
  it('reads the issues a description closes in this repository', () => {
    const body = 'Fixes #12, closes: #13 and Resolved o/r#14. Also fixes other/repo#15, resolves https://github.com/o/r/issues/16. See #17. fixes#18';
    expect(closingIssues(body, 'o/r')).toEqual([12, 13, 14, 16]);
  });

  it('is a fix by its title, or by closing an issue labelled bug', () => {
    const labels = (n: number) => (n === 12 ? ['bug'] : ['enhancement']);
    expect(whyAFix({ title: 'fix: count the first number', body: null }, 'o/r', labels)).toBe('its title, "fix: count the first number", says it is a fix');
    expect(whyAFix({ title: 'Fix(sum)!: x', body: '' }, 'o/r', labels)).not.toBeNull();
    expect(whyAFix({ title: 'Count the first number', body: 'Fixes #12' }, 'o/r', labels)).toBe('it closes #12, an issue labelled bug');
    expect(whyAFix({ title: 'feat: totals', body: 'Closes #13' }, 'o/r', labels)).toBeNull();
    expect(whyAFix({ title: 'prefix: x', body: null }, 'o/r', labels)).toBeNull();
  });
});
