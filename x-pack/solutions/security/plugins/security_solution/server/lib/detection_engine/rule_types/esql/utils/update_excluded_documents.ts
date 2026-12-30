/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { robustGet } from '../../utils/source_fields_merging/utils/robust_field_access';
import type { ExcludedDocument } from '../types';
import type { EsqlResultDocument } from './row_to_document';

interface TimestampFields {
  aggregatableTimestampField: string;
  primaryTimestamp: string;
  secondaryTimestamp: string | undefined;
}

const asTimestamp = (value: unknown): string | number | undefined => {
  const single = Array.isArray(value) ? value[0] : value;
  return typeof single === 'string' || typeof single === 'number' ? single : undefined;
};

/**
 * The timestamp an excluded document is pruned by in the next execution. The ES|QL column of
 * the timestamp field is preferred (ISO formatted, comparable with the tuple start); the raw
 * `_source` value is the fallback when a KEEP removed the column.
 */
export const getRowTimestamp = (
  row: EsqlResultDocument,
  { aggregatableTimestampField, primaryTimestamp, secondaryTimestamp }: TimestampFields
): string | number | undefined => {
  const source = row._source;
  const candidates = [
    row[aggregatableTimestampField],
    row[primaryTimestamp],
    secondaryTimestamp ? row[secondaryTimestamp] : undefined,
    isSourceObject(source) ? robustGet({ key: primaryTimestamp, document: source }) : undefined,
    isSourceObject(source) && secondaryTimestamp
      ? robustGet({ key: secondaryTimestamp, document: source })
      : undefined,
  ];
  for (const candidate of candidates) {
    const timestamp = asTimestamp(candidate);
    if (timestamp !== undefined) {
      return timestamp;
    }
  }
  return undefined;
};

const isSourceObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

interface IdentifiedRow {
  _id: string;
  _index: string;
  row: EsqlResultDocument;
}

/**
 * Updates the list of excluded documents from the rows of the current page.
 * The last document ID in the multiple results is not excluded to avoid missing alerts in case of mv_expand usage or reaching max_signals limit
 * It is to ensure that in the next page we will be able to catch the rest of expanded values or alerts not created when reached max_signals limit
 */
export const updateExcludedDocuments = ({
  excludedDocuments,
  results,
  isRuleAggregating,
  aggregatableTimestampField,
  primaryTimestamp,
  secondaryTimestamp,
  searchExhausted,
}: {
  excludedDocuments: Record<string, ExcludedDocument[]>;
  results: EsqlResultDocument[];
  isRuleAggregating: boolean;
  searchExhausted: boolean;
} & TimestampFields): void => {
  // aggregating queries do not have event _id, so we will not exclude any documents
  if (isRuleAggregating) {
    return;
  }

  // one entry per (index, id) pair: mv_expand repeats the same document in several rows
  const documents = new Map<string, IdentifiedRow>();
  for (const row of results) {
    const { _id, _index } = row;
    if (typeof _id === 'string' && typeof _index === 'string') {
      const key = `${_index}\u0000${_id}`;
      if (!documents.has(key)) {
        documents.set(key, { _id, _index, row });
      }
    }
  }

  const lastRow = results.at(-1);
  // if a single document is returned (same id, same index across all results), we will exclude it
  const skipLastDocument = documents.size !== 1 && !searchExhausted;

  const isLastDocument = ({ _id, _index }: IdentifiedRow) =>
    lastRow?._id === _id && lastRow?._index === _index;

  for (const document of documents.values()) {
    if (!skipLastDocument || !isLastDocument(document)) {
      const { _id, _index, row } = document;
      if (!excludedDocuments[_index]) {
        excludedDocuments[_index] = [];
      }
      excludedDocuments[_index].push({
        id: _id,
        timestamp: getRowTimestamp(row, {
          aggregatableTimestampField,
          primaryTimestamp,
          secondaryTimestamp,
        }),
      });
    }
  }
};
