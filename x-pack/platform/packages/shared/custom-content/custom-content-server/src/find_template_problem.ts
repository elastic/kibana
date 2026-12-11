/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { TokenKind, type Template } from 'liquidjs';
import { createSafeLiquidEngine } from '@kbn/liquid-engine';
import {
  CUSTOM_CONTENT_LIQUID_OPTIONS,
  CUSTOM_CONTENT_FORBIDDEN_FILTERS,
  CUSTOM_CONTENT_UNESCAPED_TAGS,
} from '@kbn/custom-content-common';

// The renderer's engine: a tag it does not have, `include` or `render` among them, fails to parse
// here too, so the author is told before the template is stored.
const liquid = createSafeLiquidEngine(CUSTOM_CONTENT_LIQUID_OPTIONS);

// Parsed tags keep a reference to the source token and to the engine that parsed them. Neither is
// part of the template, and walking into the engine would read its internals as if they were one.
const SKIPPED_KEYS: ReadonlySet<string> = new Set(['token', 'liquid']);

interface Forbidden {
  kind: 'filter' | 'tag';
  name: string;
}

/**
 * The first forbidden filter or tag the parsed template uses, or undefined. The tree is walked
 * generically (every `filters` list and every tag, wherever it is: output, assign, capture, loops,
 * the lines of a `liquid` block) so nothing can hide one. The renderer neutralises both too, so this
 * is about telling the author, not the last line of defence.
 */
const findForbidden = (node: unknown, seen = new Set<unknown>()): Forbidden | undefined => {
  if (typeof node !== 'object' || node === null || seen.has(node)) return undefined;
  seen.add(node);

  if (Array.isArray(node)) {
    for (const item of node) {
      const found = findForbidden(item, seen);
      if (found) return found;
    }
    return undefined;
  }

  const { filters, token, name } = node as {
    filters?: unknown;
    token?: { kind?: unknown };
    name?: unknown;
  };
  // A tag is a node made from a tag token, and its `name` is the tag.
  if (
    token?.kind === TokenKind.Tag &&
    typeof name === 'string' &&
    CUSTOM_CONTENT_UNESCAPED_TAGS.includes(name)
  ) {
    return { kind: 'tag', name };
  }
  if (Array.isArray(filters)) {
    for (const filter of filters) {
      const filterName = (filter as { name?: unknown } | null)?.name;
      if (typeof filterName === 'string' && CUSTOM_CONTENT_FORBIDDEN_FILTERS.includes(filterName)) {
        return { kind: 'filter', name: filterName };
      }
    }
  }
  for (const [key, value] of Object.entries(node)) {
    if (SKIPPED_KEYS.has(key)) continue;
    const found = findForbidden(value, seen);
    if (found) return found;
  }
  return undefined;
};

/** The query position a `queries` index names: Liquid reads `queries["1"]` as `queries[1]`. */
const toPosition = (index: unknown): number | undefined => {
  const position =
    typeof index === 'string' && String(Number(index)) === index ? Number(index) : index;
  return typeof position === 'number' && Number.isInteger(position) ? position : undefined;
};

/** The positions of the `queries[n]` a template reads that the panel does not have. */
const readMissingQueries = (templates: Template[], queryCount: number): number[] => {
  // Only the template itself. The engine has no partials, so there is nothing else to follow.
  const { globals } = liquid.analyzeSync(templates, { partials: false });
  const positions = (globals.queries ?? []).map(({ segments: [, index] }) => toPosition(index));
  return [
    ...new Set(
      positions.filter(
        (position): position is number => position !== undefined && position >= queryCount
      )
    ),
  ];
};

/**
 * Why a generated template cannot be stored for a panel with `queryCount` queries, or undefined
 * when it can: it does not parse, it uses a forbidden filter or tag, or, when the edit removed queries, the template must also have let go of them: a panel
 * left with none is shown as plain HTML, and the others are read by their new positions.
 */
export const findTemplateProblem = (
  template: string,
  { queryCount, queriesRemoved }: { queryCount: number; queriesRemoved: boolean }
): string | undefined => {
  let templates: Template[];
  try {
    templates = liquid.parse(template.trim());
  } catch (error) {
    return `invalid Liquid syntax (${error instanceof Error ? error.message : String(error)})`;
  }

  const forbidden = findForbidden(templates);
  if (forbidden) {
    return forbidden.kind === 'filter'
      ? `the "${forbidden.name}" filter is not allowed: values are always HTML-escaped, so remove it`
      : `the "${forbidden.name}" tag is not allowed in a generated template: write values with {{ }}, and use CSS (:nth-child) for alternating rows`;
  }

  if (!queriesRemoved) {
    return undefined;
  }
  if (queryCount === 0) {
    return templates.some(({ token }) => token.kind !== TokenKind.HTML)
      ? 'the panel has no query, so it is shown as plain HTML and any {{ }} or {% %} would appear as raw text'
      : undefined;
  }

  const missing = readMissingQueries(templates, queryCount);
  return missing.length > 0
    ? `it reads ${missing.map((position) => `queries[${position}]`).join(', ')}, but the panel has only ${queryCount} ${queryCount === 1 ? 'query' : 'queries'}`
    : undefined;
};
