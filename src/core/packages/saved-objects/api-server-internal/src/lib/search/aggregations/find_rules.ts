/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { estypes } from '@elastic/elasticsearch';
import { mapValues, uniq } from 'lodash';
import { ACL_FIELD } from '@kbn/ols';
import { matchesAclField, reachesLeafField, reachesObjectField } from '../../utils';

type Aggregations = Record<string, estypes.AggregationsAggregationContainer>;

/** The rules that `find` adds to the aggregations of `GET /api/saved_objects/_find` calls. */
export interface FindAggregationRules {
  /** Whether the aggregations must not reveal the spaces of multi-space objects. */
  readonly namespaces: boolean;
  /** The `<type>.<attribute>` path of every encrypted attribute of the queried types. */
  readonly encryptedAttributes: readonly string[];
}

/** Whether an aggregation runs on saved object documents (`root`) or on nested documents. */
export type AggregationScope = 'root' | 'nested';

export type FieldMatcher = (pattern: string) => boolean;

/** A field that `top_hits` must not return: the patterns that reach it, and the source filter that leaves it out. */
export interface TopHitsTarget {
  readonly reaches: FieldMatcher;
  readonly sourceExcludes: readonly string[];
}

export const NAMESPACES_FIELD = 'namespaces';

const MAX_NAMESPACES_INCLUDE = 10_000;

const ACL_TARGET: TopHitsTarget = {
  reaches: matchesAclField,
  sourceExcludes: [ACL_FIELD, `${ACL_FIELD}.*`],
};

const NAMESPACES_TARGET: TopHitsTarget = {
  reaches: (pattern) => reachesLeafField(pattern, NAMESPACES_FIELD),
  sourceExcludes: [NAMESPACES_FIELD],
};

const encryptedAttributeTarget = (path: string): TopHitsTarget => ({
  reaches: (pattern) => reachesObjectField(pattern, path),
  sourceExcludes: [path, `${path}.*`],
});

/** The fields that the `_find` rules hide from the root-scope hits of `top_hits`. */
export const ruleTargets = ({
  namespaces,
  encryptedAttributes,
}: FindAggregationRules): TopHitsTarget[] => [
  ...(namespaces ? [NAMESPACES_TARGET] : []),
  ...encryptedAttributes.map(encryptedAttributeTarget),
];

/** The fields that a `top_hits` running in `scope` must not return. The ACL is hidden at any depth. */
export const topHitsTargets = (
  scope: AggregationScope,
  rules?: FindAggregationRules
): TopHitsTarget[] => [ACL_TARGET, ...(rules && scope === 'root' ? ruleTargets(rules) : [])];

export const reachesTarget =
  (targets: readonly TopHitsTarget[]): FieldMatcher =>
  (pattern) =>
    targets.some(({ reaches }) => reaches(pattern));

/** The scope that the sub-aggregations of a container run in. */
export const childScope = (
  container: estypes.AggregationsAggregationContainer,
  scope: AggregationScope
): AggregationScope => {
  if (container.nested) {
    return 'nested';
  }
  if (container.reverse_nested) {
    return container.reverse_nested.path ? 'nested' : 'root';
  }
  return scope;
};

/**
 * The sub-aggregations of a container, under `aggs` or `aggregations`. Elasticsearch refuses a
 * container that sets both.
 */
export const subAggregations = (
  container: estypes.AggregationsAggregationContainer
): Aggregations => ({ ...container.aggregations, ...container.aggs });

const isNamespacesTerms = (
  container: estypes.AggregationsAggregationContainer,
  scope: AggregationScope
) => scope === 'root' && container.terms?.field === NAMESPACES_FIELD;

/** Checks whether a validated request has a `terms` aggregation on `namespaces` at root scope. */
export const hasRootNamespacesTerms = (
  aggregations: Aggregations,
  scope: AggregationScope = 'root'
): boolean =>
  Object.values(aggregations).some(
    (container) =>
      isNamespacesTerms(container, scope) ||
      hasRootNamespacesTerms(subAggregations(container), childScope(container, scope))
  );

/** A caller's `include` list keeps only the given spaces; without one, the spaces are the list. */
const scopeInclude = (
  include: estypes.AggregationsTermsInclude | undefined,
  spaces: readonly string[]
): string[] => {
  const authorized = new Set(spaces);
  const scoped = uniq(
    Array.isArray(include) ? include.filter((space) => authorized.has(space)) : spaces
  );
  if (scoped.length > MAX_NAMESPACES_INCLUDE) {
    throw new Error(
      `a terms aggregation on ${NAMESPACES_FIELD} can include at most ${MAX_NAMESPACES_INCLUDE} spaces`
    );
  }
  // An empty `include` would not filter anything, and no space ID or `*` is empty.
  return scoped.length > 0 ? scoped : [''];
};

/**
 * Limits every root-scope `terms` aggregation on `namespaces` to the given spaces before
 * Elasticsearch collects buckets, so neither the buckets nor their counts and order can show other spaces.
 */
export const scopeNamespacesTerms = (
  aggregations: Aggregations,
  spaces: readonly string[],
  scope: AggregationScope = 'root'
): Aggregations =>
  mapValues(aggregations, (container) => {
    const { terms, aggs, aggregations: nestedAggregations } = container;
    const inner = childScope(container, scope);
    const scoped = {
      ...container,
      ...(aggs && { aggs: scopeNamespacesTerms(aggs, spaces, inner) }),
      ...(nestedAggregations && {
        aggregations: scopeNamespacesTerms(nestedAggregations, spaces, inner),
      }),
    };
    return terms && isNamespacesTerms(container, scope)
      ? ({
          ...scoped,
          terms: { ...terms, include: scopeInclude(terms.include, spaces) },
        } as estypes.AggregationsAggregationContainer)
      : scoped;
  });
