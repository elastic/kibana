/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getRowTimestamp, updateExcludedDocuments } from './update_excluded_documents';
import type { EsqlResultDocument } from './row_to_document';

const timestampFields = {
  aggregatableTimestampField: '@timestamp',
  primaryTimestamp: '@timestamp',
  secondaryTimestamp: undefined,
};

const row = (id: string, index = 'auditbeat', timestamp = '2025-04-28T10:00:00Z') => ({
  _id: id,
  _index: index,
  _version: 1,
  _source: { '@timestamp': timestamp },
  '@timestamp': timestamp,
});

const results: EsqlResultDocument[] = [row('id1'), row('id2'), row('id3')];

const previousExcluded = () => ({
  auditbeat: [
    { id: 'prev-id-0', timestamp: '2025-04-28T09:00:00Z' },
    { id: 'prev-id-1', timestamp: '2025-04-28T09:30:00Z' },
    { id: 'prev-id-2', timestamp: '2025-04-28T09:45:00Z' },
  ],
});

describe('updateExcludedDocuments', () => {
  it('should return unchanged excludedDocuments if query is aggregating', () => {
    const excludedDocuments = previousExcluded();

    updateExcludedDocuments({
      excludedDocuments,
      results,
      isRuleAggregating: true,
      searchExhausted: false,
      ...timestampFields,
    });

    expect(excludedDocuments).toEqual(previousExcluded());
  });

  it('should add all document ids except the last one when the search is not exhausted', () => {
    const excludedDocuments = previousExcluded();

    updateExcludedDocuments({
      excludedDocuments,
      results,
      isRuleAggregating: false,
      searchExhausted: false,
      ...timestampFields,
    });

    expect(excludedDocuments).toEqual({
      auditbeat: [
        ...previousExcluded().auditbeat,
        { id: 'id1', timestamp: '2025-04-28T10:00:00Z' },
        { id: 'id2', timestamp: '2025-04-28T10:00:00Z' },
      ],
    });
  });

  it('should add all document ids when the search is exhausted', () => {
    const excludedDocuments = {};

    updateExcludedDocuments({
      excludedDocuments,
      results,
      isRuleAggregating: false,
      searchExhausted: true,
      ...timestampFields,
    });

    expect(excludedDocuments).toEqual({
      auditbeat: [
        { id: 'id1', timestamp: '2025-04-28T10:00:00Z' },
        { id: 'id2', timestamp: '2025-04-28T10:00:00Z' },
        { id: 'id3', timestamp: '2025-04-28T10:00:00Z' },
      ],
    });
  });

  it('should exclude the only document of a page, also when mv_expand repeats it in every row', () => {
    const excludedDocuments = {};

    updateExcludedDocuments({
      excludedDocuments,
      results: [row('id1'), row('id1'), row('id1')],
      isRuleAggregating: false,
      searchExhausted: false,
      ...timestampFields,
    });

    expect(excludedDocuments).toEqual({
      auditbeat: [{ id: 'id1', timestamp: '2025-04-28T10:00:00Z' }],
    });
  });

  it('should skip the last document when the same id comes from two indices', () => {
    const excludedDocuments = {};

    updateExcludedDocuments({
      excludedDocuments,
      results: [row('id1', 'auditbeat'), row('id1', 'packetbeat')],
      isRuleAggregating: false,
      searchExhausted: false,
      ...timestampFields,
    });

    expect(excludedDocuments).toEqual({
      auditbeat: [{ id: 'id1', timestamp: '2025-04-28T10:00:00Z' }],
    });
  });

  it('should not skip any document with the same id from two indices if results are exhausted', () => {
    const excludedDocuments = {};

    updateExcludedDocuments({
      excludedDocuments,
      results: [row('id1', 'auditbeat'), row('id1', 'packetbeat')],
      isRuleAggregating: false,
      searchExhausted: true,
      ...timestampFields,
    });

    expect(excludedDocuments).toEqual({
      auditbeat: [{ id: 'id1', timestamp: '2025-04-28T10:00:00Z' }],
      packetbeat: [{ id: 'id1', timestamp: '2025-04-28T10:00:00Z' }],
    });
  });

  it('should skip rows without _id or _index metadata', () => {
    const excludedDocuments = {};

    updateExcludedDocuments({
      excludedDocuments,
      results: [{ 'host.name': 'a' }, { _id: 'no-index' }, row('id1'), row('id2')],
      isRuleAggregating: false,
      searchExhausted: true,
      ...timestampFields,
    });

    expect(excludedDocuments).toEqual({
      auditbeat: [
        { id: 'id1', timestamp: '2025-04-28T10:00:00Z' },
        { id: 'id2', timestamp: '2025-04-28T10:00:00Z' },
      ],
    });
  });

  it('should use the timestamp override column as timestamp', () => {
    const excludedDocuments = {};

    updateExcludedDocuments({
      excludedDocuments,
      results: [
        { ...row('id1'), 'event.ingested': '2025-04-28T11:11:11.000Z' },
        { ...row('id2'), 'event.ingested': '2025-04-28T11:12:12.000Z' },
      ],
      isRuleAggregating: false,
      searchExhausted: true,
      aggregatableTimestampField: 'kibana.combined_timestamp',
      primaryTimestamp: 'event.ingested',
      secondaryTimestamp: '@timestamp',
    });

    expect(excludedDocuments).toEqual({
      auditbeat: [
        { id: 'id1', timestamp: '2025-04-28T11:11:11.000Z' },
        { id: 'id2', timestamp: '2025-04-28T11:12:12.000Z' },
      ],
    });
  });
});

describe('getRowTimestamp', () => {
  it('prefers the aggregatable timestamp column', () => {
    expect(
      getRowTimestamp(
        { '@timestamp': '2025-01-01T00:00:00.000Z', _source: { '@timestamp': 'raw' } },
        timestampFields
      )
    ).toBe('2025-01-01T00:00:00.000Z');
  });

  it('falls back to the secondary timestamp column', () => {
    expect(
      getRowTimestamp(
        { '@timestamp': '2025-01-01T00:00:00.000Z' },
        {
          aggregatableTimestampField: 'kibana.combined_timestamp',
          primaryTimestamp: 'event.ingested',
          secondaryTimestamp: '@timestamp',
        }
      )
    ).toBe('2025-01-01T00:00:00.000Z');
  });

  it('falls back to the _source value when a KEEP removed the timestamp column', () => {
    expect(
      getRowTimestamp(
        { _source: { event: { ingested: '2025-01-01T00:00:00Z' }, '@timestamp': 'other' } },
        {
          aggregatableTimestampField: 'kibana.combined_timestamp',
          primaryTimestamp: 'event.ingested',
          secondaryTimestamp: '@timestamp',
        }
      )
    ).toBe('2025-01-01T00:00:00Z');
  });

  it('takes the first value of a multi-valued column and ignores objects', () => {
    expect(
      getRowTimestamp({ '@timestamp': ['2025-01-01T00:00:00.000Z', 'x'] }, timestampFields)
    ).toBe('2025-01-01T00:00:00.000Z');
    expect(getRowTimestamp({ '@timestamp': { not: 'a date' } }, timestampFields)).toBeUndefined();
    expect(getRowTimestamp({}, timestampFields)).toBeUndefined();
  });
});
