/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import { getFlattenedObject } from '@kbn/std';
import type { SignalSource } from '../../types';
import { mergeEsqlResultInSource } from './merge_esql_result_in_source';
import { isReservedMetadataColumn } from './reserved_metadata_columns';
import type { EsqlResultDocument } from './row_to_document';

export interface SyntheticHitsResult {
  hits: Array<estypes.SearchHit<SignalSource>>;
  /** Indices of the rows that came without an `_id` or `_source` metadata value. */
  indicesMissingSource: Set<string>;
}

const isSourceDocument = (value: unknown): value is SignalSource =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * The `fields` map of a hit, the shape the `fields` API returns: every leaf of the document under
 * its dotted path, wrapped in an array, nulls left out. The reason message and the suppression
 * code read this map, so it has to carry the event document as well as the extra columns.
 * Reserved metadata columns (`_source`, `_index_mode`, ...) are left out, as the `fields` API does:
 * the alert wrappers strip them from `_source`, and the missing-fields merge would put back any
 * that this map still carried.
 */
const buildFieldsMap = (
  source: SignalSource,
  extraFields: Record<string, unknown>
): estypes.SearchHit['fields'] => {
  const fields: estypes.SearchHit['fields'] = {};
  for (const [path, value] of Object.entries({ ...getFlattenedObject(source), ...extraFields })) {
    if (value != null && !isReservedMetadataColumn(path.split('.')[0])) {
      fields[path] = Array.isArray(value) ? value : [value];
    }
  }
  return fields;
};

/**
 * Builds the search hits the alert wrappers expect from ES|QL rows: the `_source` metadata cell
 * is the event document, the remaining columns are overlaid on it, and the runtime and alias
 * field columns are handed over through `fields` only, so they merge into the alert the way the
 * `fields` API did (same shape as the KQL rule type).
 */
export const buildSyntheticHits = ({
  results,
  isRuleAggregating,
  fieldColumnNames,
}: {
  results: EsqlResultDocument[];
  isRuleAggregating: boolean;
  fieldColumnNames: ReadonlySet<string>;
}): SyntheticHitsResult => {
  const indicesMissingSource = new Set<string>();

  const hits = results.map((document) => {
    const { _id, _version, _index, _source, ...columns } = document;
    const id = typeof _id === 'string' ? _id : undefined;
    const index = typeof _index === 'string' ? _index : undefined;
    const source = isSourceDocument(_source) ? _source : undefined;

    if (!isRuleAggregating && (id === undefined || source === undefined)) {
      indicesMissingSource.add(index ?? 'unknown index');
    }

    const extraFields: Record<string, unknown> = {};
    const esqlResult: EsqlResultDocument = {};
    for (const [name, value] of Object.entries(columns)) {
      if (fieldColumnNames.has(name)) {
        extraFields[name] = value;
      } else {
        esqlResult[name] = value;
      }
    }

    const mergedSource = mergeEsqlResultInSource(source, esqlResult);
    return {
      _source: mergedSource,
      fields: buildFieldsMap(mergedSource, extraFields),
      _id: id ?? '',
      _index: index ?? '',
      _version: typeof _version === 'number' ? _version : undefined,
    };
  });

  return { hits, indicesMissingSource };
};

export const getMissingSourceWarning = (indices: Iterable<string>): string =>
  `The ES|QL query returned rows without the _id or _source metadata value from: ${[
    ...indices,
  ].join(
    ', '
  )}. Alerts for those events were built from the query columns only and may be missing fields. Keep _id and _source in the query output and make sure _source is enabled in the index mapping.`;
