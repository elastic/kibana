/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SavedObjectsClientContract } from '@kbn/core/server';
import {
  countUnassignedNotesLinkedToDocument,
  findDocumentsAtUnassignedNotesLimit,
} from './count_unassigned_notes';

describe('countUnassignedNotesLinkedToDocument', () => {
  let mockSavedObjectsClient: jest.Mocked<SavedObjectsClientContract>;

  beforeEach(() => {
    jest.clearAllMocks();
    mockSavedObjectsClient = {
      find: jest.fn().mockReturnValue({ total: 1 }),
    } as unknown as jest.Mocked<SavedObjectsClientContract>;
  });

  it('calls savedObjectsClient.find with correct parameters', async () => {
    const result = await countUnassignedNotesLinkedToDocument(
      mockSavedObjectsClient,
      'test-document-id'
    );

    expect(mockSavedObjectsClient.find.mock.lastCall).toMatchInlineSnapshot(`
      Array [
        Object {
          "filter": Object {
            "arguments": Array [
              Object {
                "isQuoted": false,
                "type": "literal",
                "value": "siem-ui-timeline-note.attributes.eventId",
              },
              Object {
                "isQuoted": false,
                "type": "literal",
                "value": "test-document-id",
              },
            ],
            "function": "is",
            "type": "function",
          },
          "hasReference": Object {
            "id": "",
            "type": "siem-ui-timeline",
          },
          "perPage": 0,
          "type": "siem-ui-timeline-note",
        },
      ]
    `);

    expect(result).toEqual(1);
  });
});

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

  it('skips the query without documents', async () => {
    const find = jest.fn();
    const savedObjectsClient = { find } as unknown as SavedObjectsClientContract;

    expect(await findDocumentsAtUnassignedNotesLimit(savedObjectsClient, [])).toEqual(new Set());
    expect(find).not.toHaveBeenCalled();
  });
});
