/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import type { FilterValue } from '../../../common/filter_values';
import type { FacetBucket } from '../../../common/sessions';

const P75 = 75;
const P95 = 95;

export interface TermsAggregation {
  buckets: Array<{ key: string | number }>;
}

export interface PercentilesAggregation {
  values: Array<{ key: number; value: number | null }>;
}

/** A `sum` aggregation: `null` when no document had a value. */
export interface SumAggregation {
  value: number | null;
}

/** The value of a `sum` aggregation, 0 without one. */
export const sumValueOf = (sum?: SumAggregation): number => sum?.value ?? 0;

/** The value of a `sum` aggregation of extrapolated counts, rounded to whole ones. */
export const roundedSumValueOf = (sum?: SumAggregation): number => Math.round(sumValueOf(sum));

/** A terms aggregation whose bucket counts are read, not only its keys. */
export interface CountedTermsAggregation {
  buckets: Array<{ key: string | number; doc_count: number }>;
}

export const bucketKeys = (aggregation?: TermsAggregation): string[] =>
  (aggregation?.buckets ?? []).map(({ key }) => String(key));

/** Each bucket's key, as a string, and document count. */
export const bucketCounts = (
  aggregation?: CountedTermsAggregation
): Array<{ key: string; count: number }> =>
  (aggregation?.buckets ?? []).map(({ key, doc_count: count }) => ({ key: String(key), count }));

export interface FacetAggregation {
  values: CountedTermsAggregation;
  selected?: CountedTermsAggregation;
}

/** Top terms can omit or undercount selected values, so count each selection independently. */
export const facetAggregations = (
  field: string,
  size: number,
  selection: string | FilterValue[] = [],
  match: (value: string) => string = (value) => value
): Record<string, estypes.AggregationsAggregationContainer> => {
  const keys = typeof selection === 'string' ? [selection] : selection.map(({ value }) => value);
  const values = { terms: { field, size } };
  if (!keys.length) return { values };
  const filters = Object.fromEntries(keys.map((key) => [key, { term: { [field]: match(key) } }]));
  return { values, selected: { filters: { filters, keyed: false } } };
};

export const facetBuckets = (aggregation?: FacetAggregation): FacetBucket[] => {
  const counts = new Map<string, number>();
  for (const { key, count } of [
    ...bucketCounts(aggregation?.values),
    ...bucketCounts(aggregation?.selected),
  ]) {
    counts.set(key, count);
  }
  return Array.from(counts, ([key, count]) => ({ key, count }));
};

/** The key of a `size: 1` terms aggregation, e.g. a resource's initiator type; `null` without. */
export const firstBucketKey = (aggregation?: TermsAggregation): string | null => {
  return bucketKeys(aggregation)[0] ?? null;
};

/** The value of a single-percentile aggregation, `null` without samples. */
export const getPercentile = ({ values }: PercentilesAggregation): number | null => {
  return values[0]?.value ?? null;
};

export const getP75 = getPercentile;

export const percentileOf = (field: string, percent: number) => {
  return {
    percentiles: { field, percents: [percent], keyed: false as const },
  };
};

export const p75Of = (field: string) => {
  return percentileOf(field, P75);
};

export const p95Of = (field: string) => {
  return percentileOf(field, P95);
};

/** Orders terms buckets by their `p75Of` sub-aggregation named `aggregationName`, highest first. */
export const byP75Descending = (aggregationName: string) => {
  return {
    [`${aggregationName}.${P75}`]: 'desc' as const,
  };
};

export interface ValueCountAggregation {
  value: number;
}

/** The documents of a bucket that have a value for `field`, e.g. the samples of a percentile. */
export const countOf = (field: string) => ({ value_count: { field } });

/** The sum of `field` over the documents of a bucket, e.g. a count the session summaries kept. */
export const sumOf = (field: string) => ({ sum: { field } });

/** The latest document of a bucket. */
export const LAST_SEEN_AGGREGATION = { max: { field: '@timestamp' } } as const;

/** ISO time of the latest of the given `max` timestamps, `null` without any. */
export const toLastSeen = (...maxValues: Array<number | null | undefined>): string | null => {
  const latest = Math.max(...maxValues.filter((value): value is number => value != null));
  return Number.isFinite(latest) ? new Date(latest).toISOString() : null;
};

/** `numerator / denominator`, `null` without a denominator (e.g. no page loads, no requests). */
export const ratio = (numerator: number, denominator: number): number | null =>
  denominator > 0 ? numerator / denominator : null;
