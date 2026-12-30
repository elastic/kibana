/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { get } from 'lodash';
import { set } from '@kbn/safer-lodash-set';
import { flattenObject, unflattenObject } from '@kbn/object-utils';

/**
 * Fields requested through the fields API on findings searches. In `logsdb_columnar` index mode
 * `_source` omits constant_keyword values such as `data_stream.dataset`. Only add single-valued
 * fields: `normalizeFindingHit` unwraps one-element arrays from the fields response.
 */
export const FINDINGS_CONSTANT_FIELDS = ['data_stream.*'];

interface FindingHit<TSource> {
  _source?: TSource;
  fields?: Record<string, unknown>;
}

/** Expands the dotted keys of a flat `_source` (`logsdb_columnar` index mode) into nested objects. */
export const normalizeFindingSource = <TSource extends object>(source: TSource): TSource =>
  unflattenObject(flattenObject(source)) as TSource;

/**
 * Returns the hit with a nested `_source`, whether the index stores it nested (standard index mode)
 * or flat (`logsdb_columnar`), filling in the values `_source` omits from the fields response.
 */
export const normalizeFindingHit = <TSource extends object, THit extends FindingHit<TSource>>(
  hit: THit
): THit => {
  if (!hit._source) return hit;

  const source = normalizeFindingSource(hit._source);
  for (const [field, value] of Object.entries(hit.fields ?? {})) {
    if (get(source, field) === undefined) {
      set(source, field, Array.isArray(value) && value.length === 1 ? value[0] : value);
    }
  }

  return { ...hit, _source: source };
};
