/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { estypes } from '@elastic/elasticsearch';
import { errors as esErrors } from '@elastic/elasticsearch';
import { elasticsearchClientMock } from '@kbn/core-elasticsearch-client-server-mocks';
import { MAX_READ_PAGE_SIZE, readEvents } from './event_reader';
import type { EventDocument } from './events_index';

const searchResponse = (
  hits: Array<estypes.SearchHit<Partial<EventDocument>>>
): estypes.SearchResponse<Partial<EventDocument>> => ({
  took: 1,
  timed_out: false,
  _shards: { total: 1, successful: 1, failed: 0 },
  hits: { hits },
});

const storedHit = (seqNo: number): estypes.SearchHit<EventDocument> => ({
  _index: '.kibana_event_bus_events',
  _id: `doc-${seqNo}`,
  _seq_no: seqNo,
  _primary_term: 1,
  _source: {
    schema_version: 1,
    event_id: `event-${seqNo}`,
    topic: 'orders',
    publisher: 'plugin',
    accepted_at: '2026-12-01T00:00:00.000Z',
    data: '{}',
  },
});

describe('readEvents', () => {
  it('returns the events of the page, in the order of the index', async () => {
    const client = elasticsearchClientMock.createElasticsearchClient();
    client.fleet.search.mockResolvedValue(searchResponse([storedHit(3), storedHit(5)]));

    const result = await readEvents(client, { topic: 'orders', after: 2, upTo: 9 });

    expect(result).toEqual({
      events: [
        expect.objectContaining({ seqNo: 3, id: 'event-3', topic: 'orders' }),
        expect.objectContaining({ seqNo: 5, id: 'event-5', topic: 'orders' }),
      ],
      nextAfter: 9,
    });
  });

  it('continues from the last event when the page is full', async () => {
    const client = elasticsearchClientMock.createElasticsearchClient();
    client.fleet.search.mockResolvedValue(searchResponse([storedHit(3), storedHit(5)]));

    const result = await readEvents(client, { topic: 'orders', after: 2, upTo: 9, size: 2 });

    expect(result.nextAfter).toBe(5);
  });

  it('continues from the checkpoint when the topic has no event up to it', async () => {
    const client = elasticsearchClientMock.createElasticsearchClient();
    client.fleet.search.mockResolvedValue(searchResponse([]));

    const result = await readEvents(client, { topic: 'orders', after: 2, upTo: 9 });

    expect(result).toEqual({ events: [], nextAfter: 9 });
  });

  it.each([
    [4, 4],
    [7, 4],
  ])('rejects a read after %s up to %s without searching', async (after, upTo) => {
    const client = elasticsearchClientMock.createElasticsearchClient();

    await expect(readEvents(client, { topic: 'orders', after, upTo })).rejects.toThrow(
      'A read needs after below upTo'
    );
    expect(client.fleet.search).not.toHaveBeenCalled();
  });

  it('reads up to the checkpoint only, once it is visible to search, waiting a bounded time', async () => {
    const client = elasticsearchClientMock.createElasticsearchClient();
    client.fleet.search.mockResolvedValue(searchResponse([]));

    await readEvents(client, { topic: 'orders', after: 2, upTo: 9 });

    expect(client.fleet.search).toHaveBeenCalledWith(
      expect.objectContaining({
        wait_for_checkpoints: [9],
        querystring: { wait_for_checkpoints_timeout: '10s' },
        allow_partial_search_results: false,
        query: {
          bool: {
            filter: [{ term: { topic: 'orders' } }, { range: { _seq_no: { gt: 2, lte: 9 } } }],
          },
        },
        sort: [{ _seq_no: 'asc' }],
      }),
      expect.anything()
    );
  });

  it('passes the signal on to the search', async () => {
    const client = elasticsearchClientMock.createElasticsearchClient();
    client.fleet.search.mockResolvedValue(searchResponse([]));
    const { signal } = new AbortController();

    await readEvents(client, { topic: 'orders', after: 2, upTo: 9 }, signal);

    expect(client.fleet.search).toHaveBeenCalledWith(expect.anything(), { signal });
  });

  it('throws Elasticsearch errors, for the caller to handle', async () => {
    const client = elasticsearchClientMock.createElasticsearchClient();
    client.fleet.search.mockRejectedValue(
      new esErrors.ConnectionError(
        'connect ECONNREFUSED',
        elasticsearchClientMock.createApiResponse()
      )
    );

    await expect(readEvents(client, { topic: 'orders', after: 2, upTo: 9 })).rejects.toThrow(
      esErrors.ConnectionError
    );
  });

  it.each([
    [-2, 4],
    [Number.NaN, 4],
    [1, 2.5],
  ])('rejects the positions after %s and upTo %s', async (after, upTo) => {
    const client = elasticsearchClientMock.createElasticsearchClient();

    await expect(readEvents(client, { topic: 'orders', after, upTo })).rejects.toThrow(
      'Positions must be integers'
    );
  });

  it.each([0, -1, 1.5, MAX_READ_PAGE_SIZE + 1])('rejects a page size of %s', async (size) => {
    const client = elasticsearchClientMock.createElasticsearchClient();

    await expect(readEvents(client, { topic: 'orders', after: -1, upTo: 4, size })).rejects.toThrow(
      `Page size must be an integer between 1 and ${MAX_READ_PAGE_SIZE}`
    );
  });

  // The search asks for sequence numbers, so a hit is not expected to lack one. Without it, the
  // caller could not move past the hit, so the read fails and the caller retries the page.
  it('fails on a document without a sequence number', async () => {
    const client = elasticsearchClientMock.createElasticsearchClient();
    const { _seq_no: _ignored, ...withoutSeqNo } = storedHit(3);
    client.fleet.search.mockResolvedValue(searchResponse([storedHit(2), withoutSeqNo]));

    await expect(readEvents(client, { topic: 'orders', after: -1, upTo: 4 })).rejects.toThrow(
      'has no sequence number'
    );
  });

  const readOne = async (hit: estypes.SearchHit<Partial<EventDocument>>) => {
    const client = elasticsearchClientMock.createElasticsearchClient();
    client.fleet.search.mockResolvedValue(searchResponse([hit]));
    const { events } = await readEvents(client, { topic: 'orders', after: 2, upTo: 9 });
    return events;
  };

  it('returns a document without source as unreadable, in its place', async () => {
    const { _source: _ignored, ...withoutSource } = storedHit(3);

    await expect(readOne(withoutSource)).resolves.toEqual([
      { type: 'unreadable', seqNo: 3, documentId: 'doc-3', reason: 'it has no source' },
    ]);
  });

  it.each<[string, Partial<EventDocument>]>([
    ['a missing event id', { event_id: undefined }],
    ['missing data', { data: undefined }],
    ['a missing schema version', { schema_version: undefined }],
    ['a schema version of 0', { schema_version: 0 }],
  ])('returns a document with %s as unreadable', async (_case, override) => {
    const hit = storedHit(3);

    await expect(readOne({ ...hit, _source: { ...hit._source, ...override } })).resolves.toEqual([
      expect.objectContaining({ type: 'unreadable', seqNo: 3, documentId: 'doc-3' }),
    ]);
  });

  it('returns a document from a newer version as such, whatever its fields', async () => {
    await expect(
      readOne({ ...storedHit(3), _source: { schema_version: 2, topic: 'orders' } })
    ).resolves.toEqual([
      { type: 'newer_version', seqNo: 3, documentId: 'doc-3', schemaVersion: 2 },
    ]);
  });
});
