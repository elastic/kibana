/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getIndexPatternFromESQLQuery } from '@kbn/esql-utils';
import type { LensXYOverlayLayer } from '@kbn/lens-common';

/** The part of a rule that matching needs. */
export interface RuleSource {
  readonly id: string;
  readonly query: { readonly base: string };
}

const QUOTES = /^"|"$/g;

const toSources = (indexPattern: string): ReadonlySet<string> =>
  new Set(
    indexPattern
      .split(',')
      .map((source) => source.trim().replace(QUOTES, ''))
      .filter(Boolean)
  );

/** Returns the index patterns read by the source command of an ES|QL query, without quotes. */
export const getEsqlSources = (esql: string): ReadonlySet<string> =>
  toSources(getIndexPatternFromESQLQuery(esql));

/** Returns the index patterns a chart layer reads: its `FROM` sources, or its data view's pattern. */
export const getLayerSources = (layer: LensXYOverlayLayer): ReadonlySet<string> =>
  layer.type === 'esql' ? getEsqlSources(layer.esql) : toSources(layer.indexPattern);

/**
 * Returns the IDs of the rules whose base query reads one of the index patterns the chart layer reads.
 * Patterns are compared as written, so `logs-*` does not match `logs-nginx`.
 */
export const matchRulesBySource = (
  layer: LensXYOverlayLayer,
  rules: readonly RuleSource[]
): string[] => {
  const chartSources = getLayerSources(layer);
  if (chartSources.size === 0) {
    return [];
  }

  return rules
    .filter(({ query }) =>
      [...getEsqlSources(query.base)].some((source) => chartSources.has(source))
    )
    .map(({ id }) => id);
};
