/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { isPlainObject, castArray } from 'lodash';
import {
  reachesTarget,
  topHitsTargets,
  type AggregationScope,
  type FindAggregationRules,
} from './find_rules';

interface TopHitsContext {
  readonly currentPath: string[];
  readonly scope: AggregationScope;
  readonly rules?: FindAggregationRules;
}

/**
 * Keeps hidden fields out of the documents that a `top_hits` aggregation returns: the stored ACL,
 * and with the `_find` rules, the root-scope fields of `topHitsTargets`. Whenever the request fetches
 * `_source`, its source filter excludes them. Elasticsearch fetches no `_source` for a request that
 * sets `stored_fields` without `_source`, so that request stays as it is, unless `stored_fields`
 * names `_source`: then Elasticsearch fetches it whatever `_source` says, so the excludes are always
 * added. A sort on a hidden field is refused, because the order of the hits would show its values.
 * `docvalue_fields`, `stored_fields`, and `highlight.fields` entries that name one are refused too.
 * Patterns such as `*` stay accepted, as before, and `find` removes the values they return (see
 * `removeHiddenFieldsFromTopHits`). The `_find` rules also refuse `highlight`, which takes its own
 * queries, and when they hide `namespaces`, any `explain` but `false`, which can print the values a
 * query matched. The schema and Elasticsearch both accept `explain` as the string `"true"`.
 */
export const hideFromTopHits = (
  topHits: Record<string, any>,
  { currentPath, scope, rules }: TopHitsContext
): Record<string, any> => {
  const path = currentPath.join('.');
  rejectUnsupportedOptions(topHits, path, rules);

  const targets = topHitsTargets(scope, rules);
  const isHidden = reachesTarget(targets);
  const hiddenField =
    sortFieldNames(topHits.sort).find(isHidden) ??
    [
      ...fieldNames(topHits.docvalue_fields),
      ...fieldNames(topHits.stored_fields),
      ...highlightFieldNames(topHits.highlight),
    ].find((name) => !name.includes('*') && isHidden(name));
  if (hiddenField !== undefined) {
    throw new Error(`[${path}] Invalid attribute path: ${hiddenField}`);
  }

  const { _source: source } = topHits;
  const storedFieldsFetchSource = fieldNames(topHits.stored_fields).includes('_source');
  if (
    !storedFieldsFetchSource &&
    (source === false || (source === undefined && topHits.stored_fields !== undefined))
  ) {
    return topHits;
  }
  return {
    ...topHits,
    _source: {
      ...(typeof source === 'boolean' || source === undefined
        ? {}
        : { includes: castArray(source) }),
      excludes: targets.flatMap(({ sourceExcludes }) => sourceExcludes),
    },
  };
};

const rejectUnsupportedOptions = (
  topHits: Record<string, any>,
  path: string,
  rules?: FindAggregationRules
) => {
  if (rules && 'highlight' in topHits) {
    throw new Error(`[${path}] highlight is not supported`);
  }
  if (rules?.namespaces && topHits.explain !== undefined && topHits.explain !== false) {
    throw new Error(`[${path}] explain is not supported`);
  }
};

/** The strings of a field option: one field, or a list of fields. */
const fieldNames = (fields: unknown): string[] =>
  castArray(fields ?? []).filter((field): field is string => typeof field === 'string');

/** The field names of a `sort` option: a field, an object keyed by field, or a list of either. */
const sortFieldNames = (sort: unknown): string[] =>
  castArray(sort ?? []).flatMap((entry) =>
    isPlainObject(entry) ? Object.keys(entry as object) : fieldNames(entry)
  );

/** The field names of a `highlight` option: `fields` is keyed by field, or lists such objects. */
const highlightFieldNames = (highlight: unknown): string[] =>
  isPlainObject(highlight)
    ? castArray((highlight as Record<string, unknown>).fields ?? []).flatMap((entry) =>
        isPlainObject(entry) ? Object.keys(entry as object) : fieldNames(entry)
      )
    : [];
