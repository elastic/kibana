/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { errors } from '@elastic/elasticsearch';
import type { BulkResponse, SearchResponse } from '@elastic/elasticsearch/lib/api/types';
import { elasticsearchServiceMock } from '@kbn/core/server/mocks';
import { elasticsearchClientMock } from '@kbn/core-elasticsearch-client-server-mocks';
import { MAX_SESSION_MEMORY_FORGET_IDS } from '@kbn/context-engine-common';
import { MAX_RECALL_SESSION_IDS, MAX_SESSION_MEMORY_SEARCH_SIZE } from '../../common/constants';
import { SESSION_MEMORY_DATA_STREAM } from './data_streams';
import { createSessionMemoryService } from './service';
import type { StoredSessionMemory } from './types';

const NOW = new Date('2026-11-09T10:00:00.000Z');
const scope = { space: 'default', userId: 'jdoe' };

const bulkResponse = (items: BulkResponse['items'] = []): BulkResponse => ({
  errors: items.some((item) => item.create?.error),
  took: 1,
  items,
});

const searchResponse = (sources: StoredSessionMemory[]): SearchResponse<StoredSessionMemory> => ({
  took: 1,
  timed_out: false,
  _shards: { total: 1, successful: 1, failed: 0 },
  hits: {
    hits: sources.map((_source, index) => ({ _index: '.ds-memory', _id: `doc-${index}`, _source })),
  },
});

const storedMemory: StoredSessionMemory = {
  '@timestamp': '2026-11-09T09:00:00.000Z',
  id: 'memory-1',
  space: 'default',
  session_id: 'session-1',
  user_id: 'jdoe',
  ai_index_id: ['ops-memory'],
  content: 'checkout-service latency comes from the connection pool limit',
  attributes: { incident: 'INC-4211' },
};

const forgottenMemory: StoredSessionMemory = {
  '@timestamp': '2026-11-09T09:30:00.000Z',
  id: 'memory-2',
  space: 'default',
  session_id: 'session-1',
  user_id: 'jdoe',
  ai_index_id: ['ops-memory'],
  deleted_at: '2026-11-09T09:30:00.000Z',
};

