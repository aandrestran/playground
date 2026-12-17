/**
 * Rules for the app's own TypeScript (api/ and src/, tests aside), read from the syntax tree. Each
 * failure names the file and line to change.
 */
import { readdirSync, readFileSync } from 'node:fs';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const ROOT = new URL('../../', import.meta.url);

/** Every .ts and .tsx file under api/ and src/, except tests and type declarations, as `api/x.ts`. */
function sourceFiles(): string[] {
  return ['api', 'src'].flatMap((dir) =>
    readdirSync(new URL(`${dir}/`, ROOT), { recursive: true, encoding: 'utf8' })
      .map((file) => `${dir}/${file.replaceAll('\\', '/')}`)
      .filter((file) => /\.tsx?$/.test(file) && !file.endsWith('.d.ts') && !file.includes('/__tests__/')),
  );
}

function parse(file: string): ts.SourceFile {
  return ts.createSourceFile(file, readFileSync(new URL(file, ROOT), 'utf8'), ts.ScriptTarget.Latest, true);
}

const where = (sf: ts.SourceFile, node: ts.Node) =>
  `${sf.fileName}:${sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1}`;

/** Names of the functions a module defines at its top level, with where each one starts. */
function topLevelFunctions(sf: ts.SourceFile): Array<[string, string]> {
  return sf.statements.flatMap((st): Array<[string, string]> => {
    if (ts.isFunctionDeclaration(st) && st.name) return [[st.name.text, where(sf, st)]];
    if (!ts.isVariableStatement(st)) return [];
    return st.declarationList.declarations
      .filter((d) => ts.isIdentifier(d.name) && d.initializer && ts.isFunctionLike(d.initializer))
      .map((d): [string, string] => [(d.name as ts.Identifier).text, where(sf, d)]);
  });
}

/** Vercel finds each route's handler by this name, so every route defines it. */
const ROUTE_HANDLERS = new Set(['GET']);

describe('source rules', () => {
  const files = sourceFiles().map(parse);

  it('reads every source file', () => {
    expect(files.length).toBeGreaterThan(50);
  });

  it('defines each top-level function name once, so a helper is imported rather than copied', () => {
    const definitions = new Map<string, string[]>();
    for (const [name, at] of files.flatMap(topLevelFunctions)) {
      definitions.set(name, [...(definitions.get(name) ?? []), at]);
    }
    const duplicates = [...definitions]
      .filter(([name, at]) => at.length > 1 && !ROUTE_HANDLERS.has(name))
      .map(([name, at]) => `${name}: ${at.join(', ')}`);
    expect(
      duplicates,
      'Import the existing function, or rename this one for what it does if it does something else',
    ).toEqual([]);
  });
});
