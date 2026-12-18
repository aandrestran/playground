import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * Docs and comments are what the next contributor reads first. A pointer to a file
 * that does not exist, or a command that is not defined, sends them the wrong way.
 */
const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const SELF = 'src/__tests__/docs.test.ts';
const TEXT_FILE = /\.(md|ts|tsx|py|sh|css|ya?ml|json|html|txt|glsl)$/;

/** Relative Markdown paths such as `CREDITS.md` or `./tests/e2e/README.md`. URLs are skipped. */
export function markdownRefs(text: string): { ref: string; line: number }[] {
  return [...text.matchAll(/(?<![\w/:.@-])((?:\.{1,2}\/)?(?:[\w.-]+\/)*[\w-][\w.-]*\.md)\b/g)].map((m) => ({
    ref: m[1],
    line: text.slice(0, m.index).split('\n').length,
  }));
}

/** Script names after `npm run`. */
export function npmRunScripts(text: string): { name: string; line: number }[] {
  return [...text.matchAll(/\bnpm run ([\w-]+(?::[\w-]+)*)/g)].map((m) => ({
    name: m[1],
    line: text.slice(0, m.index).split('\n').length,
  }));
}

function trackedTextFiles(): { file: string; text: string }[] {
  return execFileSync('git', ['ls-files'], { cwd: ROOT, encoding: 'utf8' })
    .split('\n')
    .filter((file) => TEXT_FILE.test(file) && file !== SELF && file !== 'package-lock.json')
    .filter((file) => existsSync(join(ROOT, file)))
    .map((file) => ({ file, text: readFileSync(join(ROOT, file), 'utf8') }));
}

describe('docs and comments', () => {
  const files = trackedTextFiles();

  it('only point to Markdown files that exist', () => {
    expect(files.length).toBeGreaterThan(50);
    const missing = files.flatMap(({ file, text }) =>
      markdownRefs(text)
        .filter(({ ref }) => !existsSync(join(ROOT, dirname(file), ref)) && !existsSync(join(ROOT, ref)))
        .map(({ ref, line }) => `${file}:${line} → ${ref}`),
    );
    expect(missing).toEqual([]);
  });

  it('only mention npm scripts that package.json defines', () => {
    const { scripts } = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as {
      scripts: Record<string, string>;
    };
    const mentioned = files.flatMap(({ file, text }) => npmRunScripts(text).map((use) => ({ file, ...use })));
    expect(mentioned.length).toBeGreaterThan(0);
    expect(mentioned.filter(({ name }) => !(name in scripts)).map(({ file, line, name }) => `${file}:${line} npm run ${name}`)).toEqual([]);
  });

  it('recognises relative Markdown paths but not URLs', () => {
    expect(markdownRefs('See PROJECT.md §3 and [guide](./tests/e2e/README.md).').map(({ ref }) => ref)).toEqual([
      'PROJECT.md',
      './tests/e2e/README.md',
    ]);
    expect(markdownRefs('https://github.com/acme/repo/blob/main/README.md, a@b.md, notes.mdx')).toEqual([]);
    expect(npmRunScripts('run `npm run check`\nthen npm run e2e -- -m selfcheck')).toEqual([
      { name: 'check', line: 1 },
      { name: 'e2e', line: 2 },
    ]);
    // A colon inside a name (build:css) is part of it; one after it ends the sentence.
    expect(npmRunScripts('npm run prove-fix: does it fail? npm run build:css').map(({ name }) => name)).toEqual([
      'prove-fix',
      'build:css',
    ]);
  });
});
