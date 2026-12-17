/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ApdexCounts } from '../../../common/apdex';
import { APDEX_BOUNDARY_EPSILON_MS, APDEX_TOLERATING_FACTOR } from '../../../common/apdex';

type ApdexBand = keyof ApdexCounts;

/** The `range` aggregation's keyed buckets, one per Apdex band. */
export interface ApdexAggregation {
  buckets: Record<ApdexBand, { doc_count: number }>;
}

/**
 * A keyed `range` aggregation over a load time field with a bucket per Apdex band. The upper bound
 * of a range is exclusive, so each bound is moved up by an epsilon to keep "up to T" inclusive.
 */
export const apdexAggregation = (field: string, thresholdMs: number) => {
  const satisfiedTo = thresholdMs + APDEX_BOUNDARY_EPSILON_MS;
  const toleratingTo = thresholdMs * APDEX_TOLERATING_FACTOR + APDEX_BOUNDARY_EPSILON_MS;
  return {
    range: {
      field,
      keyed: true as const,
      ranges: [
        { key: 'satisfied', to: satisfiedTo },
        { key: 'tolerating', from: satisfiedTo, to: toleratingTo },
        { key: 'frustrated', from: toleratingTo },
      ],
    },
  };
};

/**
 * An `apdexAggregation` as `@kbn/es-types` infers a keyed `range`: the buckets themselves, which
 * Elasticsearch returns nested in `buckets`.
 */
export type InferredApdexAggregation = Partial<Record<ApdexBand, { doc_count: number }>>;

/** The counts of an `apdexAggregation` from a typed search response, whose type misses `buckets`. */
export const toInferredApdexCounts = (aggregation?: InferredApdexAggregation): ApdexCounts =>
  toApdexCounts(aggregation as unknown as ApdexAggregation | undefined);

export const toApdexCounts = (aggregation?: ApdexAggregation): ApdexCounts => ({
  satisfied: aggregation?.buckets.satisfied?.doc_count ?? 0,
  tolerating: aggregation?.buckets.tolerating?.doc_count ?? 0,
  frustrated: aggregation?.buckets.frustrated?.doc_count ?? 0,
});

/**
 * ES|QL `STATS` columns counting the rows of `where` by Apdex band of `loadTimeExpression`; a row
 * without a load time is in none of them.
 */
export const esqlApdexStats = (
  loadTimeExpression: string,
  thresholdMs: number,
  where: string
): string[] => {
  const toleratingMs = thresholdMs * APDEX_TOLERATING_FACTOR;
  return [
    `apdex_satisfied = COUNT(*) WHERE (${where}) AND ${loadTimeExpression} <= ${thresholdMs}`,
    `apdex_tolerating = COUNT(*) WHERE (${where}) AND ${loadTimeExpression} > ${thresholdMs} AND ${loadTimeExpression} <= ${toleratingMs}`,
    `apdex_frustrated = COUNT(*) WHERE (${where}) AND ${loadTimeExpression} > ${toleratingMs}`,
  ];
};
