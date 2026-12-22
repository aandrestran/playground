/**
 * Rules for the app's own TypeScript (api/ and src/, tests aside), read from the syntax tree. Each
 * failure names the file and line to change.
 */
import { readdirSync, readFileSync } from 'node:fs';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const ROOT = new URL('../../', import.meta.url);

/** Copied from the Liquid Glass kit and kept as published, so these rules do not apply to it. */
const VENDORED = 'src/components/liquid-glass/';

/** Every .ts and .tsx file under api/ and src/, except tests, type declarations and the vendored kit, as `api/x.ts`. */
function sourceFiles(): string[] {
  return ['api', 'src'].flatMap((dir) =>
    readdirSync(new URL(`${dir}/`, ROOT), { recursive: true, encoding: 'utf8' })
      .map((file) => `${dir}/${file.replaceAll('\\', '/')}`)
      .filter(
        (file) =>
          /\.tsx?$/.test(file) &&
          !file.endsWith('.d.ts') &&
          !file.includes('/__tests__/') &&
          !file.startsWith(VENDORED),
      ),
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

/** The one module that calls fetch. */
const FETCH_MODULE = 'api/_lib/http.ts';
/** The one module in api/ and src/services/ that reads the wall clock. */
const CLOCK_MODULE = 'api/_lib/clock.ts';
/** Objects whose `fetch` is the global one. */
const GLOBAL_OBJECTS = new Set(['globalThis', 'window', 'self']);

/** Whether this `fetch` identifier means the global function, rather than a key, a member name or a type. */
function isGlobalFetch(id: ts.Identifier): boolean {
  const parent = id.parent;
  if (ts.isPropertyAccessExpression(parent) && parent.name === id) {
    return ts.isIdentifier(parent.expression) && GLOBAL_OBJECTS.has(parent.expression.text);
  }
  const isMemberName =
    (ts.isPropertyAssignment(parent) ||
      ts.isPropertySignature(parent) ||
      ts.isPropertyDeclaration(parent) ||
      ts.isMethodDeclaration(parent) ||
      ts.isMethodSignature(parent)) &&
    parent.name === id;
  return !isMemberName && !ts.isTypeQueryNode(parent);
}

/** Where a file uses the global fetch: calls it, passes it on or reads it off `globalThis`. */
function fetchUses(sf: ts.SourceFile): string[] {
  const found: string[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isIdentifier(node) && node.text === 'fetch' && isGlobalFetch(node)) found.push(where(sf, node));
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return found;
}

/** Where a file reads the wall clock: `new Date()` with no argument, `Date.now` or `Date()`. */
function clockReads(sf: ts.SourceFile): string[] {
  const found: string[] = [];
  const isDate = (node: ts.Node) => ts.isIdentifier(node) && node.text === 'Date';
  const visit = (node: ts.Node): void => {
    if (
      (ts.isNewExpression(node) && isDate(node.expression) && !node.arguments?.length) ||
      (ts.isPropertyAccessExpression(node) && isDate(node.expression) && node.name.text === 'now') ||
      (ts.isCallExpression(node) && isDate(node.expression))
    ) {
      found.push(where(sf, node));
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return found;
}

/** Vercel finds each route's handler by this name, so every route defines it. */
const ROUTE_HANDLERS = new Set(['GET']);

describe('source rules', () => {
  const files = sourceFiles().map(parse);
  const byName = new Map(files.map((sf) => [sf.fileName, sf]));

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

  it('calls fetch only from api/_lib/http.ts, so every request has a timeout and a failure reads as null', () => {
    const home = byName.get(FETCH_MODULE);
    expect(home && fetchUses(home).length, `${FETCH_MODULE} should call fetch`).toBeGreaterThan(0);
    const uses = files.filter((sf) => sf.fileName !== FETCH_MODULE).flatMap(fetchUses);
    expect(uses, `Call fetchJson from ${FETCH_MODULE} instead of fetch`).toEqual([]);
  });

  it('reads the clock in api/ and src/services/ only through api/_lib/clock.ts', () => {
    const home = byName.get(CLOCK_MODULE);
    expect(home && clockReads(home).length, `${CLOCK_MODULE} should read the clock`).toBeGreaterThan(0);
    const reads = files
      .filter((sf) => /^(api|src\/services)\//.test(sf.fileName) && sf.fileName !== CLOCK_MODULE)
      .flatMap(clockReads);
    expect(
      reads,
      `A time the provider left out is null, not now. To stamp when this code fetched or built something, use nowIso() or nowMs() from ${CLOCK_MODULE}`,
    ).toEqual([]);
  });
});
