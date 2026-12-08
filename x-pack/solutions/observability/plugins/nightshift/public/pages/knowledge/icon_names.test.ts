/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import fs from 'fs';
import path from 'path';

/**
 * An icon name that EUI does not know renders as a broken image, and nothing fails to say so. This
 * reads every string given as an icon in pages/knowledge and checks it against EUI's own icon map.
 */

const ROOT = __dirname;
/** Teams and Services grew out of Knowledge > Ownership; their icons are checked the same way. */
const OWNERSHIP_ROOT = path.join(__dirname, '..', 'ownership');
const JSX_ICON = /<(?:EuiIcon|EuiIconTip)\b[^>]*?\btype=(?:\{\s*)?(['"`])([A-Za-z0-9_]+)\1/gs;
const ICON_PROP = /\b(?:iconType|icon)=(?:\{\s*)?(['"`])([A-Za-z0-9_]+)\1/g;
/** `icon: 'name'` inside an object, and `KIND_ICONS`-style maps of name by key. */
const OBJECT_ICON = /\b(?:iconType|icon)\s*:\s*(['"`])([A-Za-z0-9_]+)\1/g;
const ICON_MAP_ENTRY = /^\s{2}[A-Za-z_]+\s*:\s*(['"`])([A-Za-z0-9_]+)\1,?\s*$/gm;

const listFiles = (directory: string): string[] =>
  fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      return listFiles(full);
    }
    return /\.(ts|tsx)$/.test(entry.name) && !/\.test\.(ts|tsx)$/.test(entry.name) ? [full] : [];
  });

const { typeToPathMap } = jest.requireActual<{ typeToPathMap: Record<string, unknown> }>(
  '@elastic/eui/lib/components/icon/icon_map'
);
const known = new Set(Object.keys(typeToPathMap));

/** Names that are not EUI icons on purpose: a prop called `type` that is not an icon. */
const NOT_ICONS = new Set(['button', 'submit', 'text', 'number', 'column', 'row', 'group']);

/** The text inside `{ … }` after a prop, however it is nested (a ternary choosing between icons). */
const braceExpressions = (source: string, prop: RegExp): string[] => {
  const expressions: string[] = [];
  for (const match of source.matchAll(prop)) {
    let depth = 1;
    let index = (match.index ?? 0) + match[0].length;
    const start = index;
    while (index < source.length && depth > 0) {
      depth += source[index] === '{' ? 1 : source[index] === '}' ? -1 : 0;
      index += 1;
    }
    expressions.push(source.slice(start, index - 1));
  }
  return expressions;
};

// Strings being compared (`kind === 'team'`) are conditions, not icon names.
const QUOTED_NAME = /(?<!(?:===|!==)\s*)(['"`])([A-Za-z][A-Za-z0-9_]*)\1/g;

const findIconNames = (source: string, file: string): Array<{ name: string; file: string }> => {
  const found: Array<{ name: string; file: string }> = [];
  // Icons picked inside an expression: `iconType={open ? 'a' : 'b'}`, `type={cond ? 'a' : 'b'}`.
  for (const expression of [
    ...braceExpressions(source, /\b(?:iconType|icon)=\{/g),
    ...braceExpressions(source, /<EuiIcon\b[^>]*?\btype=\{/gs),
  ]) {
    for (const match of expression.matchAll(QUOTED_NAME)) {
      found.push({ name: match[2], file });
    }
  }
  for (const pattern of [JSX_ICON, ICON_PROP, OBJECT_ICON]) {
    for (const match of source.matchAll(pattern)) {
      found.push({ name: match[2], file });
    }
  }
  // The kind-to-icon map is the one place icons are listed as plain strings.
  if (file.endsWith('kind_style.ts')) {
    const block = source.slice(source.indexOf('KIND_ICONS'), source.indexOf('};'));
    for (const match of block.matchAll(ICON_MAP_ENTRY)) {
      found.push({ name: match[2], file });
    }
  }
  return found;
};

describe('icon names in pages/knowledge', () => {
  const files = listFiles(ROOT);

  it('finds the files and a healthy number of icon names to check', () => {
    expect(files.length).toBeGreaterThan(30);
    const total = files.flatMap((file) => findIconNames(fs.readFileSync(file, 'utf8'), file));
    expect(total.length).toBeGreaterThan(40);
  });

  it('only uses icons that exist in the EUI icon map', () => {
    const unknown = files
      .flatMap((file) => findIconNames(fs.readFileSync(file, 'utf8'), file))
      .filter(({ name }) => !known.has(name) && !NOT_ICONS.has(name))
      .map(({ name, file }) => `${name} (${path.relative(ROOT, file)})`);
    expect([...new Set(unknown)]).toEqual([]);
  });

  it('only uses icons that exist in the EUI icon map on the Teams and Services pages', () => {
    const found = listFiles(OWNERSHIP_ROOT).flatMap((file) =>
      findIconNames(fs.readFileSync(file, 'utf8'), file)
    );
    expect(found.length).toBeGreaterThan(5);
    const unknown = found
      .filter(({ name }) => !known.has(name) && !NOT_ICONS.has(name))
      .map(({ name, file }) => `${name} (${path.relative(OWNERSHIP_ROOT, file)})`);
    expect([...new Set(unknown)]).toEqual([]);
  });

  it('catches a made-up icon in a button, a prop object and an icon element', () => {
    const names = (source: string) => findIconNames(source, 'x.tsx').map(({ name }) => name);
    expect(names('<EuiButtonIcon iconType="popout" size="xs" />')).toEqual(['popout']);
    expect(names("const x = { icon: 'nopeIcon', label: 'a' };")).toEqual(['nopeIcon']);
    expect(names('<EuiIcon type="alsoMadeUp" aria-hidden />')).toEqual(['alsoMadeUp']);
    expect(names('<EuiButton iconType={isOpen ? "chevronSingleDown" : "nopeToo"} />')).toContain(
      'nopeToo'
    );
    expect(names("<EuiIcon type={kind === 'team' ? 'users' : 'apps'} />")).toEqual([
      'users',
      'apps',
    ]);
  });

  it('knows a real icon from a made-up one', () => {
    expect(known.has('symlink')).toBe(true);
    expect(known.has('logoSlack')).toBe(true);
    expect(known.has('popout')).toBe(false);
  });
});
