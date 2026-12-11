/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { TokenKind, type Template } from 'liquidjs';
import { createSafeLiquidEngine } from '@kbn/liquid-engine';
import { CUSTOM_CONTENT_LIQUID_OPTIONS } from '@kbn/custom-content-common';

// The renderer's engine: a tag it does not have, `include` or `render` among them, fails to parse
// here too, so the author is told before the template is stored.
const liquid = createSafeLiquidEngine(CUSTOM_CONTENT_LIQUID_OPTIONS);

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
 * when it can. When the edit removed queries, the template must also have let go of them: a panel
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
