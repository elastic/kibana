/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { RecallRequest } from '@kbn/context-engine-common';
import { elasticsearchServiceMock } from '@kbn/core/server/mocks';
import type { AiIndexItem } from '../../common/http_api/ai_indices';
import { createRecallService, type RecallContext } from './service';

const USER_ID = 'user-1';
const QUERY = 'deployment checklist';
const SPACE_ID = 'ops-space';

const aiIndex = (id: string) => ({ id } as AiIndexItem);

const reranked = [
  {
    id: 'event-1',
    session_id: 'session-1',
    source: 'session_events',
    date: '2026-11-21T09:55:00.000Z',
    role: 'user',
    content: 'Where is the deployment checklist?',
  },
  {
    id: 'ki-1',
    source: 'ai_index:ops',
    date: '2026-11-20T00:00:00.000Z',
    content: 'Deployment checklist',
    attributes: { team: 'ops' },
  },
  {
    id: 'memory-1',
    session_id: 'session-1',
    source: 'session_memory',
    date: '2026-11-21T10:00:00.000Z',
    content: 'The checklist lives in the runbook',
  },
];

describe('createRecallService', () => {
  const esClient = elasticsearchServiceMock.createElasticsearchClient();
  let list: jest.MockedFunction<RecallContext['aiIndexDataReadService']['list']>;
  let getNow: jest.Mock<number, []>;

  const recall = (overrides: Partial<RecallRequest> = {}, spaceId = SPACE_ID) =>
    createRecallService({ esClient, getNow }).recall(
      { aiIndexDataReadService: { list }, spaceId },
      { query: QUERY, user_id: USER_ID, include: ['ai_index:*'], ...overrides }
    );
  const sentBody = () =>
    (esClient.transport.request.mock.calls[0][0] as { body: Record<string, unknown> }).body;

  beforeEach(() => {
    esClient.transport.request.mockReset();
    esClient.transport.request.mockResolvedValue({ took: 3, results: [] });
    list = jest.fn();
    list.mockResolvedValue([aiIndex('ops'), aiIndex('docs')]);
    getNow = jest.fn();
    getNow.mockReturnValueOnce(1000).mockReturnValue(1042);
  });

  describe('validation', () => {
    it.each([
      ['a blank user_id', { user_id: '  ' }, /user_id/],
      ['a blank query', { query: '  ' }, /query/],
      ['an empty include', { include: [] }, /include/],
    ])('rejects %s without calling Elasticsearch', async (_label, overrides, pattern) => {
      await expect(recall(overrides as Partial<RecallRequest>)).rejects.toThrow(pattern);
      expect(list).not.toHaveBeenCalled();
      expect(esClient.transport.request).not.toHaveBeenCalled();
    });

    it('rejects a blank spaceId without calling Elasticsearch', async () => {
      await expect(recall({}, ' ')).rejects.toThrow(/spaceId/);
      expect(esClient.transport.request).not.toHaveBeenCalled();
    });
  });

  describe('stores', () => {
    it('recalls from every AI index the caller can read for ai_index:*', async () => {
      await recall();

      expect(list).toHaveBeenCalledWith();
      expect(esClient.transport.request).toHaveBeenCalledTimes(1);
      expect(esClient.transport.request).toHaveBeenCalledWith({
        method: 'POST',
        path: '/_context_engine/_recall',
        body: {
          space: SPACE_ID,
          user_id: USER_ID,
          query: QUERY,
          include: ['ai_index:ops', 'ai_index:docs'],
        },
      });
    });

    it('recalls only from the named AI indices the caller can read', async () => {
      list.mockResolvedValue([aiIndex('ops')]);

      await recall({ include: ['ai_index:ops', 'ai_index:secret'] });

      expect(list).toHaveBeenCalledWith(['ops', 'secret']);
      expect(sentBody().include).toEqual(['ai_index:ops']);
    });

    it('sends the session stores and the readable AI indices in one request', async () => {
      await recall({
        include: ['session_events', 'ai_index:*', 'session_memory'],
        session_ids: ['s1', 's2'],
        token_budget: 2000,
      });

      expect(esClient.transport.request).toHaveBeenCalledTimes(1);
      expect(sentBody()).toEqual({
        space: SPACE_ID,
        user_id: USER_ID,
        query: QUERY,
        include: ['session_memory', 'session_events', 'ai_index:ops', 'ai_index:docs'],
        session_ids: ['s1', 's2'],
        token_budget: 2000,
      });
    });

    it('does not list AI indices when include names only session stores', async () => {
      await recall({ include: ['session_memory'] });

      expect(list).not.toHaveBeenCalled();
      expect(sentBody().include).toEqual(['session_memory']);
    });

    it('returns nothing without calling Elasticsearch when the caller can read no requested store', async () => {
      list.mockResolvedValue([]);

      await expect(recall({ include: ['ai_index:secret'] })).resolves.toEqual({
        results: [],
        took_ms: 42,
      });
      expect(esClient.transport.request).not.toHaveBeenCalled();
    });
  });

  it('returns the results in the order Elasticsearch reranked them', async () => {
    esClient.transport.request.mockResolvedValue({ took: 30, results: reranked });

    await expect(
      recall({ include: ['session_events', 'session_memory', 'ai_index:ops'] })
    ).resolves.toEqual({ results: reranked, took_ms: 42 });
  });

  it('propagates listing and recall errors', async () => {
    const listFailure = new Error('registry unavailable');
    list.mockRejectedValueOnce(listFailure);
    await expect(recall()).rejects.toBe(listFailure);

    const recallFailure = new Error('rerank endpoint unavailable');
    esClient.transport.request.mockRejectedValueOnce(recallFailure);
    await expect(recall()).rejects.toBe(recallFailure);
  });
});
