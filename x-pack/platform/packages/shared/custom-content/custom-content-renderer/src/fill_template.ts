/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  CUSTOM_CONTENT_FORBIDDEN_FILTERS,
  CUSTOM_CONTENT_UNESCAPED_TAGS,
  CUSTOM_CONTENT_LIQUID_OPTIONS,
} from '@kbn/custom-content-common';
import type { ESQLColumn } from '@kbn/es-types';
import { registerEscapedTags } from './escaped_tags';

/**
 * Loaded on demand, so liquidjs is only fetched where custom content renders once nothing else
 * imports it statically. Today other shared code still imports it, so it ships in the shared
 * `vendors` chunk regardless.
 */
const getEngine = async () => {
  const { createSafeLiquidEngine } = await import('@kbn/liquid-engine');
  // No file loading and only the allowed tags: any other tag, `include` and `render` among them,
  // is a parse error.
  const liquid = createSafeLiquidEngine(CUSTOM_CONTENT_LIQUID_OPTIONS);
  // A panel saved through the API never met the server's check, so the engine keeps values escaped
  // itself: a forbidden filter does nothing, and `echo` and `cycle` (not escaped by Liquid) now are.
  CUSTOM_CONTENT_FORBIDDEN_FILTERS.forEach((name) => liquid.registerFilter(name, (value) => value));
  registerEscapedTags(liquid, CUSTOM_CONTENT_UNESCAPED_TAGS);
  return liquid;
};

function isFiniteNumber(value: unknown): value is number {
  return Number.isFinite(value);
}

export interface TemplateDataset {
  columns: ESQLColumn[];
  rows: unknown[][];
  /** The query has not returned yet; the template reads it as `queries[n].loading`. */
  loading?: boolean;
}

interface TemplateCell {
  value: unknown;
  pct?: number;
}

const buildTemplateDataset = ({ columns, rows, loading = false }: TemplateDataset) => {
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
    const obj: Record<string, TemplateCell> = {};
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

  return { rows: rowObjects, max: maxValues, loading };
};

/** The query position a `queries` index names: Liquid reads `queries["1"]` as `queries[1]`. */
const toPosition = (index: unknown): number | undefined => {
  const position =
    typeof index === 'string' && String(Number(index)) === index ? Number(index) : index;
  return typeof position === 'number' && Number.isInteger(position) ? position : undefined;
};

/**
 * Whether every query after the first that the template reads has a loading state
 * (`queries[n].loading`), so it can be rendered before those queries return. A template that reads
 * `queries` in any other way, such as by a computed index, or that does not parse, has none.
 */
export async function hasLoadingStates(template: string): Promise<boolean> {
  const liquid = await getEngine();
  try {
    const { globals } = liquid.analyzeSync(liquid.parse(template.trim()), { partials: false });
    const reads = (globals.queries ?? []).map(({ segments: [, index, field] }) => ({
      position: toPosition(index),
      field,
    }));
    if (reads.some(({ position }) => position === undefined)) return false;

    const later = reads.filter(({ position = 0 }) => position > 0);
    const withLoading = new Set(
      later.filter(({ field }) => field === 'loading').map(({ position }) => position)
    );
    return later.length > 0 && later.every(({ position }) => withLoading.has(position));
  } catch {
    return false;
  }
}

/**
 * Renders a template against one result set per query. `queries[n]` holds the n-th query's `rows`
 * and `max`, while the top-level `rows` and `max` stay the first query's, so a single-query
 * template renders exactly as before.
 */
export async function fillTemplateDatasets(
  template: string,
  datasets: TemplateDataset[]
): Promise<string> {
  const queries = datasets.map(buildTemplateDataset);
  const [first = { rows: [], max: {} }] = queries;

  // Sync is ~1.4x faster for identical output: the async path awaits at every AST node, which only
  // pays off with async filters or file-backed includes, and there are none. Registering either
  // means going back to `parseAndRender` — a sync render does not reject on an async filter, it
  // prints `[object Promise]` into the panel.
  const liquid = await getEngine();
  return liquid.parseAndRenderSync(template.trim(), {
    rows: first.rows,
    max: first.max,
    queries,
  });
}
