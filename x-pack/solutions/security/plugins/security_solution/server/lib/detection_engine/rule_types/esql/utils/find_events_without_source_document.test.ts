/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  findEventsWithoutSourceDocument,
  getSourceDocumentsNotFoundWarnings,
} from './find_events_without_source_document';
import type { FetchedDocument, FetchSourceDocumentsResult } from '../fetch_source_documents';
import * as i18n from '../../translations';

const fetchedDocument: FetchedDocument = {
  fields: { '@timestamp': ['2025-04-28T10:00:00Z'] },
  _source: { '@timestamp': '2025-04-28T10:00:00Z' },
  _index: 'auditbeat',
  _id: 'id1',
  _version: 1,
};

const completeSearch: FetchSourceDocumentsResult = {
  documents: { id1: [fetchedDocument] },
  timedOut: false,
  searchErrors: [],
  searchWarnings: [],
};

const partialSearch: FetchSourceDocumentsResult = {
  ...completeSearch,
  timedOut: true,
  searchErrors: ['shard failure'],
  searchWarnings: ['cluster warning'],
};

describe('findEventsWithoutSourceDocument', () => {
  it('returns a placeholder document without a timestamp for each _id without a source document', () => {
    const result = findEventsWithoutSourceDocument({
      results: [
        { _id: 'id1', _index: 'auditbeat' },
        { _id: 'id2', _index: 'auditbeat' },
        { _id: 'id2', _index: 'auditbeat' },
        { _id: 'id3' },
        { host: 'no-id' },
      ],
      sourceSearch: completeSearch,
      isRuleAggregating: false,
    });

    expect(result).toEqual({
      eventIds: ['id2', 'id3'],
      placeholderDocuments: {
        id2: [
          {
            _id: 'id2',
            _index: 'auditbeat',
            fields: undefined,
            _source: undefined,
            _version: undefined,
          },
        ],
        id3: [
          { _id: 'id3', _index: '', fields: undefined, _source: undefined, _version: undefined },
        ],
      },
      warningMessages: [],
    });
  });

  it('returns the search warnings when the partial search left an event without a source document', () => {
    const { warningMessages } = findEventsWithoutSourceDocument({
      results: [{ _id: 'id2', _index: 'auditbeat' }],
      sourceSearch: partialSearch,
      isRuleAggregating: false,
    });

    expect(warningMessages).toEqual([
      i18n.ESQL_SOURCE_DOCUMENTS_SHARD_FAILURE_MESSAGE('shard failure'),
      i18n.ESQL_SOURCE_DOCUMENTS_TIMED_OUT_MESSAGE,
      'cluster warning',
    ]);
  });

  it('returns no warning when the partial search found every source document', () => {
    const result = findEventsWithoutSourceDocument({
      results: [{ _id: 'id1', _index: 'auditbeat' }],
      sourceSearch: partialSearch,
      isRuleAggregating: false,
    });

    expect(result).toEqual({ eventIds: [], placeholderDocuments: {}, warningMessages: [] });
  });

  it('returns nothing for an aggregating rule, which does not search for source documents', () => {
    const result = findEventsWithoutSourceDocument({
      results: [{ _id: 'id2', _index: 'auditbeat' }],
      sourceSearch: partialSearch,
      isRuleAggregating: true,
    });

    expect(result).toEqual({ eventIds: [], placeholderDocuments: {}, warningMessages: [] });
  });
});

describe('getSourceDocumentsNotFoundWarnings', () => {
  it('returns no warning without event ids', () => {
    expect(getSourceDocumentsNotFoundWarnings(new Set(), 100)).toEqual([]);
  });

  it('returns the full count and lists at most maxSignals event ids', () => {
    expect(getSourceDocumentsNotFoundWarnings(new Set(['id1', 'id2', 'id3']), 2)).toEqual([
      i18n.ESQL_SOURCE_DOCUMENTS_NOT_FOUND_MESSAGE(3, 'id1, id2'),
    ]);
  });
});
