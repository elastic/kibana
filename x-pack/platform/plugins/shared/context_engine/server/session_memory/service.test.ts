/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { errors } from '@elastic/elasticsearch';
import type { SearchResponse } from '@elastic/elasticsearch/lib/api/types';
import { elasticsearchServiceMock } from '@kbn/core/server/mocks';
import { elasticsearchClientMock } from '@kbn/core-elasticsearch-client-server-mocks';
import { MAX_RECALL_SESSION_IDS } from '../../common/constants';
import { SessionMemoryNotFoundError } from '../session_memory_client/errors';
import { SESSION_MEMORY_DATA_STREAM } from './data_streams';
import { createSessionMemoryService } from './service';
import type { StoredSessionMemory } from './types';

const scope = { space: 'default', userId: 'jdoe' };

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

const responseError = (statusCode: number) =>
  new errors.ResponseError({
    statusCode,
    body: { error: { type: 'exception' } },
    warnings: [],
    headers: {},
    meta: {} as never,
  });

describe('createSessionMemoryService', () => {
  const esClient = elasticsearchServiceMock.createElasticsearchClient();
  const service = createSessionMemoryService(esClient);

  beforeEach(() => {
    jest.resetAllMocks();
  });

  describe('remember', () => {
    it('sends a new memory, in the caller scope, to the remember API', async () => {
      esClient.transport.request.mockResolvedValueOnce({ id: 'memory-9', result: 'created' });

      const result = await service.remember(scope, {
        sessionId: 'session-1',
        content: 'checkout-service latency comes from the connection pool limit',
      });

      expect(result).toEqual({ id: 'memory-9' });
      expect(esClient.transport.request).toHaveBeenCalledWith({
        method: 'POST',
        path: '/_context_engine/memory/_remember',
        body: {
          space: 'default',
          user_id: 'jdoe',
          session_id: 'session-1',
          ai_index_ids: [],
          content: 'checkout-service latency comes from the connection pool limit',
          attributes: {},
        },
      });
    });

    it('sends a revision as a full memory under the given id', async () => {
      esClient.transport.request.mockResolvedValueOnce({ id: 'memory-1', result: 'updated' });

      const result = await service.remember(scope, {
        id: 'memory-1',
        sessionId: 'session-2',
        content: 'the pool limit was raised in 3.2.1',
        aiIndexIds: ['ops-memory'],
        attributes: { incident: 'INC-4211' },
      });

      expect(result).toEqual({ id: 'memory-1' });
      expect(esClient.transport.request).toHaveBeenCalledWith(
        expect.objectContaining({
          body: {
            id: 'memory-1',
            space: 'default',
            user_id: 'jdoe',
            session_id: 'session-2',
            ai_index_ids: ['ops-memory'],
            content: 'the pool limit was raised in 3.2.1',
            attributes: { incident: 'INC-4211' },
          },
        })
      );
    });

    it('throws not found when Elasticsearch has no active memory to revise', async () => {
      esClient.transport.request.mockRejectedValueOnce(responseError(404));

      await expect(
        service.remember(scope, { id: 'memory-1', sessionId: 'session-1', content: 'note' })
      ).rejects.toThrow(new SessionMemoryNotFoundError('memory-1'));
    });

    it('rethrows any other failure', async () => {
      const error = responseError(503);
      esClient.transport.request.mockRejectedValueOnce(error);

      await expect(
        service.remember(scope, { id: 'memory-1', sessionId: 'session-1', content: 'note' })
      ).rejects.toBe(error);
    });
  });

  describe('forget', () => {
    it('sends each id once and reports what happened to every id', async () => {
      esClient.transport.request.mockResolvedValueOnce({
        results: [
          { id: 'memory-1', result: 'forgotten' },
          { id: 'memory-2', result: 'already_forgotten' },
          { id: 'memory-3', result: 'not_found' },
          { id: 'memory-4', result: 'failed', error: 'rejected: disk full' },
        ],
      });

      const results = await service.forget(scope, [
        'memory-1',
        'memory-2',
        'memory-1',
        'memory-3',
        'memory-4',
      ]);

      expect(esClient.transport.request).toHaveBeenCalledWith({
        method: 'POST',
        path: '/_context_engine/memory/_forget',
        body: {
          space: 'default',
          user_id: 'jdoe',
          ids: ['memory-1', 'memory-2', 'memory-3', 'memory-4'],
        },
      });
      expect(results).toEqual([
        { id: 'memory-1', outcome: 'forgotten' },
        { id: 'memory-2', outcome: 'already_forgotten' },
        { id: 'memory-3', outcome: 'not_found' },
        { id: 'memory-4', outcome: 'failed', error: 'rejected: disk full' },
      ]);
    });

    it('throws when the request fails', async () => {
      esClient.transport.request.mockRejectedValueOnce(new Error('search_phase_execution_exception'));

      await expect(service.forget(scope, ['memory-1'])).rejects.toThrow(
        'search_phase_execution_exception'
      );
    });

    it('does nothing for an empty list', async () => {
      await expect(service.forget(scope, [])).resolves.toEqual([]);
      expect(esClient.transport.request).not.toHaveBeenCalled();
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
      'rejects %s on remember, forget, hasAny, and search before calling Elasticsearch',
      async (_, invalidScope, pattern) => {
        await expect(
          service.remember(invalidScope, { sessionId: 'session-1', content: 'note' })
        ).rejects.toThrow(pattern);
        await expect(service.forget(invalidScope, ['memory-1'])).rejects.toThrow(pattern);
        await expect(service.forget(invalidScope, [])).rejects.toThrow(pattern);
        await expect(service.hasAny(invalidScope, 'ops-memory')).rejects.toThrow(pattern);
        await expect(service.search(invalidScope, { query: 'pool' })).rejects.toThrow(pattern);

        expect(esClient.transport.request).not.toHaveBeenCalled();
      }
    );
  });

  describe('search', () => {
    beforeEach(() => {
      esClient.transport.request.mockResolvedValue({ took: 3, results: [] });
    });

    it('asks the recall API for the session memories in the caller scope', async () => {
      await expect(service.search(scope, { query: 'connection pool' })).resolves.toEqual([]);

      expect(esClient.transport.request).toHaveBeenCalledTimes(1);
      expect(esClient.transport.request).toHaveBeenCalledWith({
        method: 'POST',
        path: '/_context_engine/_recall',
        body: {
          space: 'default',
          user_id: 'jdoe',
          query: 'connection pool',
          include: ['session_memory'],
        },
      });
    });

    it('sends each session id once', async () => {
      await service.search(scope, { query: 'pool', sessionIds: ['s1', 's2', 's1'] });

      expect(esClient.transport.request).toHaveBeenCalledWith(
        expect.objectContaining({
          body: expect.objectContaining({ session_ids: ['s1', 's2'] }),
        })
      );
    });

    it('searches every session for an empty session id list, as when it is omitted', async () => {
      await service.search(scope, { query: 'pool', sessionIds: [] });

      const [{ body }] = esClient.transport.request.mock.calls[0];
      expect(body).not.toHaveProperty('session_ids');
    });

    it('maps the recalled memories in the order Elasticsearch ranked them', async () => {
      esClient.transport.request.mockResolvedValueOnce({
        took: 3,
        results: [
          {
            id: 'memory-2',
            session_id: 'session-2',
            source: 'session_memory',
            date: '2026-11-09T09:30:00.000Z',
            content: 'the pool limit was raised in 3.2.1',
            attributes: { incident: 'INC-4211' },
          },
          {
            id: 'memory-1',
            session_id: 'session-1',
            source: 'session_memory',
            date: '2026-11-09T09:00:00.000Z',
            content: 'checkout-service latency comes from the connection pool limit',
          },
        ],
      });

      await expect(service.search(scope, { query: 'pool' })).resolves.toEqual([
        {
          id: 'memory-2',
          sessionId: 'session-2',
          content: 'the pool limit was raised in 3.2.1',
          attributes: { incident: 'INC-4211' },
          revisedAt: '2026-11-09T09:30:00.000Z',
        },
        {
          id: 'memory-1',
          sessionId: 'session-1',
          content: 'checkout-service latency comes from the connection pool limit',
          attributes: {},
          revisedAt: '2026-11-09T09:00:00.000Z',
        },
      ]);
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
    ])('rethrows %s', async (_, error) => {
      esClient.transport.request.mockRejectedValueOnce(error);

      await expect(service.search(scope, { query: 'pool' })).rejects.toBe(error);
    });

    it.each<[string, { query: string; sessionIds?: string[] }, RegExp]>([
      ['an empty query', { query: '' }, /query/],
      ['a blank query', { query: '   ' }, /query/],
      ['a blank session id', { query: 'pool', sessionIds: ['s1', ' '] }, /session/],
      [
        'too many unique session ids',
        {
          query: 'pool',
          sessionIds: Array.from({ length: MAX_RECALL_SESSION_IDS + 1 }, (_, i) => `s${i}`),
        },
        /sessions/,
      ],
    ])('rejects %s before calling Elasticsearch', async (_, input, pattern) => {
      await expect(service.search(scope, input)).rejects.toThrow(pattern);
      expect(esClient.transport.request).not.toHaveBeenCalled();
    });

    it('counts a repeated session id once against the limit', async () => {
      const sessionIds = Array.from({ length: MAX_RECALL_SESSION_IDS }, (_, i) => `s${i}`);

      await service.search(scope, { query: 'pool', sessionIds: [...sessionIds, 's0'] });

      expect(esClient.transport.request).toHaveBeenCalledWith(
        expect.objectContaining({ body: expect.objectContaining({ session_ids: sessionIds }) })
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
});
