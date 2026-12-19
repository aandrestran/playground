import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import postcss, { type AtRule, type Container, type Document } from 'postcss';
import { describe, expect, it } from 'vitest';

/**
 * Phones keep :hover on a tapped element until the next tap, so a hover style looks
 * stuck on. Every :hover rule must sit inside @media (hover: hover), which only
 * matches devices whose primary pointer can hover.
 */
const HOVER_CAPABLE = /\(\s*hover\s*:\s*hover\s*\)/;
const SRC_DIR = fileURLToPath(new URL('../../', import.meta.url));

function isAtRule(node: Container | Document): node is AtRule {
  return node.type === 'atrule';
}

function insideHoverMedia(node: Container | Document | undefined): boolean {
  for (let parent = node; parent && parent.type !== 'root'; parent = parent.parent) {
    if (isAtRule(parent) && parent.name === 'media' && HOVER_CAPABLE.test(parent.params)) return true;
  }
  return false;
}

/** `file:line selector` for each :hover rule that also applies on touch screens. */
export function looseHoverRules(css: string, file: string): string[] {
  const loose: string[] = [];
  postcss.parse(css, { from: file }).walkRules((rule) => {
    if (rule.selector.includes(':hover') && !insideHoverMedia(rule.parent)) {
      loose.push(`${file}:${rule.source?.start?.line ?? '?'} ${rule.selector}`);
    }
  });
  return loose;
}

function stylesheets(): { file: string; css: string }[] {
  return readdirSync(SRC_DIR, { recursive: true, encoding: 'utf8' })
    .filter((path) => path.endsWith('.css'))
    .sort()
    .map((path) => ({ file: `src/${path}`, css: readFileSync(SRC_DIR + path, 'utf8') }));
}

describe('hover styles', () => {
  it('apply only where a pointer can hover', () => {
    const sheets = stylesheets();
    // Guard against a check that passes because it found nothing to check.
    expect(sheets.length).toBeGreaterThan(0);
    expect(sheets.some(({ css }) => css.includes(':hover'))).toBe(true);
    expect(sheets.flatMap(({ file, css }) => looseHoverRules(css, file))).toEqual([]);
  });

  it('flags hover rules outside a hover media query, including nested ones', () => {
    expect(looseHoverRules('.a:hover { color: red; }', 'x.css')).toEqual(['x.css:1 .a:hover']);
    expect(looseHoverRules('@media (max-width: 768px) { .a:hover { color: red; } }', 'x.css')).toEqual([
      'x.css:1 .a:hover',
    ]);
    expect(looseHoverRules('.a { &:hover { color: red; } }', 'x.css')).toEqual(['x.css:1 &:hover']);
  });

  it('accepts hover rules guarded by @media (hover: hover)', () => {
    expect(looseHoverRules('@media (hover: hover) { .a:hover { color: red; } }', 'x.css')).toEqual([]);
    expect(
      looseHoverRules('@media (hover:hover) and (pointer: fine) { .a { &:hover { color: red; } } }', 'x.css'),
    ).toEqual([]);
  });
});
