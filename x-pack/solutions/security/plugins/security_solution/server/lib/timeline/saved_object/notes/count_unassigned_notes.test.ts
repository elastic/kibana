/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SavedObjectsClientContract } from '@kbn/core/server';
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
