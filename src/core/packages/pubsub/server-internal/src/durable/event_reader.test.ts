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
import { createEventReader, MAX_READ_PAGE_SIZE } from './event_reader';
import type { EventDocument } from './events_index';

const searchResponse = (
  hits: Array<estypes.SearchHit<EventDocument>>
): estypes.SearchResponse<EventDocument> => ({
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

describe('createEventReader', () => {
  it('returns the events of the page, in the order of the index', async () => {
    const client = elasticsearchClientMock.createElasticsearchClient();
    client.fleet.search.mockResolvedValue(searchResponse([storedHit(3), storedHit(5)]));

    const result = await createEventReader(client).read({ topic: 'orders', after: 2, upTo: 9 })();

    expect(result).toEqual({
      type: 'events',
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

    const result = await createEventReader(client).read({
      topic: 'orders',
      after: 2,
      upTo: 9,
      size: 2,
    })();

    expect(result).toEqual(expect.objectContaining({ type: 'events', nextAfter: 5 }));
  });

  it('continues from the checkpoint when the topic has no event up to it', async () => {
    const client = elasticsearchClientMock.createElasticsearchClient();
    client.fleet.search.mockResolvedValue(searchResponse([]));

    const result = await createEventReader(client).read({ topic: 'orders', after: 2, upTo: 9 })();

    expect(result).toEqual({ type: 'events', events: [], nextAfter: 9 });
  });

  it.each([
    [4, 4],
    [7, 4],
  ])('rejects a read after %s up to %s without searching', async (after, upTo) => {
    const client = elasticsearchClientMock.createElasticsearchClient();

    await expect(
      createEventReader(client).read({ topic: 'orders', after, upTo })()
    ).rejects.toThrow('A read needs after below upTo');
    expect(client.fleet.search).not.toHaveBeenCalled();
  });

  it('reads up to the checkpoint only, once it is visible to search, waiting a bounded time', async () => {
    const client = elasticsearchClientMock.createElasticsearchClient();
    client.fleet.search.mockResolvedValue(searchResponse([]));

    await createEventReader(client).read({ topic: 'orders', after: 2, upTo: 9 })();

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

    await createEventReader(client).read({ topic: 'orders', after: 2, upTo: 9 })(signal);

    expect(client.fleet.search).toHaveBeenCalledWith(expect.anything(), { signal });
  });

  it.each([
    [
      'a transient error as retryable',
      new esErrors.ConnectionError(
        'connect ECONNREFUSED',
        elasticsearchClientMock.createApiResponse()
      ),
      { type: 'retryable_error', error: expect.any(esErrors.ConnectionError) },
    ],
    [
      'a missing events index',
      new esErrors.ResponseError(
        elasticsearchClientMock.createApiResponse({
          statusCode: 404,
          body: { error: { type: 'index_not_found_exception' } },
        })
      ),
      { type: 'index_not_found' },
    ],
  ])('reports %s', async (_, error, expected) => {
    const client = elasticsearchClientMock.createElasticsearchClient();
    client.fleet.search.mockRejectedValue(error);

    await expect(
      createEventReader(client).read({ topic: 'orders', after: 2, upTo: 9 })()
    ).resolves.toEqual(expected);
  });

  it('throws an error a machine is not expected to handle', async () => {
    const client = elasticsearchClientMock.createElasticsearchClient();
    client.fleet.search.mockRejectedValue(
      new esErrors.ResponseError(elasticsearchClientMock.createApiResponse({ statusCode: 400 }))
    );

    await expect(
      createEventReader(client).read({ topic: 'orders', after: 2, upTo: 9 })()
    ).rejects.toThrow(esErrors.ResponseError);
  });

  it.each([
    [-2, 4],
    [Number.NaN, 4],
    [1, 2.5],
  ])('rejects the positions after %s and upTo %s', async (after, upTo) => {
    const client = elasticsearchClientMock.createElasticsearchClient();

    await expect(
      createEventReader(client).read({ topic: 'orders', after, upTo })()
    ).rejects.toThrow('Positions must be integers');
  });

  it.each([0, -1, 1.5, MAX_READ_PAGE_SIZE + 1])('rejects a page size of %s', async (size) => {
    const client = elasticsearchClientMock.createElasticsearchClient();

    await expect(
      createEventReader(client).read({ topic: 'orders', after: -1, upTo: 4, size })()
    ).rejects.toThrow(`Page size must be an integer between 1 and ${MAX_READ_PAGE_SIZE}`);
  });

  // Source is enabled on the index and the search asks for sequence numbers, so a hit is not
  // expected to lack either. If one does, the read rejects and returns no position: the caller
  // stays on the same `after` and retries the page. Skipping the hit would move it past an event.
  it('fails rather than skip an event it cannot read', async () => {
    const client = elasticsearchClientMock.createElasticsearchClient();
    const { _source: _ignored, ...withoutSource } = storedHit(3);
    client.fleet.search.mockResolvedValue(searchResponse([storedHit(2), withoutSource]));

    await expect(
      createEventReader(client).read({ topic: 'orders', after: -1, upTo: 4 })()
    ).rejects.toThrow('has no source or sequence number');
  });
});
