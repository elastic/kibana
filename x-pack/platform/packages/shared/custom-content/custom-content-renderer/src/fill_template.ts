/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ESQLColumn } from '@kbn/es-types';
import type { FS } from 'liquidjs';

/**
 * The tags a template may use. Templates have no partials, so the tags that load another template
 * (`include`, `render`, `layout`, and `block`, which only works with `layout`) are not available,
 * and neither are `increment` and `decrement`. Any other tag is a parse error.
 */
const ALLOWED_TAGS: ReadonlySet<string> = new Set([
  'assign',
  'capture',
  'case',
  'comment',
  'for',
  'if',
  'unless',
  'break',
  'continue',
  'tablerow',
  'raw',
  'echo',
  'cycle',
  'liquid',
  '#',
]);

const throwFileReadingNotSupported = (filepath: string): never => {
  throw new Error(`File reading is not supported in templates. Attempted to read: ${filepath}`);
};

/**
 * A filesystem with no files. It replaces the default one of liquidjs, which reads from disk on
 * Node.js and, in its browser build, resolves file tags over the network.
 */
const noFilesFs: FS = {
  exists: async () => false,
  existsSync: () => false,
  readFile: async (filepath: string) => throwFileReadingNotSupported(filepath),
  readFileSync: (filepath: string) => throwFileReadingNotSupported(filepath),
  resolve: (_dir: string, file: string) => file,
  contains: async () => false,
  containsSync: () => false,
  dirname: () => '',
  sep: '/',
};

/**
 * Loaded on demand so liquidjs ships in its own chunk instead of being embedded in every
 * chunk that renders custom content — a static import lands it in the shared `vendors`
 * chunk once three chunks use it, which is far wider than this feature.
 */
const getEngine = async () => {
  const { Liquid } = await import('liquidjs');
  const liquid = new Liquid({
    strictFilters: false,
    strictVariables: false,
    outputEscape: 'escape',
    renderLimit: 1_000,
    memoryLimit: 100_000_000,
    parseLimit: 1_000_000,
    // No file loading: a filesystem with no files and no template roots. `templates` stays unset,
    // because liquidjs replaces `fs` and resets the roots whenever it is set.
    fs: noFilesFs,
    root: [],
    partials: [],
    layouts: [],
    relativeReference: false,
    dynamicPartials: false,
    ownPropertyOnly: true,
  });
  for (const tagName of Object.keys(liquid.tags)) {
    if (!ALLOWED_TAGS.has(tagName)) {
      delete liquid.tags[tagName];
    }
  }
  return liquid;
};

function isFiniteNumber(value: unknown): value is number {
  return Number.isFinite(value);
}

export async function fillTemplate(
  template: string,
  columns: ESQLColumn[],
  rows: unknown[][]
): Promise<string> {
  const maxValues: Record<string, number> = {};
  columns.forEach((col, i) => {
    let max = -Infinity;
    for (const row of rows) {
      const value = row[i];
      if (isFiniteNumber(value)) {
        max = Math.max(max, value);
      }
    }
    if (isFiniteNumber(max)) {
      maxValues[col.name] = max;
    }
  });

  const rowObjects = rows.map((row) => {
    const obj: Record<string, { value: unknown; pct?: number }> = {};
    columns.forEach((col, i) => {
      const value = row[i];
      const max = maxValues[col.name];
      const pct =
        max === undefined
          ? undefined
          : max !== 0 && isFiniteNumber(value)
            ? Math.min(100, Math.max(0, Math.round((value / max) * 100)))
            : 0;
      obj[col.name] = { value, pct };
    });
    return obj;
  });

  // Sync is ~1.4x faster for identical output: the async path awaits at every AST node, which only
  // pays off with async filters or file-backed includes, and there are none. Registering either
  // means going back to `parseAndRender` — a sync render does not reject on an async filter, it
  // prints `[object Promise]` into the panel.
  const liquid = await getEngine();
  return liquid.parseAndRenderSync(template.trim(), { rows: rowObjects, max: maxValues });
}
