/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SavedObjectsClientContract } from '@kbn/core/server';
import { nodeBuilder } from '@kbn/es-query';
import { findDocumentsAtUnassignedNotesLimit } from './count_unassigned_notes';

describe('findDocumentsAtUnassignedNotesLimit', () => {
  it('returns the documents the aggregation reports at the limit', async () => {
    const find = jest.fn().mockResolvedValue({
      total: 0,
      aggregations: { documents: { buckets: [{ key: 'full', doc_count: 100 }] } },
    });
    const savedObjectsClient = { find } as unknown as SavedObjectsClientContract;

    const result = await findDocumentsAtUnassignedNotesLimit(savedObjectsClient, ['ok', 'full']);

    expect(result).toEqual(new Set(['full']));
    expect(find).toHaveBeenCalledWith({
      type: 'siem-ui-timeline-note',
      hasReference: { type: 'siem-ui-timeline', id: '' },
      filter: nodeBuilder.or([
        nodeBuilder.is('siem-ui-timeline-note.attributes.eventId', 'ok'),
        nodeBuilder.is('siem-ui-timeline-note.attributes.eventId', 'full'),
      ]),
      perPage: 0,
      aggs: {
        documents: {
          terms: {
            field: 'siem-ui-timeline-note.attributes.eventId',
            include: ['ok', 'full'],
            size: 2,
            min_doc_count: 100,
          },
        },
      },
    });
  });

  it('filters a single document with a plain match', async () => {
    const find = jest.fn().mockResolvedValue({ total: 0, aggregations: undefined });
    const savedObjectsClient = { find } as unknown as SavedObjectsClientContract;

    expect(await findDocumentsAtUnassignedNotesLimit(savedObjectsClient, ['only'])).toEqual(
      new Set()
    );
    expect(find).toHaveBeenCalledWith(
      expect.objectContaining({
        filter: nodeBuilder.is('siem-ui-timeline-note.attributes.eventId', 'only'),
      })
    );
  });

  it('splits many documents into queries under the boolean clause limit', async () => {
    const documentIds = Array.from({ length: 1200 }, (_, index) => `doc-${index}`);
    const find = jest.fn().mockImplementation(({ aggs }) =>
      Promise.resolve({
        total: 0,
        aggregations: { documents: { buckets: [{ key: aggs.documents.terms.include[0] }] } },
      })
    );
    const savedObjectsClient = { find } as unknown as SavedObjectsClientContract;

    const result = await findDocumentsAtUnassignedNotesLimit(savedObjectsClient, documentIds);

    const calls = find.mock.calls.map(([options]) => options);
    for (const { filter } of calls) {
      const clauses = JSON.stringify(filter).split('siem-ui-timeline-note.attributes.eventId');
      expect(clauses.length - 1).toBeLessThanOrEqual(500);
    }
    const included = calls.flatMap(({ aggs }) => aggs.documents.terms.include);
    expect([...included].sort()).toEqual([...documentIds].sort());
    expect(result).toEqual(new Set(calls.map(({ aggs }) => aggs.documents.terms.include[0])));
    expect(result.size).toBeGreaterThan(1);
  });

  it('skips the query without documents', async () => {
    const find = jest.fn();
    const savedObjectsClient = { find } as unknown as SavedObjectsClientContract;

    expect(await findDocumentsAtUnassignedNotesLimit(savedObjectsClient, [])).toEqual(new Set());
    expect(find).not.toHaveBeenCalled();
  });
});
