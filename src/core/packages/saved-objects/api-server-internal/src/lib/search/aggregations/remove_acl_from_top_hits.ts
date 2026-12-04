/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { estypes } from '@elastic/elasticsearch';
import { isPlainObject, mapValues } from 'lodash';
import { matchesAclField } from '../../utils';
import {
  childScope,
  reachesTarget,
  ruleTargets,
  subAggregations,
  type AggregationScope,
  type FieldMatcher,
  type FindAggregationRules,
} from './find_rules';

type Aggregations = Record<string, estypes.AggregationsAggregationContainer>;

type Hit = Record<string, unknown> & {
  fields?: Record<string, unknown>;
  highlight?: Record<string, unknown>;
};

interface TopHitsResult {
  hits: Record<string, unknown> & { hits: Hit[] };
}

const SINGLE_BUCKET_TYPES = ['filter', 'nested', 'reverse_nested'] as const;

const isTopHitsResult = (
  node: Record<string, unknown>
): node is Record<string, unknown> & TopHitsResult =>
  isPlainObject(node.hits) && Array.isArray((node.hits as Record<string, unknown>).hits);

const withoutKeys = (values: Record<string, unknown>, isHidden: FieldMatcher) =>
  Object.fromEntries(Object.entries(values).filter(([name]) => !isHidden(name)));

const removeFieldsFromHit =
  (isHidden: FieldMatcher) =>
  (hit: Hit): Hit => ({
    ...hit,
    ...(hit.fields && { fields: withoutKeys(hit.fields, isHidden) }),
    ...(hit.highlight && { highlight: withoutKeys(hit.highlight, isHidden) }),
  });

const removeFieldsFromTopHitsResult = (
  result: Record<string, unknown> & TopHitsResult,
  isHidden: FieldMatcher
) => ({
  ...result,
  hits: { ...result.hits, hits: result.hits.hits.map(removeFieldsFromHit(isHidden)) },
});

/**
 * Checks whether an aggregations request has a `top_hits` at any depth, so that `find` walks a
 * response only when it can hold hits.
 *
 * @param aggregations The `aggs` of a search request.
 * @returns `true` when any aggregation container, nested ones included, is a `top_hits`.
 */
export const hasTopHits = (
  aggregations: Record<string, estypes.AggregationsAggregationContainer>
): boolean =>
  Object.values(aggregations).some(
    (container) =>
      container.top_hits !== undefined ||
      (container.aggs !== undefined && hasTopHits(container.aggs)) ||
      (container.aggregations !== undefined && hasTopHits(container.aggregations))
  );

/**
 * Removes the stored ACL from the hits of every `top_hits` result in an aggregations response.
 * `docvalue_fields` and `highlight` accept field patterns, so a pattern such as `*` returns ACL
 * values in a hit's `fields` or `highlight`. A `top_hits` can sit under any bucket aggregation, so
 * this walks the whole response and cleans every object shaped like a `top_hits` result. The source
 * of each hit already excludes the ACL.
 *
 * @param aggregations The `aggregations` of a search response.
 * @returns A copy without ACL keys in any `top_hits` hit.
 */
export const removeAclFromTopHits = <A>(aggregations: A): A => {
  const visit = (node: unknown): unknown => {
    if (Array.isArray(node)) {
      return node.map(visit);
    }
    if (!isPlainObject(node)) {
      return node;
    }
    const object = node as Record<string, unknown>;
    if (isTopHitsResult(object)) {
      // A `top_hits` result has no sub-aggregations, so its hits are not walked further.
      return removeFieldsFromTopHitsResult(object, matchesAclField);
    }
    return Object.fromEntries(Object.entries(object).map(([key, value]) => [key, visit(value)]));
  };
  return visit(aggregations) as A;
};

const mapBuckets = (buckets: unknown, clean: (bucket: unknown) => unknown): unknown => {
  if (Array.isArray(buckets)) {
    return buckets.map(clean);
  }
  return isPlainObject(buckets) ? mapValues(buckets as Record<string, unknown>, clean) : buckets;
};

const cleanAggregations = (
  node: unknown,
  request: Aggregations,
  scope: AggregationScope,
  isHidden: FieldMatcher
): unknown => {
  if (!isPlainObject(node)) {
    return node;
  }
  const results = node as Record<string, unknown>;
  return mapValues(results, (result, name) =>
    Object.hasOwn(request, name) ? cleanAggregation(result, request[name], scope, isHidden) : result
  );
};

const cleanAggregation = (
  result: unknown,
  container: estypes.AggregationsAggregationContainer,
  scope: AggregationScope,
  isHidden: FieldMatcher
): unknown => {
  if (!isPlainObject(result)) {
    return result;
  }
  const node = result as Record<string, unknown>;
  if (container.top_hits) {
    return scope === 'root' && isTopHitsResult(node)
      ? removeFieldsFromTopHitsResult(node, isHidden)
      : node;
  }
  const clean = (bucket: unknown) =>
    cleanAggregations(bucket, subAggregations(container), childScope(container, scope), isHidden);
  if (SINGLE_BUCKET_TYPES.some((type) => container[type] !== undefined)) {
    return clean(node);
  }
  return node.buckets === undefined ? node : { ...node, buckets: mapBuckets(node.buckets, clean) };
};

/**
 * Removes the stored ACL like `removeAclFromTopHits`, and with the `_find` rules, the fields they hide
 * from the root-scope `top_hits` hits of an aggregations response. Wildcard `docvalue_fields` and
 * `stored_fields` entries return those fields in a hit's `fields`. The validated request tells which
 * results are `top_hits` and in which scope they ran; their `_source` already excludes the fields.
 *
 * @param aggregations The `aggregations` of a search response.
 * @param request The validated `aggs` of the search request.
 * @param rules The `_find` rules the request was validated with, if any.
 * @returns A copy without hidden keys in any `top_hits` hit.
 */
export const removeHiddenFieldsFromTopHits = <A>(
  aggregations: A,
  request: Aggregations,
  rules?: FindAggregationRules
): A => {
  const withoutAcl = removeAclFromTopHits(aggregations);
  return rules
    ? (cleanAggregations(withoutAcl, request, 'root', reachesTarget(ruleTargets(rules))) as A)
    : withoutAcl;
};
