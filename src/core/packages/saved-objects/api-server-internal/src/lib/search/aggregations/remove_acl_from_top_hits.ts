/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { estypes } from '@elastic/elasticsearch';
import { isPlainObject } from 'lodash';
import {
  reachesTarget,
  topHitsTargets,
  type FieldMatcher,
  type FindAggregationRules,
} from './find_rules';

type Hit = Record<string, unknown> & {
  fields?: Record<string, unknown>;
  highlight?: Record<string, unknown>;
};

interface TopHitsResult {
  hits: Record<string, unknown> & { hits: Hit[] };
}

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
 * Removes the stored ACL, and with the `_find` rules, the fields they hide, from the hits of every
 * `top_hits` result in an aggregations response. `docvalue_fields` and `highlight` accept field
 * patterns, so a pattern such as `*` returns those values in a hit's `fields` or `highlight`. A
 * `top_hits` can sit under any bucket aggregation, so this walks the whole response and cleans
 * every object shaped like a `top_hits` result. The source of each hit already excludes the fields.
 *
 * @param aggregations The `aggregations` of a search response.
 * @param rules The `_find` rules the request was validated with, if any.
 * @returns A copy without hidden keys in any `top_hits` hit.
 */
export const removeHiddenFieldsFromTopHits = <A>(
  aggregations: A,
  rules?: FindAggregationRules
): A => {
  const removeFields = removeFieldsFromHit(reachesTarget(topHitsTargets(rules)));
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
      return { ...object, hits: { ...object.hits, hits: object.hits.hits.map(removeFields) } };
    }
    return Object.fromEntries(Object.entries(object).map(([key, value]) => [key, visit(value)]));
  };
  return visit(aggregations) as A;
};