describe('createSessionMemoryService', () => {
  const esClient = elasticsearchServiceMock.createElasticsearchClient();
  const service = createSessionMemoryService(esClient);

  beforeAll(() => {
    jest.useFakeTimers({ now: NOW });
  });

  afterAll(() => {
    jest.useRealTimers();
  });

  beforeEach(() => {
    jest.resetAllMocks();
    esClient.bulk.mockResolvedValue(bulkResponse());
  });

  describe('remember', () => {
    it('writes a new memory under a generated id, in the caller scope', async () => {
      const result = await service.remember(scope, {
        sessionId: 'session-1',
        content: 'checkout-service latency comes from the connection pool limit',
      });

      expect(result).toEqual({ id: expect.any(String) });
      expect(esClient.index).toHaveBeenCalledWith({
        index: SESSION_MEMORY_DATA_STREAM,
        op_type: 'create',
        require_data_stream: true,
        document: {
          '@timestamp': NOW.toISOString(),
          id: result.id,
          space: 'default',
          session_id: 'session-1',
          user_id: 'jdoe',
          ai_index_id: [],
          content: 'checkout-service latency comes from the connection pool limit',
          attributes: {},
        },
      });
    });

    it('writes a revision as a full document under the given id', async () => {
      const result = await service.remember(scope, {
        id: 'memory-1',
        sessionId: 'session-2',
        content: 'the pool limit was raised in 3.2.1',
        aiIndexIds: ['ops-memory'],
        attributes: { incident: 'INC-4211' },
      });

      expect(result).toEqual({ id: 'memory-1' });
      expect(esClient.index).toHaveBeenCalledWith(
        expect.objectContaining({
          document: expect.objectContaining({
            id: 'memory-1',
            session_id: 'session-2',
            ai_index_id: ['ops-memory'],
            content: 'the pool limit was raised in 3.2.1',
            attributes: { incident: 'INC-4211' },
          }),
        })
      );
    });
  });

  describe('get', () => {
    it('returns the latest revision of the memory in the caller scope', async () => {
      esClient.search.mockResolvedValue(searchResponse([storedMemory]));

      await expect(service.get(scope, 'memory-1')).resolves.toEqual({
        id: 'memory-1',
        sessionId: 'session-1',
        userId: 'jdoe',
        aiIndexIds: ['ops-memory'],
        content: 'checkout-service latency comes from the connection pool limit',
        attributes: { incident: 'INC-4211' },
        revisedAt: '2026-11-09T09:00:00.000Z',
      });
      expect(esClient.search).toHaveBeenCalledWith({
        index: SESSION_MEMORY_DATA_STREAM,
        ignore_unavailable: true,
        allow_partial_search_results: false,
        query: {
          bool: {
            filter: [
              { term: { id: 'memory-1' } },
              { term: { space: 'default' } },
              { term: { user_id: 'jdoe' } },
            ],
          },
        },
        sort: [{ '@timestamp': 'desc' }],
        size: 1,
      });
    });

    it('returns undefined when no memory matches', async () => {
      esClient.search.mockResolvedValue(searchResponse([]));

      await expect(service.get(scope, 'memory-1')).resolves.toBeUndefined();
    });

    it('returns undefined when the latest revision is a tombstone', async () => {
      esClient.search.mockResolvedValue(searchResponse([forgottenMemory]));

      await expect(service.get(scope, 'memory-2')).resolves.toBeUndefined();
    });
  });

  describe('forget', () => {
    it('tombstones each live memory and reports what happened to every id', async () => {
      esClient.search.mockResolvedValue(searchResponse([storedMemory, forgottenMemory]));

      await expect(
        service.forget(scope, ['memory-1', 'memory-2', 'memory-3', 'memory-1'])
      ).resolves.toEqual([
        { id: 'memory-1', outcome: 'forgotten' },
        { id: 'memory-2', outcome: 'already_forgotten' },
        { id: 'memory-3', outcome: 'not_found' },
      ]);
      expect(esClient.search).toHaveBeenCalledWith(
        expect.objectContaining({ allow_partial_search_results: false })
      );
      expect(esClient.bulk).toHaveBeenCalledWith({
        require_data_stream: true,
        operations: [
          { create: { _index: SESSION_MEMORY_DATA_STREAM } },
          {
            '@timestamp': NOW.toISOString(),
            id: 'memory-1',
            space: 'default',
            session_id: 'session-1',
            user_id: 'jdoe',
            ai_index_id: ['ops-memory'],
            deleted_at: NOW.toISOString(),
          },
        ],
      });
    });

    it('reports a rejected tombstone with its cause and keeps every other outcome', async () => {
      const otherMemory = { ...storedMemory, id: 'memory-4' };
      esClient.search.mockResolvedValue(
        searchResponse([storedMemory, otherMemory, forgottenMemory])
      );
      esClient.bulk.mockResolvedValue(
        bulkResponse([
          { create: { _index: '.ds-memory', status: 201 } },
          {
            create: {
              _index: '.ds-memory',
              status: 429,
              error: {
                type: 'es_rejected_execution_exception',
                reason: 'rejected execution',
                caused_by: { type: 'queue_full', reason: 'write queue full' },
              },
            },
          },
        ])
      );

      await expect(
        service.forget(scope, ['memory-1', 'memory-2', 'memory-3', 'memory-4'])
      ).resolves.toEqual([
        { id: 'memory-1', outcome: 'forgotten' },
        { id: 'memory-2', outcome: 'already_forgotten' },
        { id: 'memory-3', outcome: 'not_found' },
        { id: 'memory-4', outcome: 'failed', error: 'rejected execution: write queue full' },
      ]);
    });

    it('throws when the read fails', async () => {
      esClient.search.mockRejectedValue(new Error('connection refused'));

      await expect(service.forget(scope, ['memory-1'])).rejects.toThrow('connection refused');
      expect(esClient.bulk).not.toHaveBeenCalled();
    });

    it('throws before reading when given more ids than one call takes', async () => {
      const ids = Array.from(
        { length: MAX_SESSION_MEMORY_FORGET_IDS + 1 },
        (_, index) => `memory-${index}`
      );

      await expect(service.forget(scope, ids)).rejects.toThrow(
        `Cannot forget more than ${MAX_SESSION_MEMORY_FORGET_IDS} memories at once`
      );
      expect(esClient.search).not.toHaveBeenCalled();
    });

    it('counts a repeated id once against the limit and reads one revision per id', async () => {
      esClient.search.mockResolvedValue(searchResponse([]));
      const ids = Array.from(
        { length: MAX_SESSION_MEMORY_FORGET_IDS },
        (_, index) => `memory-${index}`
      );

      const result = await service.forget(scope, [...ids, 'memory-0']);

      expect(result).toHaveLength(MAX_SESSION_MEMORY_FORGET_IDS);
      expect(esClient.search).toHaveBeenCalledWith(
        expect.objectContaining({ size: MAX_SESSION_MEMORY_FORGET_IDS })
      );
    });

    it('does nothing for an empty list', async () => {
      await expect(service.forget(scope, [])).resolves.toEqual([]);
      expect(esClient.search).not.toHaveBeenCalled();
    });
  });

  describe('list', () => {
    const idsOf = (ids: string[]) => searchResponse(ids.map((id) => ({ ...storedMemory, id })));

    it("lists the latest revision of the caller's live memories, most recently revised first", async () => {
      const revised = { ...storedMemory, '@timestamp': '2026-11-09T09:45:00.000Z' };
      const moved = { ...storedMemory, id: 'memory-3', session_id: 'session-2' };
      esClient.search
        .mockResolvedValueOnce(idsOf(['memory-1', 'memory-2', 'memory-3']))
        .mockResolvedValueOnce(searchResponse([revised, forgottenMemory, moved]));

      const memories = await service.list(scope, { sessionId: 'session-1', size: 50 });

      // The first search finds candidates by any revision; the second reads each one's latest.
      expect(esClient.search).toHaveBeenNthCalledWith(1, {
        index: SESSION_MEMORY_DATA_STREAM,
        ignore_unavailable: true,
        allow_partial_search_results: false,
        size: 50,
        sort: [{ '@timestamp': 'desc' }, { id: 'asc' }],
        collapse: { field: 'id' },
        _source: ['@timestamp', 'id'],
        query: {
          bool: {
            filter: [
              { term: { space: 'default' } },
              { term: { user_id: 'jdoe' } },
              { term: { session_id: 'session-1' } },
            ],
          },
        },
      });
      expect(esClient.search.mock.calls[1][0]).toMatchObject({
        size: 3,
        query: {
          bool: {
            filter: [
              { term: { space: 'default' } },
              { term: { user_id: 'jdoe' } },
              { terms: { id: ['memory-1', 'memory-2', 'memory-3'] } },
            ],
          },
        },
        collapse: { field: 'id' },
      });
      // The forgotten memory and the one revised into another session are left out.
      expect(memories).toEqual([
        {
          id: 'memory-1',
          sessionId: 'session-1',
          userId: 'jdoe',
          aiIndexIds: ['ops-memory'],
          content: storedMemory.content,
          attributes: { incident: 'INC-4211' },
          revisedAt: '2026-11-09T09:45:00.000Z',
        },
      ]);
    });

    it('lists every memory in scope when no session is given', async () => {
      esClient.search
        .mockResolvedValueOnce(idsOf(['memory-1']))
        .mockResolvedValueOnce(searchResponse([storedMemory]));

      await expect(service.list(scope, { size: 10 })).resolves.toHaveLength(1);
      expect(esClient.search.mock.calls[0][0]).toMatchObject({
        query: {
          bool: { filter: [{ term: { space: 'default' } }, { term: { user_id: 'jdoe' } }] },
        },
      });
    });

    it('reads nothing more when no memory matches, or none is asked for', async () => {
      esClient.search.mockResolvedValueOnce(idsOf([]));

      await expect(service.list(scope, { size: 10 })).resolves.toEqual([]);
      await expect(service.list(scope, { size: 0 })).resolves.toEqual([]);
      expect(esClient.search).toHaveBeenCalledTimes(1);
    });

    describe('when forgotten and moved memories fill a page', () => {
      const at = (minute: number) => `2026-11-09T09:${String(minute).padStart(2, '0')}:00.000Z`;
      const revision = (id: string, minute: number, sessionId = 'session-1') => ({
        ...storedMemory,
        id,
        session_id: sessionId,
        '@timestamp': at(minute),
      });
      const tombstone = (id: string, minute: number) => ({
        ...forgottenMemory,
        id,
        '@timestamp': at(minute),
        deleted_at: at(minute),
      });

      it('reads older pages until the revisions run out', async () => {
        esClient.search
          // Page 1 is full: one memory was forgotten, the other was revised into another session.
          .mockResolvedValueOnce(
            searchResponse([tombstone('forgotten', 50), revision('moved', 40)])
          )
          .mockResolvedValueOnce(
            searchResponse([tombstone('forgotten', 50), revision('moved', 45, 'session-2')])
          )
          // Page 2 is full too: an older revision of the forgotten memory, and a live memory.
          .mockResolvedValueOnce(searchResponse([revision('forgotten', 30), revision('older', 20)]))
          .mockResolvedValueOnce(searchResponse([revision('older', 20)]))
          // Page 3 is empty.
          .mockResolvedValueOnce(searchResponse([]));

        const memories = await service.list(scope, { sessionId: 'session-1', size: 2 });

        expect(memories.map(({ id }) => id)).toEqual(['older']);
        expect(esClient.search).toHaveBeenCalledTimes(5);
        // The second page starts after the last revision of the first.
        expect(esClient.search.mock.calls[2][0]).toMatchObject({
          size: 2,
          sort: [{ '@timestamp': 'desc' }, { id: 'asc' }],
          query: {
            bool: {
              filter: [
                { term: { space: 'default' } },
                { term: { user_id: 'jdoe' } },
                { term: { session_id: 'session-1' } },
                {
                  bool: {
                    should: [
                      { range: { '@timestamp': { lt: at(40) } } },
                      {
                        bool: {
                          filter: [
                            { term: { '@timestamp': at(40) } },
                            { range: { id: { gt: 'moved' } } },
                          ],
                        },
                      },
                    ],
                    minimum_should_match: 1,
                  },
                },
              ],
            },
          },
        });
        // The forgotten memory was decided by the first page, so only the new id is read.
        expect(esClient.search.mock.calls[3][0]).toMatchObject({
          size: 1,
          query: {
            bool: {
              filter: [
                { term: { space: 'default' } },
                { term: { user_id: 'jdoe' } },
                { terms: { id: ['older'] } },
              ],
            },
          },
        });
        expect(esClient.search.mock.calls[4][0]).toMatchObject({
          query: {
            bool: {
              filter: expect.arrayContaining([
                expect.objectContaining({
                  bool: expect.objectContaining({
                    should: expect.arrayContaining([{ range: { '@timestamp': { lt: at(20) } } }]),
                  }),
                }),
              ]),
            },
          },
        });
      });

      it('finds a live memory behind more tombstones than it was asked to list', async () => {
        const size = 3;
        const tombstones = Array.from({ length: 2 * size }, (_, index) =>
          tombstone(`forgotten-${index}`, 50 - index)
        );
        esClient.search
          .mockResolvedValueOnce(searchResponse(tombstones.slice(0, size)))
          .mockResolvedValueOnce(searchResponse(tombstones.slice(0, size)))
          .mockResolvedValueOnce(searchResponse(tombstones.slice(size)))
          .mockResolvedValueOnce(searchResponse(tombstones.slice(size)))
          .mockResolvedValueOnce(searchResponse([revision('live', 10)]))
          .mockResolvedValueOnce(searchResponse([revision('live', 10)]));

        const memories = await service.list(scope, { size });

        expect(memories.map(({ id }) => id)).toEqual(['live']);
        // The last page came back short, so nothing is read after it.
        expect(esClient.search).toHaveBeenCalledTimes(6);
      });

      it('stops once it has as many live memories as it was asked for', async () => {
        esClient.search
          .mockResolvedValueOnce(
            searchResponse([tombstone('forgotten', 50), revision('first', 40)])
          )
          .mockResolvedValueOnce(
            searchResponse([tombstone('forgotten', 50), revision('first', 40)])
          )
          .mockResolvedValueOnce(searchResponse([revision('second', 30), revision('third', 20)]))
          .mockResolvedValueOnce(searchResponse([revision('second', 30), revision('third', 20)]));

        const memories = await service.list(scope, { size: 2 });

        expect(memories.map(({ id }) => id)).toEqual(['first', 'second']);
        expect(esClient.search).toHaveBeenCalledTimes(4);
      });

      it('reads one page when every memory in it is live', async () => {
        esClient.search
          .mockResolvedValueOnce(searchResponse([revision('first', 40), revision('second', 30)]))
          .mockResolvedValueOnce(searchResponse([revision('first', 40), revision('second', 30)]));

        await expect(service.list(scope, { size: 2 })).resolves.toHaveLength(2);
        expect(esClient.search).toHaveBeenCalledTimes(2);
      });
    });

    it('rejects a scope without a user', async () => {
      await expect(service.list({ space: 'default', userId: ' ' }, { size: 10 })).rejects.toThrow(
        'Session memory scope requires a non-empty userId'
      );
      expect(esClient.search).not.toHaveBeenCalled();
    });
  });

  describe('hasAny', () => {
    const countResponse = (total: number): SearchResponse<StoredSessionMemory> => ({
      took: 1,
      timed_out: false,
      _shards: { total: 1, successful: 1, failed: 0 },
      hits: { total: { value: total, relation: 'eq' }, hits: [] },
    });

    it("looks for one revision of the caller's that lists the AI index, and stops at the first", async () => {
      esClient.search.mockResolvedValue(countResponse(1));

      await expect(service.hasAny(scope, 'ops-memory')).resolves.toBe(true);
      expect(esClient.search).toHaveBeenCalledWith({
        index: SESSION_MEMORY_DATA_STREAM,
        ignore_unavailable: true,
        allow_partial_search_results: false,
        size: 0,
        terminate_after: 1,
        track_total_hits: 1,
        query: {
          bool: {
            filter: [
              { term: { space: 'default' } },
              { term: { user_id: 'jdoe' } },
              { term: { ai_index_id: 'ops-memory' } },
            ],
          },
        },
      });
    });

    it('returns false when no revision matches, also before the data stream exists', async () => {
      esClient.search.mockResolvedValue(countResponse(0));

      await expect(service.hasAny(scope, 'ops-memory')).resolves.toBe(false);
    });

    it('reads a plain number total', async () => {
      esClient.search.mockResolvedValue({ ...countResponse(0), hits: { total: 1, hits: [] } });

      await expect(service.hasAny(scope, 'ops-memory')).resolves.toBe(true);
    });

    it('throws when the search fails', async () => {
      esClient.search.mockRejectedValue(new Error('search_phase_execution_exception'));

      await expect(service.hasAny(scope, 'ops-memory')).rejects.toThrow(
        'search_phase_execution_exception'
      );
    });
  });

  describe('scope validation', () => {
    it.each([
      ['empty space', { space: '', userId: 'jdoe' }, /space/],
      ['blank space', { space: '   ', userId: 'jdoe' }, /space/],
      ['empty userId', { space: 'default', userId: '' }, /userId/],
      ['blank userId', { space: 'default', userId: '   ' }, /userId/],
    ])(
      'rejects %s on remember, get, forget, hasAny, and search before calling Elasticsearch',
      async (_, invalidScope, pattern) => {
        await expect(
          service.remember(invalidScope, { sessionId: 'session-1', content: 'note' })
        ).rejects.toThrow(pattern);
        await expect(service.get(invalidScope, 'memory-1')).rejects.toThrow(pattern);
        await expect(service.forget(invalidScope, ['memory-1'])).rejects.toThrow(pattern);
        await expect(service.forget(invalidScope, [])).rejects.toThrow(pattern);
        await expect(service.hasAny(invalidScope, 'ops-memory')).rejects.toThrow(pattern);
        await expect(service.search(invalidScope, { query: 'pool', size: 10 })).rejects.toThrow(
          pattern
        );
        await expect(service.search(invalidScope, { query: 'pool', size: 0 })).rejects.toThrow(
          pattern
        );

        expect(esClient.index).not.toHaveBeenCalled();
        expect(esClient.search).not.toHaveBeenCalled();
        expect(esClient.bulk).not.toHaveBeenCalled();
      }
    );
  });

  describe('search', () => {
    const candidateHit = (id: string) => ({ id }) as StoredSessionMemory;
    const searchHitsResponse = (
      hits: Array<{ _id?: string; _source?: StoredSessionMemory }>
    ): SearchResponse<StoredSessionMemory> => ({
      took: 1,
      timed_out: false,
      _shards: { total: 1, successful: 1, failed: 0 },
      hits: {
        hits: hits.map(({ _id, _source }) => ({
          _index: '.ds-memory',
          ...(_id !== undefined ? { _id } : {}),
          ...(_source !== undefined ? { _source } : {}),
        })),
      },
    });
    const revision = (
      id: string,
      overrides: Partial<StoredSessionMemory> = {}
    ): StoredSessionMemory =>
      ({
        ...storedMemory,
        id,
        ...overrides,
      }) as StoredSessionMemory;
    const searchRequest = (callIndex = 0) => esClient.search.mock.calls[callIndex][0];

    beforeEach(() => {
      esClient.search.mockResolvedValue(searchResponse([]));
    });

    it('runs a hybrid RRF search with overfetch in the caller scope and skips Query 2 when empty', async () => {
      await expect(service.search(scope, { query: 'connection pool', size: 10 })).resolves.toEqual(
        []
      );

      expect(esClient.search).toHaveBeenCalledTimes(1);
      expect(searchRequest(0)).toEqual({
        index: SESSION_MEMORY_DATA_STREAM,
        ignore_unavailable: true,
        allow_partial_search_results: false,
        size: 20,
        _source: ['id'],
        retriever: {
          rrf: {
            retrievers: [
              { standard: { query: { match: { content: 'connection pool' } } } },
              { standard: { query: { match: { 'content.semantic_text': 'connection pool' } } } },
            ],
            filter: [{ term: { space: 'default' } }, { term: { user_id: 'jdoe' } }],
            rank_window_size: 20,
          },
        },
      });
    });

    it('clamps overfetched size and rank_window_size at MAX_SESSION_MEMORY_SEARCH_SIZE', async () => {
      await service.search(scope, {
        query: 'connection pool',
        size: Math.floor(MAX_SESSION_MEMORY_SEARCH_SIZE / 2) + 10,
      });

      expect(searchRequest(0)).toEqual(
        expect.objectContaining({
          size: MAX_SESSION_MEMORY_SEARCH_SIZE,
          retriever: expect.objectContaining({
            rrf: expect.objectContaining({ rank_window_size: MAX_SESSION_MEMORY_SEARCH_SIZE }),
          }),
        })
      );
    });

    it('adds deduplicated session_id filter to Query 1 only and verifies latest revisions in Query 2', async () => {
      esClient.search
        .mockResolvedValueOnce(
          searchHitsResponse([
            { _id: 'doc-1', _source: candidateHit('memory-1') },
            { _id: 'doc-2', _source: candidateHit('memory-2') },
          ])
        )
        .mockResolvedValueOnce(
          searchHitsResponse([
            { _id: 'doc-1', _source: revision('memory-1', { session_id: 'session-1' }) },
            { _id: 'doc-2', _source: revision('memory-2', { session_id: 'session-2' }) },
          ])
        );

      await service.search(scope, {
        query: 'connection pool',
        sessionIds: ['session-1', 'session-2', 'session-1'],
        size: 5,
      });

      expect(esClient.search).toHaveBeenCalledTimes(2);
      expect(searchRequest(0)).toEqual(
        expect.objectContaining({
          size: 10,
          retriever: expect.objectContaining({
            rrf: expect.objectContaining({
              filter: [
                { term: { space: 'default' } },
                { term: { user_id: 'jdoe' } },
                { terms: { session_id: ['session-1', 'session-2'] } },
              ],
              rank_window_size: 10,
            }),
          }),
        })
      );
      expect(searchRequest(1)).toEqual({
        index: SESSION_MEMORY_DATA_STREAM,
        ignore_unavailable: true,
        allow_partial_search_results: false,
        size: 2,
        query: {
          bool: {
            filter: [
              { term: { space: 'default' } },
              { term: { user_id: 'jdoe' } },
              { terms: { id: ['memory-1', 'memory-2'] } },
            ],
          },
        },
        collapse: { field: 'id' },
        sort: [{ '@timestamp': 'desc' }],
      });
    });

    it('searches every session for an empty session id list, as when it is omitted', async () => {
      await service.search(scope, { query: 'connection pool', sessionIds: [], size: 10 });
      await service.search(scope, { query: 'connection pool', size: 10 });

      expect(searchRequest(0)).toEqual(searchRequest(1));
      expect(searchRequest(0)?.retriever).toEqual(
        expect.objectContaining({
          rrf: expect.objectContaining({
            filter: [{ term: { space: 'default' } }, { term: { user_id: 'jdoe' } }],
          }),
        })
      );
    });

    it('returns nothing without calling Elasticsearch for size 0', async () => {
      await expect(service.search(scope, { query: 'pool', size: 0 })).resolves.toEqual([]);
      expect(esClient.search).not.toHaveBeenCalled();
    });

    it('skips Query 2 when Query 1 returns only missing or empty candidate ids or doc ids', async () => {
      esClient.search.mockResolvedValueOnce(
        searchHitsResponse([
          { _id: 'doc-0' },
          { _id: 'doc-1', _source: candidateHit('') },
          { _source: candidateHit('memory-1') },
          { _id: '', _source: candidateHit('memory-2') },
        ])
      );

      await expect(service.search(scope, { query: 'pool', size: 10 })).resolves.toEqual([]);
      expect(esClient.search).toHaveBeenCalledTimes(1);
    });

    it('preserves RRF rank order, maps latest revisions, and drops tombstones and moved sessions', async () => {
      esClient.search
        .mockResolvedValueOnce(
          searchHitsResponse([
            { _id: 'doc-2', _source: candidateHit('memory-2') },
            { _id: 'doc-tombstoned-v1', _source: candidateHit('memory-tombstoned') },
            { _id: 'doc-moved-v1', _source: candidateHit('memory-moved') },
            { _id: 'doc-1', _source: candidateHit('memory-1') },
            { _id: 'doc-2', _source: candidateHit('memory-2') },
          ])
        )
        .mockResolvedValueOnce(
          searchHitsResponse([
            {
              _id: 'doc-1',
              _source: revision('memory-1', {
                session_id: 'session-1',
                content: 'revised pool limit text',
                attributes: undefined,
                '@timestamp': '2026-11-10T12:00:00.000Z',
              }),
            },
            { _id: 'doc-tombstoned-v2', _source: { ...forgottenMemory, id: 'memory-tombstoned' } },
            {
              _id: 'doc-moved-v2',
              _source: revision('memory-moved', { session_id: 'session-other' }),
            },
            {
              _id: 'doc-2',
              _source: revision('memory-2', {
                session_id: 'session-1',
                content: 'top ranked memory',
                attributes: { incident: 'INC-4211' },
                '@timestamp': '2026-11-09T11:00:00.000Z',
              }),
            },
          ])
        );

      const memories = await service.search(scope, {
        query: 'pool',
        sessionIds: ['session-1'],
        size: 10,
      });

      expect(searchRequest(1)).toEqual(
        expect.objectContaining({
          size: 4,
          query: {
            bool: {
              filter: [
                { term: { space: 'default' } },
                { term: { user_id: 'jdoe' } },
                {
                  terms: {
                    id: ['memory-2', 'memory-tombstoned', 'memory-moved', 'memory-1'],
                  },
                },
              ],
            },
          },
        })
      );
      expect(memories).toEqual([
        {
          id: 'memory-2',
          sessionId: 'session-1',
          userId: 'jdoe',
          aiIndexIds: ['ops-memory'],
          content: 'top ranked memory',
          attributes: { incident: 'INC-4211' },
          revisedAt: '2026-11-09T11:00:00.000Z',
        },
        {
          id: 'memory-1',
          sessionId: 'session-1',
          userId: 'jdoe',
          aiIndexIds: ['ops-memory'],
          content: 'revised pool limit text',
          attributes: {},
          revisedAt: '2026-11-10T12:00:00.000Z',
        },
      ]);
    });

    it('drops a memory when only an older revision matched Query 1', async () => {
      esClient.search
        .mockResolvedValueOnce(
          searchHitsResponse([
            { _id: 'doc-stale-v1', _source: candidateHit('memory-stale') },
            { _id: 'doc-current', _source: candidateHit('memory-current') },
          ])
        )
        .mockResolvedValueOnce(
          searchHitsResponse([
            {
              _id: 'doc-stale-v2',
              _source: revision('memory-stale', { content: 'unrelated new text' }),
            },
            { _id: 'doc-current', _source: revision('memory-current') },
          ])
        );

      const memories = await service.search(scope, { query: 'pool', size: 10 });

      expect(memories.map(({ id }) => id)).toEqual(['memory-current']);
    });

    it('ranks a memory by its latest revision when both old and latest revisions match Query 1', async () => {
      esClient.search
        .mockResolvedValueOnce(
          searchHitsResponse([
            { _id: 'doc-1-v1', _source: candidateHit('memory-1') },
            { _id: 'doc-2-v1', _source: candidateHit('memory-2') },
            { _id: 'doc-1-v2', _source: candidateHit('memory-1') },
          ])
        )
        .mockResolvedValueOnce(
          searchHitsResponse([
            { _id: 'doc-1-v2', _source: revision('memory-1', { content: 'latest memory-1' }) },
            { _id: 'doc-2-v1', _source: revision('memory-2', { content: 'latest memory-2' }) },
          ])
        );

      const memories = await service.search(scope, { query: 'pool', size: 10 });

      expect(searchRequest(1)).toEqual(
        expect.objectContaining({
          size: 2,
          query: {
            bool: {
              filter: [
                { term: { space: 'default' } },
                { term: { user_id: 'jdoe' } },
                { terms: { id: ['memory-1', 'memory-2'] } },
              ],
            },
          },
        })
      );
      expect(memories.map(({ id, content }) => ({ id, content }))).toEqual([
        { id: 'memory-2', content: 'latest memory-2' },
        { id: 'memory-1', content: 'latest memory-1' },
      ]);
    });

    it('trims results to size when more than size overfetched candidates survive', async () => {
      esClient.search
        .mockResolvedValueOnce(
          searchHitsResponse([
            { _id: 'doc-1', _source: candidateHit('memory-1') },
            { _id: 'doc-2', _source: candidateHit('memory-2') },
            { _id: 'doc-3', _source: candidateHit('memory-3') },
            { _id: 'doc-4', _source: candidateHit('memory-4') },
          ])
        )
        .mockResolvedValueOnce(
          searchHitsResponse([
            { _id: 'doc-4', _source: revision('memory-4') },
            { _id: 'doc-3', _source: revision('memory-3') },
            { _id: 'doc-2', _source: revision('memory-2') },
            { _id: 'doc-1', _source: revision('memory-1') },
          ])
        );

      const memories = await service.search(scope, { query: 'pool', size: 2 });

      expect(memories.map(({ id }) => id)).toEqual(['memory-1', 'memory-2']);
    });

    it.each([
      [
        'an Elasticsearch 429',
        new errors.ResponseError(
          elasticsearchClientMock.createApiResponse({
            statusCode: 429,
            body: { error: { type: 'es_rejected_execution_exception', reason: 'queue full' } },
          })
        ),
      ],
      ['a shard failure', new Error('all shards failed')],
    ])('rethrows %s from Query 1', async (_, error) => {
      esClient.search.mockRejectedValueOnce(error);

      await expect(service.search(scope, { query: 'pool', size: 10 })).rejects.toBe(error);
      expect(esClient.search).toHaveBeenCalledTimes(1);
    });

    it.each([
      [
        'an Elasticsearch 429',
        new errors.ResponseError(
          elasticsearchClientMock.createApiResponse({
            statusCode: 429,
            body: { error: { type: 'es_rejected_execution_exception', reason: 'queue full' } },
          })
        ),
      ],
      ['a shard failure', new Error('all shards failed')],
    ])('rethrows %s from Query 2', async (_, error) => {
      esClient.search
        .mockResolvedValueOnce(searchResponse([candidateHit('memory-1')]))
        .mockRejectedValueOnce(error);

      await expect(service.search(scope, { query: 'pool', size: 10 })).rejects.toBe(error);
      expect(esClient.search).toHaveBeenCalledTimes(2);
    });

    it.each<[string, { query: string; size: number; sessionIds?: string[] }, RegExp]>([
      ['an empty query', { query: '', size: 10 }, /query/],
      ['a blank query', { query: '   ', size: 10 }, /query/],
      ['a negative size', { query: 'pool', size: -1 }, /size/],
      ['a fractional size', { query: 'pool', size: 1.5 }, /size/],
      ['a NaN size', { query: 'pool', size: NaN }, /size/],
      ['an infinite size', { query: 'pool', size: Infinity }, /size/],
      [
        'a size above the limit',
        { query: 'pool', size: MAX_SESSION_MEMORY_SEARCH_SIZE + 1 },
        /size/,
      ],
      ['a blank session id', { query: 'pool', sessionIds: ['s1', ' '], size: 10 }, /session/],
      ['a blank session id with size 0', { query: 'pool', sessionIds: [''], size: 0 }, /session/],
      [
        'too many unique session ids',
        {
          query: 'pool',
          sessionIds: Array.from({ length: MAX_RECALL_SESSION_IDS + 1 }, (_, i) => `s${i}`),
          size: 10,
        },
        /sessions/,
      ],
      [
        'too many unique session ids with size 0',
        {
          query: 'pool',
          sessionIds: Array.from({ length: MAX_RECALL_SESSION_IDS + 1 }, (_, i) => `s${i}`),
          size: 0,
        },
        /sessions/,
      ],
      ['a blank query with size 0', { query: ' ', size: 0 }, /query/],
    ])('rejects %s before calling Elasticsearch', async (_, input, pattern) => {
      await expect(service.search(scope, input)).rejects.toThrow(pattern);
      expect(esClient.search).not.toHaveBeenCalled();
    });

    it('counts a repeated session id once against the limit', async () => {
      const sessionIds = Array.from({ length: MAX_RECALL_SESSION_IDS }, (_, i) => `s${i}`);

      await service.search(scope, { query: 'pool', sessionIds: [...sessionIds, 's0'], size: 10 });

      expect(searchRequest(0)?.retriever).toEqual(
        expect.objectContaining({
          rrf: expect.objectContaining({
            filter: [
              { term: { space: 'default' } },
              { term: { user_id: 'jdoe' } },
              { terms: { session_id: sessionIds } },
            ],
          }),
        })
      );
    });
  });

  describe('readRevised', () => {
    const revision = (
      id: string,
      timestamp: string,
      overrides: Partial<StoredSessionMemory> = {}
    ): StoredSessionMemory =>
      ({
        ...storedMemory,
        id,
        '@timestamp': timestamp,
        ...overrides,
      }) as StoredSessionMemory;
    const input = {
      space: 'default',
      aiIndexId: 'ops-memory',
      since: '2026-11-09T00:00:00.000Z',
      size: 10,
    };

    it("finds the AI index's revisions across users, oldest first, collapsed to one per memory", async () => {
      esClient.search
        .mockResolvedValueOnce(searchResponse([revision('memory-1', '2026-11-09T01:00:00.000Z')]))
        .mockResolvedValueOnce(searchResponse([revision('memory-1', '2026-11-09T02:00:00.000Z')]));

      const { memories, next } = await service.readRevised(input);

      expect(esClient.search.mock.calls[0][0]).toEqual(
        expect.objectContaining({
          index: SESSION_MEMORY_DATA_STREAM,
          sort: [{ '@timestamp': 'asc' }, { id: 'asc' }],
          collapse: { field: 'id' },
          size: 10,
          query: {
            bool: {
              filter: [
                { term: { space: 'default' } },
                { term: { ai_index_id: 'ops-memory' } },
                {
                  bool: {
                    should: [{ range: { '@timestamp': { gt: input.since } } }],
                    minimum_should_match: 1,
                  },
                },
              ],
            },
          },
        })
      );
      expect(memories).toEqual([
        expect.objectContaining({ id: 'memory-1', revisedAt: '2026-11-09T02:00:00.000Z' }),
      ]);
      expect(next).toBeUndefined();
    });

    it('continues after the last memory read at the same time', async () => {
      esClient.search.mockResolvedValueOnce(searchResponse([]));

      await service.readRevised({ ...input, after: 'memory-7' });

      const query = esClient.search.mock.calls[0][0]?.query;
      expect(JSON.stringify(query)).toContain(
        JSON.stringify({
          bool: {
            filter: [
              { term: { '@timestamp': input.since } },
              { range: { id: { gt: 'memory-7' } } },
            ],
          },
        })
      );
    });

    it('leaves out a memory whose latest revision is forgotten or no longer lists the AI index', async () => {
      esClient.search
        .mockResolvedValueOnce(
          searchResponse([
            revision('memory-1', '2026-11-09T01:00:00.000Z'),
            revision('memory-2', '2026-11-09T01:01:00.000Z'),
            revision('memory-3', '2026-11-09T01:02:00.000Z'),
          ])
        )
        .mockResolvedValueOnce(
          searchResponse([
            revision('memory-1', '2026-11-09T03:00:00.000Z'),
            { ...forgottenMemory, id: 'memory-2' },
            revision('memory-3', '2026-11-09T03:00:00.000Z', { ai_index_id: ['other'] }),
          ])
        );

      const { memories } = await service.readRevised(input);

      expect(memories.map(({ id }) => id)).toEqual(['memory-1']);
    });

    it('says where it stopped when it looked at as many revisions as it may', async () => {
      esClient.search
        .mockResolvedValueOnce(
          searchResponse([
            revision('memory-1', '2026-11-09T01:00:00.000Z'),
            revision('memory-2', '2026-11-09T01:00:00.000Z'),
          ])
        )
        .mockResolvedValueOnce(searchResponse([]));

      const { memories, next } = await service.readRevised({ ...input, size: 2 });

      expect(memories).toEqual([]);
      expect(next).toEqual({ revisedAt: '2026-11-09T01:00:00.000Z', id: 'memory-2' });
    });

    it('leaves a memory revised again past the cursor for the read that reaches that revision', async () => {
      esClient.search
        .mockResolvedValueOnce(
          searchResponse([
            revision('memory-1', '2026-11-09T01:00:00.000Z'),
            revision('memory-2', '2026-11-09T01:01:00.000Z'),
          ])
        )
        .mockResolvedValueOnce(
          searchResponse([
            revision('memory-1', '2026-11-09T05:00:00.000Z'),
            revision('memory-2', '2026-11-09T01:01:00.000Z'),
          ])
        );

      const { memories, next } = await service.readRevised({ ...input, size: 2 });

      expect(memories.map(({ id }) => id)).toEqual(['memory-2']);
      expect(next).toEqual({ revisedAt: '2026-11-09T01:01:00.000Z', id: 'memory-2' });
    });

    it('reads nothing more when nothing was revised', async () => {
      esClient.search.mockResolvedValueOnce(searchResponse([]));

      await expect(service.readRevised(input)).resolves.toEqual({ memories: [] });
      expect(esClient.search).toHaveBeenCalledTimes(1);
    });

    it('requires a space', async () => {
      await expect(service.readRevised({ ...input, space: ' ' })).rejects.toThrow('space');
    });
  });

  describe('readForgotten', () => {
    const input = {
      space: 'default',
      aiIndexId: 'ops-memory',
      since: '2026-11-09T00:00:00.000Z',
      size: 10,
    };
    const tombstone = (id: string, overrides: Partial<StoredSessionMemory> = {}) =>
      ({ ...forgottenMemory, id, ...overrides }) as StoredSessionMemory;
    const forgottenAt = forgottenMemory['@timestamp'];

    it("finds the AI index's memories forgotten since the time, across users, by their latest revision", async () => {
      esClient.search
        .mockResolvedValueOnce(searchResponse([tombstone('memory-2')]))
        .mockResolvedValueOnce(searchResponse([tombstone('memory-2')]));

      await expect(service.readForgotten(input)).resolves.toEqual({
        forgotten: [{ id: 'memory-2', forgottenAt }],
      });
      expect(esClient.search.mock.calls[0][0]).toEqual({
        index: SESSION_MEMORY_DATA_STREAM,
        ignore_unavailable: true,
        allow_partial_search_results: false,
        size: 10,
        sort: [{ '@timestamp': 'asc' }, { id: 'asc' }],
        collapse: { field: 'id' },
        _source: ['@timestamp', 'id'],
        query: {
          bool: {
            filter: [
              { term: { space: 'default' } },
              { term: { ai_index_id: 'ops-memory' } },
              {
                bool: {
                  should: [{ range: { '@timestamp': { gt: input.since } } }],
                  minimum_should_match: 1,
                },
              },
              { exists: { field: 'deleted_at' } },
            ],
          },
        },
      });
      expect(esClient.search.mock.calls[1][0]).toEqual(
        expect.objectContaining({
          allow_partial_search_results: false,
          size: 1,
          collapse: { field: 'id' },
          sort: [{ '@timestamp': 'desc' }],
          query: {
            bool: { filter: [{ term: { space: 'default' } }, { terms: { id: ['memory-2'] } }] },
          },
        })
      );
    });

    it('asks only for tombstones, so memories written since cannot crowd out those forgotten', async () => {
      esClient.search
        .mockResolvedValueOnce(searchResponse([tombstone('memory-2'), tombstone('memory-5')]))
        .mockResolvedValueOnce(searchResponse([tombstone('memory-2'), tombstone('memory-5')]));

      await expect(service.readForgotten(input)).resolves.toEqual({
        forgotten: [
          { id: 'memory-2', forgottenAt },
          { id: 'memory-5', forgottenAt },
        ],
      });
      expect(esClient.search.mock.calls[0][0]?.query?.bool?.filter).toContainEqual({
        exists: { field: 'deleted_at' },
      });
      expect(esClient.search.mock.calls[1][0]?.query).toEqual({
        bool: {
          filter: [{ term: { space: 'default' } }, { terms: { id: ['memory-2', 'memory-5'] } }],
        },
      });
    });

    it('leaves out a memory remembered again since, or whose tombstone no longer lists the AI index', async () => {
      esClient.search
        .mockResolvedValueOnce(
          searchResponse([tombstone('memory-2'), tombstone('memory-3'), tombstone('memory-4')])
        )
        .mockResolvedValueOnce(
          searchResponse([
            tombstone('memory-2'),
            { ...storedMemory, id: 'memory-3', '@timestamp': '2026-11-09T09:45:00.000Z' },
            tombstone('memory-4', { ai_index_id: ['other'] }),
          ])
        );

      await expect(service.readForgotten(input)).resolves.toEqual({
        forgotten: [{ id: 'memory-2', forgottenAt }],
      });
    });

    it('stops after a full page, where the next read continues', async () => {
      const found = [
        tombstone('memory-2', { '@timestamp': '2026-11-09T09:30:00.000Z' }),
        tombstone('memory-3', { '@timestamp': '2026-11-09T09:31:00.000Z' }),
      ];
      esClient.search
        .mockResolvedValueOnce(searchResponse(found))
        .mockResolvedValueOnce(searchResponse([...found].reverse()));

      await expect(service.readForgotten({ ...input, size: 2 })).resolves.toEqual({
        forgotten: [
          { id: 'memory-2', forgottenAt: '2026-11-09T09:30:00.000Z' },
          { id: 'memory-3', forgottenAt: '2026-11-09T09:31:00.000Z' },
        ],
        next: { forgottenAt: '2026-11-09T09:31:00.000Z', id: 'memory-3' },
      });
    });

    it('continues after the last memory read at the same time', async () => {
      esClient.search.mockResolvedValueOnce(searchResponse([]));

      await service.readForgotten({ ...input, after: 'memory-7' });

      expect(esClient.search.mock.calls[0][0]?.query?.bool?.filter).toContainEqual({
        bool: {
          should: [
            { range: { '@timestamp': { gt: input.since } } },
            {
              bool: {
                filter: [
                  { term: { '@timestamp': input.since } },
                  { range: { id: { gt: 'memory-7' } } },
                ],
              },
            },
          ],
          minimum_should_match: 1,
        },
      });
    });

    it('reads nothing more when nothing was forgotten', async () => {
      esClient.search.mockResolvedValueOnce(searchResponse([]));

      await expect(service.readForgotten(input)).resolves.toEqual({ forgotten: [] });
      expect(esClient.search).toHaveBeenCalledTimes(1);
    });

    it('requires a space', async () => {
      await expect(service.readForgotten({ ...input, space: ' ' })).rejects.toThrow('space');
    });
  });

  describe('readLatest', () => {
    it('gives the latest revision of each memory in the space across users, tombstones included', async () => {
      esClient.search.mockResolvedValueOnce(
        searchResponse([storedMemory, { ...forgottenMemory, user_id: 'asmith' }])
      );

      const latest = await service.readLatest({
        space: 'default',
        ids: ['memory-1', 'memory-2', 'memory-1', 'memory-3'],
      });

      expect([...latest.entries()]).toEqual([
        ['memory-1', storedMemory],
        ['memory-2', { ...forgottenMemory, user_id: 'asmith' }],
      ]);
      expect(esClient.search).toHaveBeenCalledWith({
        index: SESSION_MEMORY_DATA_STREAM,
        ignore_unavailable: true,
        allow_partial_search_results: false,
        size: 3,
        query: {
          bool: {
            filter: [
              { term: { space: 'default' } },
              { terms: { id: ['memory-1', 'memory-2', 'memory-3'] } },
            ],
          },
        },
        collapse: { field: 'id' },
        sort: [{ '@timestamp': 'desc' }],
      });
    });

    it('reads nothing for no ids', async () => {
      await expect(service.readLatest({ space: 'default', ids: [] })).resolves.toEqual(new Map());
      expect(esClient.search).not.toHaveBeenCalled();
    });

    it('requires a space', async () => {
      await expect(service.readLatest({ space: '', ids: ['memory-1'] })).rejects.toThrow('space');
    });
  });

  describe('readByIds', () => {
    const revision = (
      id: string,
      overrides: Partial<StoredSessionMemory> = {}
    ): StoredSessionMemory =>
      ({
        ...storedMemory,
        id,
        '@timestamp': '2026-11-09T02:00:00.000Z',
        ...overrides,
      }) as StoredSessionMemory;

    it('returns the latest revision of each memory in the order given, leaving out forgotten ones and other AI indices', async () => {
      esClient.search.mockResolvedValueOnce(
        searchResponse([
          revision('memory-1'),
          { ...forgottenMemory, id: 'memory-2' },
          revision('memory-3', { ai_index_id: ['other'] }),
          revision('memory-4'),
        ])
      );

      const memories = await service.readByIds({
        space: 'default',
        aiIndexId: 'ops-memory',
        ids: ['memory-4', 'memory-2', 'memory-3', 'memory-1', 'memory-4', 'memory-9'],
      });

      expect(memories.map(({ id }) => id)).toEqual(['memory-4', 'memory-1']);
      expect(esClient.search.mock.calls[0][0]).toEqual(
        expect.objectContaining({
          collapse: { field: 'id' },
          size: 5,
          query: {
            bool: {
              filter: [
                { term: { space: 'default' } },
                { terms: { id: ['memory-4', 'memory-2', 'memory-3', 'memory-1', 'memory-9'] } },
              ],
            },
          },
        })
      );
    });

    it('reads nothing for no ids, and requires a space', async () => {
      await expect(
        service.readByIds({ space: 'default', aiIndexId: 'ops-memory', ids: [] })
      ).resolves.toEqual([]);
      expect(esClient.search).not.toHaveBeenCalled();
      await expect(
        service.readByIds({ space: ' ', aiIndexId: 'ops-memory', ids: ['memory-1'] })
      ).rejects.toThrow('space');
    });
  });
});
