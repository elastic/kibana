/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { errors } from '@elastic/elasticsearch';
import { parse } from 'yaml';
import { elasticsearchClientMock } from '@kbn/core-elasticsearch-client-server-mocks';
import {
  DEFAULT_RECALL_TOKEN_BUDGET,
  MAX_RECALL_TOKEN_BUDGET,
  MIN_RECALL_TOKEN_BUDGET,
  type RecallFormat,
  type RecallJsonResponse,
  type RecallRequest,
  type RecallResponse,
  type RecallYamlResponse,
} from '@kbn/context-engine-common';
import type { AiIndexSearchResult } from '../ai_indices/data_read_service';
import type { SessionEventSearchResult, SessionEventsService } from '../session_events/types';
import type { SessionMemory, SessionMemoryService } from '../session_memory/types';
import { estimateTextTokens } from '../utils/estimate_tokens';
import { formatRecallResultsAsYaml } from './format';
import type { RecallReranker } from './reranker';
import {
  createRecallService,
  type RecallContext,
  type RecallRerankSettings,
  type RecallServiceResult,
} from './service';

const USER_ID = 'user-1';
const QUERY = 'deployment checklist';
const SPACE_ID = 'ops-space';

const memory = (overrides: Partial<SessionMemory> = {}): SessionMemory => ({
  id: 'memory-1',
  sessionId: 'session-1',
  userId: USER_ID,
  aiIndexIds: ['ops'],
  content: 'The checklist lives in the runbook',
  attributes: {},
  revisedAt: '2026-11-21T10:00:00.000Z',
  ...overrides,
});

const sessionEvent = (
  overrides: Partial<SessionEventSearchResult> = {}
): SessionEventSearchResult => ({
  id: 'event-1',
  sessionId: 'session-1',
  turnId: 'turn-1',
  userId: USER_ID,
  aiIndexIds: ['ops'],
  role: 'user',
  content: 'Where is the deployment checklist?',
  eventAt: '2026-11-21T09:55:00.000Z',
  ...overrides,
});

describe('createRecallService', () => {
  let search: jest.MockedFunction<RecallContext['aiIndexDataReadService']['search']>;
  let searchSessionMemories: jest.MockedFunction<SessionMemoryService['search']>;
  let searchSessionEvents: jest.MockedFunction<SessionEventsService['search']>;
  let rerank: jest.MockedFunction<RecallReranker['rerank']>;
  let rerankSettings: RecallRerankSettings;
  let getNow: jest.Mock<number, []>;

  const createService = () =>
    createRecallService({
      sessionMemoryService: { search: searchSessionMemories },
      sessionEventsService: { search: searchSessionEvents },
      reranker: { rerank },
      getNow,
    });

  function recall(
    overrides?: Omit<Partial<RecallRequest>, 'format'> & { format?: 'json' },
    spaceId?: string
  ): Promise<RecallServiceResult<RecallJsonResponse>>;
  function recall(
    overrides: Omit<Partial<RecallRequest>, 'format'> & { format: 'yaml' },
    spaceId?: string
  ): Promise<RecallServiceResult<RecallYamlResponse>>;
  function recall(
    overrides: Partial<RecallRequest>,
    spaceId?: string
  ): Promise<RecallServiceResult<RecallResponse>>;
  function recall(
    overrides: Partial<RecallRequest> = {},
    spaceId = SPACE_ID
  ): Promise<RecallServiceResult<RecallResponse>> {
    return createService().recall(
      { aiIndexDataReadService: { search }, spaceId, rerank: rerankSettings },
      { query: QUERY, user_id: USER_ID, include: ['ai_index:*'], ...overrides }
    );
  }

  beforeEach(() => {
    search = jest.fn();
    search.mockResolvedValue([]);
    searchSessionMemories = jest.fn();
    searchSessionMemories.mockResolvedValue([]);
    searchSessionEvents = jest.fn();
    searchSessionEvents.mockResolvedValue([]);
    rerank = jest.fn();
    rerank.mockImplementation(async ({ candidates }) => [...candidates]);
    rerankSettings = { enabled: true };
    getNow = jest.fn<number, []>().mockReturnValue(1_000);
  });

  describe('input validation', () => {
    it.each<[string, Partial<RecallRequest>, RegExp]>([
      ['a blank user_id', { user_id: '   ' }, /user_id/],
      ['a blank query', { query: '   ' }, /query/],
      ['an empty include', { include: [] }, /include/],
      ['an invalid include entry', { include: ['ai_index:Bad'] }, /Bad/],
      [
        'a token_budget below the minimum',
        { token_budget: MIN_RECALL_TOKEN_BUDGET - 1 },
        /token_budget/,
      ],
      [
        'a token_budget above the maximum',
        { token_budget: MAX_RECALL_TOKEN_BUDGET + 1 },
        /token_budget/,
      ],
      ['a fractional token_budget', { token_budget: 1500.5 }, /token_budget/],
      ['a NaN token_budget', { token_budget: Number.NaN }, /token_budget/],
      ['an infinite token_budget', { token_budget: Infinity }, /token_budget/],
    ])('rejects %s without searching', async (_label, overrides, pattern) => {
      await expect(recall(overrides)).rejects.toThrow(pattern);
      expect(search).not.toHaveBeenCalled();
      expect(searchSessionMemories).not.toHaveBeenCalled();
      expect(searchSessionEvents).not.toHaveBeenCalled();
      expect(rerank).not.toHaveBeenCalled();
    });

    it('rejects a blank spaceId without searching', async () => {
      await expect(
        recall({ include: ['session_events', 'session_memory', 'ai_index:*'] }, '  ')
      ).rejects.toThrow(/spaceId/);
      expect(search).not.toHaveBeenCalled();
      expect(searchSessionMemories).not.toHaveBeenCalled();
      expect(searchSessionEvents).not.toHaveBeenCalled();
      expect(rerank).not.toHaveBeenCalled();
    });
  });

  describe('AI index selection', () => {
    it('searches every AI index for ai_index:*', async () => {
      await recall({ include: ['session_events', 'ai_index:*', 'ai_index:ops'] });

      expect(search).toHaveBeenCalledTimes(1);
      expect(search).toHaveBeenCalledWith({ query: QUERY, userId: USER_ID, size: 67 });
    });

    it('searches only the named AI indices for ai_index:<id>', async () => {
      await recall({ include: ['ai_index:ops', 'ai_index:docs', 'ai_index:ops'] });

      expect(search).toHaveBeenCalledWith({
        query: QUERY,
        userId: USER_ID,
        aiIndexIds: ['ops', 'docs'],
        size: 100,
      });
    });

    it('does not search session stores unless include names them', async () => {
      await recall({ include: ['ai_index:*'] });

      expect(searchSessionMemories).not.toHaveBeenCalled();
      expect(searchSessionEvents).not.toHaveBeenCalled();
    });
  });

  describe('session memory', () => {
    it('searches only session memories for include ["session_memory"]', async () => {
      await recall({ include: ['session_memory'] });

      expect(searchSessionMemories).toHaveBeenCalledWith(
        { space: SPACE_ID, userId: USER_ID },
        { query: QUERY, size: 100 }
      );
      expect(search).not.toHaveBeenCalled();
      expect(searchSessionEvents).not.toHaveBeenCalled();
    });

    it('searches both session stores for include ["session_events", "session_memory"]', async () => {
      await recall({ include: ['session_events', 'session_memory'] });

      expect(searchSessionMemories).toHaveBeenCalledWith(
        { space: SPACE_ID, userId: USER_ID },
        { query: QUERY, size: 50 }
      );
      expect(searchSessionEvents).toHaveBeenCalledWith(
        { space: SPACE_ID, userId: USER_ID },
        { query: QUERY, size: 50 }
      );
      expect(search).not.toHaveBeenCalled();
    });

    it('narrows the memory search to session_ids and keeps them away from AI indices', async () => {
      await recall({ include: ['session_memory', 'ai_index:*'], session_ids: ['s1', 's2'] });

      expect(searchSessionMemories).toHaveBeenCalledWith(
        { space: SPACE_ID, userId: USER_ID },
        { query: QUERY, sessionIds: ['s1', 's2'], size: 33 }
      );
      expect(search).toHaveBeenCalledWith({ query: QUERY, userId: USER_ID, size: 67 });
      expect(searchSessionEvents).not.toHaveBeenCalled();
    });

    it('dates a memory by when it happened, or when it was saved if it has no such date', async () => {
      searchSessionMemories.mockResolvedValue([
        memory({ attributes: { incident: 'INC-4211' }, occurredAt: '2023-01-08T09:00:00.000Z' }),
        memory({ id: 'memory-2' }),
      ]);

      const {
        response: { results },
      } = await recall({ include: ['session_memory'] });

      expect(results[0]).toEqual(
        expect.objectContaining({
          date: '2023-01-08T09:00:00.000Z',
          attributes: { incident: 'INC-4211' },
        })
      );
      expect(results[1]).toEqual(expect.objectContaining({ date: '2026-11-21T10:00:00.000Z' }));
    });

    it('maps memories to session_memory results, leaving out empty attributes', async () => {
      const attributes = { incident: 'INC-4211' };
      searchSessionMemories.mockResolvedValue([
        memory({ attributes }),
        memory({ id: 'memory-2', sessionId: 'session-2', content: 'Rollbacks need approval' }),
      ]);

      const {
        response: { results },
      } = await recall({ include: ['session_memory'] });

      expect(results).toEqual([
        {
          id: 'memory-1',
          session_id: 'session-1',
          source: 'session_memory',
          date: '2026-11-21T10:00:00.000Z',
          content: 'The checklist lives in the runbook',
          attributes: { incident: 'INC-4211' },
        },
        {
          id: 'memory-2',
          session_id: 'session-2',
          source: 'session_memory',
          date: '2026-11-21T10:00:00.000Z',
          content: 'Rollbacks need approval',
        },
      ]);
      expect(results[0]).toHaveProperty('attributes');
      if ('attributes' in results[0]) {
        expect(results[0].attributes).not.toBe(attributes);
      }
      expect(results[1]).not.toHaveProperty('attributes');
    });

    it('propagates session memory search errors', async () => {
      const failure = new Error('memory search failed');
      searchSessionMemories.mockRejectedValue(failure);

      await expect(recall({ include: ['session_memory'] })).rejects.toBe(failure);
    });
  });

  describe('session events', () => {
    it('searches only session events for include ["session_events"]', async () => {
      await recall({ include: ['session_events'] });

      expect(searchSessionEvents).toHaveBeenCalledWith(
        { space: SPACE_ID, userId: USER_ID },
        { query: QUERY, size: 100 }
      );
      expect(search).not.toHaveBeenCalled();
      expect(searchSessionMemories).not.toHaveBeenCalled();
    });

    it('narrows both session stores to session_ids and keeps them away from AI indices', async () => {
      await recall({
        include: ['session_events', 'session_memory', 'ai_index:*'],
        session_ids: ['s1', 's2'],
      });

      expect(searchSessionEvents).toHaveBeenCalledWith(
        { space: SPACE_ID, userId: USER_ID },
        { query: QUERY, sessionIds: ['s1', 's2'], size: 25 }
      );
      expect(searchSessionMemories).toHaveBeenCalledWith(
        { space: SPACE_ID, userId: USER_ID },
        { query: QUERY, sessionIds: ['s1', 's2'], size: 25 }
      );
      expect(search).toHaveBeenCalledWith({ query: QUERY, userId: USER_ID, size: 50 });
    });

    it('maps user and assistant events to session_events results without attributes', async () => {
      searchSessionEvents.mockResolvedValue([
        sessionEvent(),
        sessionEvent({
          id: 'event-2',
          sessionId: 'session-2',
          role: 'assistant',
          content: 'Check the release runbook before deploying.',
          eventAt: '2026-11-21T09:56:00.000Z',
        }),
      ]);

      const {
        response: { results },
      } = await recall({ include: ['session_events'] });

      expect(results).toEqual([
        {
          id: 'event-1',
          session_id: 'session-1',
          source: 'session_events',
          date: '2026-11-21T09:55:00.000Z',
          role: 'user',
          content: 'Where is the deployment checklist?',
        },
        {
          id: 'event-2',
          session_id: 'session-2',
          source: 'session_events',
          date: '2026-11-21T09:56:00.000Z',
          role: 'assistant',
          content: 'Check the release runbook before deploying.',
        },
      ]);
      expect(results[0]).not.toHaveProperty('attributes');
      expect(results[1]).not.toHaveProperty('attributes');
    });

    it('searches AI indices, session memory, and session events concurrently', async () => {
      let resolveAiIndices: (results: AiIndexSearchResult[]) => void = () => {};
      let resolveMemories: (results: SessionMemory[]) => void = () => {};
      let resolveEvents: (results: SessionEventSearchResult[]) => void = () => {};
      search.mockReturnValue(new Promise((resolve) => (resolveAiIndices = resolve)));
      searchSessionMemories.mockReturnValue(new Promise((resolve) => (resolveMemories = resolve)));
      searchSessionEvents.mockReturnValue(new Promise((resolve) => (resolveEvents = resolve)));

      const pending = recall({ include: ['session_events', 'session_memory', 'ai_index:*'] });
      await Promise.resolve();

      expect(search).toHaveBeenCalledTimes(1);
      expect(searchSessionMemories).toHaveBeenCalledTimes(1);
      expect(searchSessionEvents).toHaveBeenCalledTimes(1);

      resolveEvents([sessionEvent()]);
      resolveMemories([memory()]);
      resolveAiIndices([{ id: 'ki-1', aiIndexId: 'ops', content: 'Deployments need a ticket' }]);
      const {
        response: { results },
      } = await pending;

      expect(results).toHaveLength(3);
      expect(results.map(({ id, source }) => [id, source])).toEqual(
        expect.arrayContaining([
          ['ki-1', 'ai_index:ops'],
          ['memory-1', 'session_memory'],
          ['event-1', 'session_events'],
        ])
      );
    });

    it('propagates session events search errors', async () => {
      const failure = new Error('session events search failed');
      searchSessionEvents.mockRejectedValue(failure);

      await expect(recall({ include: ['session_events'] })).rejects.toBe(failure);
    });
  });

  describe('results', () => {
    it('maps AI index search results to recall results in order', async () => {
      const searchResults: AiIndexSearchResult[] = [
        {
          id: 'ki-1',
          aiIndexId: 'ops',
          date: '2026-11-20T10:00:00.000Z',
          content: 'Deployments require a change ticket',
          attributes: { service: 'checkout', tags: ['deploy'] },
        },
        { id: 'ki-2', aiIndexId: 'docs', content: 'Run the checklist before deploying' },
      ];
      search.mockResolvedValue(searchResults);

      const {
        response: { results },
      } = await recall();

      expect(results).toEqual([
        {
          id: 'ki-1',
          source: 'ai_index:ops',
          date: '2026-11-20T10:00:00.000Z',
          content: 'Deployments require a change ticket',
          attributes: { service: 'checkout', tags: ['deploy'] },
        },
        { id: 'ki-2', source: 'ai_index:docs', content: 'Run the checklist before deploying' },
      ]);
      expect(results[1]).not.toHaveProperty('date');
      expect(results[1]).not.toHaveProperty('attributes');
    });

    it('measures took_ms from the start of the recall', async () => {
      getNow.mockReturnValueOnce(1_000).mockReturnValueOnce(1_250);

      await expect(recall()).resolves.toMatchObject({
        response: { results: [], took_ms: 250 },
      });
    });

    it('clamps took_ms to zero when the clock goes backwards', async () => {
      getNow.mockReturnValueOnce(1_000).mockReturnValueOnce(900);

      await expect(recall()).resolves.toMatchObject({
        response: { results: [], took_ms: 0 },
      });
    });

    it('defaults to the system clock', async () => {
      const { response } = await createRecallService({
        sessionMemoryService: { search: searchSessionMemories },
        sessionEventsService: { search: searchSessionEvents },
        reranker: { rerank },
      }).recall(
        { aiIndexDataReadService: { search }, spaceId: SPACE_ID, rerank: rerankSettings },
        { query: QUERY, user_id: USER_ID, include: ['ai_index:*'] }
      );

      expect(response.took_ms).toBeGreaterThanOrEqual(0);
    });
  });

  it('propagates search errors', async () => {
    const failure = new Error('cluster unavailable');
    search.mockRejectedValue(failure);

    await expect(recall()).rejects.toBe(failure);
  });

  describe('candidate pool', () => {
    it.each<[RecallRequest['include'], { events: number[]; memory: number[]; ai: number[] }]>([
      [['session_events'], { events: [100], memory: [], ai: [] }],
      [['session_memory'], { events: [], memory: [100], ai: [] }],
      [['ai_index:*'], { events: [], memory: [], ai: [100] }],
      [['session_events', 'session_memory'], { events: [50], memory: [50], ai: [] }],
      [['session_events', 'ai_index:ops', 'ai_index:docs'], { events: [33], memory: [], ai: [67] }],
      [['session_memory', 'ai_index:*'], { events: [], memory: [33], ai: [67] }],
      [
        ['session_events', 'session_memory', 'ai_index:ops', 'ai_index:docs'],
        { events: [25], memory: [25], ai: [50] },
      ],
    ])('splits 100 candidates for include %j', async (include, expected) => {
      await recall({ include });

      expect({
        events: searchSessionEvents.mock.calls.map(([, { size }]) => size),
        memory: searchSessionMemories.mock.calls.map(([, { size }]) => size),
        ai: search.mock.calls.map(([{ size }]) => size),
      }).toEqual(expected);
    });
  });

  describe('reranking', () => {
    const crossStoreCandidates = () => {
      search.mockResolvedValue([
        { id: 'ki-1', aiIndexId: 'ops', content: 'Deployments need a ticket' },
      ]);
      searchSessionMemories.mockResolvedValue([memory()]);
      searchSessionEvents.mockResolvedValue([sessionEvent()]);
    };
    const allStores: RecallRequest['include'] = ['session_events', 'session_memory', 'ai_index:*'];

    it('reranks the candidates of every store together and returns them in the reranked order', async () => {
      crossStoreCandidates();
      const rankedIds = ['event-1', 'ki-1', 'memory-1'];
      rerank.mockImplementation(async ({ candidates }) =>
        [...candidates].sort((a, b) => rankedIds.indexOf(a.id) - rankedIds.indexOf(b.id))
      );

      const {
        response: { results },
      } = await recall({ include: allStores });

      expect(rerank).toHaveBeenCalledTimes(1);
      const [[{ query, candidates }]] = rerank.mock.calls;
      expect(query).toBe(QUERY);
      expect(candidates.map(({ id }) => id).sort()).toEqual(['event-1', 'ki-1', 'memory-1']);
      expect(results.map(({ id, source }) => [id, source])).toEqual([
        ['event-1', 'session_events'],
        ['ki-1', 'ai_index:ops'],
        ['memory-1', 'session_memory'],
      ]);
    });

    it('reranks with the configured inference ID', async () => {
      crossStoreCandidates();
      rerankSettings = { enabled: true, inferenceId: 'my-reranker' };

      await recall({ include: allStores });

      expect(rerank).toHaveBeenCalledWith(expect.objectContaining({ inferenceId: 'my-reranker' }));
    });

    it('merges the stores by reciprocal rank when reranking is disabled', async () => {
      search.mockResolvedValue([
        { id: 'ki-1', aiIndexId: 'ops', content: 'Deployments need a ticket' },
        { id: 'ki-2', aiIndexId: 'ops', content: 'Rollbacks need approval' },
      ]);
      searchSessionMemories.mockResolvedValue([memory()]);
      searchSessionEvents.mockResolvedValue([sessionEvent()]);
      rerankSettings = { enabled: false };

      const {
        response: { results },
      } = await recall({ include: allStores });

      expect(rerank).not.toHaveBeenCalled();
      expect(results.map(({ id }) => id)).toEqual(['ki-1', 'memory-1', 'event-1', 'ki-2']);
    });

    it.each([
      ['a generic error', new Error('no rerank endpoint')],
      [
        'an Elasticsearch 429',
        new errors.ResponseError(
          elasticsearchClientMock.createApiResponse({
            statusCode: 429,
            body: { error: { type: 'es_rejected_execution_exception', reason: 'too many' } },
          })
        ),
      ],
    ])('propagates %s from the reranker', async (_name, failure) => {
      crossStoreCandidates();
      rerank.mockRejectedValue(failure);

      await expect(recall({ include: allStores })).rejects.toBe(failure);
    });

    it('measures took_ms across the searches and the reranking', async () => {
      let now = 1_000;
      getNow.mockImplementation(() => now);
      crossStoreCandidates();
      searchSessionEvents.mockImplementation(async () => {
        now += 100;
        return [sessionEvent()];
      });
      rerank.mockImplementation(async ({ candidates }) => {
        now += 250;
        return [...candidates];
      });

      await expect(recall({ include: allStores })).resolves.toMatchObject({
        response: { took_ms: 350 },
      });
    });
  });

  describe('token budget', () => {
    const sizedAiIndexResult = (id: string, tokens: number): AiIndexSearchResult => {
      const shellLength = JSON.stringify({ id, source: 'ai_index:ops', content: '' }).length;
      return {
        id,
        aiIndexId: 'ops',
        content: 'x'.repeat(tokens * 4 - shellLength),
      };
    };

    it('defaults to DEFAULT_RECALL_TOKEN_BUDGET when token_budget is omitted', async () => {
      expect(DEFAULT_RECALL_TOKEN_BUDGET).toBe(6000);
      search.mockResolvedValue([
        sizedAiIndexResult('ki-1', 2000),
        sizedAiIndexResult('ki-2', 2000),
        sizedAiIndexResult('ki-3', 2000),
        sizedAiIndexResult('ki-4', 20),
      ]);
      const rankedIds = ['ki-3', 'ki-1', 'ki-2', 'ki-4'];
      rerank.mockImplementation(async ({ candidates }) =>
        [...candidates].sort((a, b) => rankedIds.indexOf(a.id) - rankedIds.indexOf(b.id))
      );

      const {
        response: { results },
      } = await recall();

      expect(results.map(({ id }) => id)).toEqual(['ki-3', 'ki-1', 'ki-2']);
    });

    it('applies an explicit token_budget after reranking the full candidate pool', async () => {
      search.mockResolvedValue([
        sizedAiIndexResult('ki-1', 400),
        sizedAiIndexResult('ki-2', 400),
        sizedAiIndexResult('ki-3', 400),
        sizedAiIndexResult('ki-4', 400),
      ]);
      const rankedIds = ['ki-4', 'ki-2', 'ki-1', 'ki-3'];
      rerank.mockImplementation(async ({ candidates }) =>
        [...candidates].sort((a, b) => rankedIds.indexOf(a.id) - rankedIds.indexOf(b.id))
      );

      const {
        response: { results },
      } = await recall({ token_budget: 1000 });

      expect(rerank).toHaveBeenCalledTimes(1);
      expect(rerank.mock.calls[0][0].candidates.map(({ id }) => id)).toEqual([
        'ki-1',
        'ki-2',
        'ki-3',
        'ki-4',
      ]);
      expect(results.map(({ id }) => id)).toEqual(['ki-4', 'ki-2']);
    });

    it('returns the top-ranked result even when it alone exceeds token_budget', async () => {
      search.mockResolvedValue([sizedAiIndexResult('ki-1', 1200), sizedAiIndexResult('ki-2', 50)]);

      const {
        response: { results },
      } = await recall({ token_budget: MIN_RECALL_TOKEN_BUDGET });

      expect(results.map(({ id }) => id)).toEqual(['ki-1']);
    });
  });

  describe('response format', () => {
    const context = (): RecallContext => ({
      aiIndexDataReadService: { search },
      spaceId: SPACE_ID,
      rerank: rerankSettings,
    });

    it('defaults to json and accepts explicit json format', async () => {
      search.mockResolvedValue([
        { id: 'ki-1', aiIndexId: 'ops', content: 'Deployments require a change ticket' },
      ]);
      const service = createService();

      const defaultResult: RecallServiceResult<RecallJsonResponse> = await service.recall(
        context(),
        {
          query: QUERY,
          user_id: USER_ID,
          include: ['ai_index:*'],
        }
      );
      const explicitJsonResult: RecallServiceResult<RecallJsonResponse> = await service.recall(
        context(),
        {
          query: QUERY,
          user_id: USER_ID,
          include: ['ai_index:*'],
          format: 'json',
        }
      );

      expect(defaultResult.response.results).toEqual([
        { id: 'ki-1', source: 'ai_index:ops', content: 'Deployments require a change ticket' },
      ]);
      expect(explicitJsonResult).toEqual(defaultResult);
    });

    it('renders results as YAML with took_ms when format is yaml', async () => {
      search.mockResolvedValue([
        {
          id: 'ki-1',
          aiIndexId: 'ops',
          date: '2026-11-20T10:00:00.000Z',
          content: 'Deployments require a change ticket',
          attributes: { service: 'checkout' },
        },
      ]);
      searchSessionMemories.mockResolvedValue([memory({ attributes: { incident: 'INC-4211' } })]);
      searchSessionEvents.mockResolvedValue([sessionEvent()]);
      getNow.mockReturnValueOnce(1_000).mockReturnValueOnce(1_175);

      const { response }: RecallServiceResult<RecallYamlResponse> = await createService().recall(
        context(),
        {
          query: QUERY,
          user_id: USER_ID,
          include: ['session_events', 'session_memory', 'ai_index:*'],
          format: 'yaml',
        }
      );

      const expectedResults = [
        {
          id: 'ki-1',
          source: 'ai_index:ops',
          date: '2026-11-20T10:00:00.000Z',
          content: 'Deployments require a change ticket',
          attributes: { service: 'checkout' },
        },
        {
          id: 'memory-1',
          session_id: 'session-1',
          source: 'session_memory',
          date: '2026-11-21T10:00:00.000Z',
          content: 'The checklist lives in the runbook',
          attributes: { incident: 'INC-4211' },
        },
        {
          id: 'event-1',
          session_id: 'session-1',
          source: 'session_events',
          date: '2026-11-21T09:55:00.000Z',
          role: 'user',
          content: 'Where is the deployment checklist?',
        },
      ] as const;

      expect(response).toEqual({
        context: formatRecallResultsAsYaml(expectedResults),
        took_ms: 175,
      });
      expect(parse(response.context)).toEqual({ results: expectedResults });
    });

    it('returns an empty YAML results list when nothing matches and clamps took_ms to zero', async () => {
      getNow.mockReturnValueOnce(1_000).mockReturnValueOnce(950);

      const { response }: RecallServiceResult<RecallYamlResponse> = await createService().recall(
        context(),
        {
          query: QUERY,
          user_id: USER_ID,
          include: ['ai_index:*'],
          format: 'yaml',
        }
      );

      expect(response).toEqual({ context: 'results: []\n', took_ms: 0 });
    });

    it('packs token_budget against the requested format', async () => {
      const escapedBlock = [
        '```json',
        ...Array.from(
          { length: 24 },
          (_, index) =>
            `{"idx":${index},"path":"C:\\\\app\\\\svc\\\\config","note":"check \\"pool\\" limit"}`
        ),
        '```',
      ].join('\n');
      search.mockResolvedValue([
        { id: 'ki-1', aiIndexId: 'ops', content: escapedBlock },
        { id: 'ki-2', aiIndexId: 'ops', content: escapedBlock },
      ]);
      const service = createService();

      const { response: jsonResponse } = await service.recall(context(), {
        query: QUERY,
        user_id: USER_ID,
        include: ['ai_index:*'],
        token_budget: 1100,
        format: 'json',
      });
      const { response: yamlResponse } = await service.recall(context(), {
        query: QUERY,
        user_id: USER_ID,
        include: ['ai_index:*'],
        token_budget: 1100,
        format: 'yaml',
      });

      expect(jsonResponse.results.map(({ id }) => id)).toEqual(['ki-1']);
      expect(parse(yamlResponse.context).results.map(({ id }: { id: string }) => id)).toEqual([
        'ki-1',
        'ki-2',
      ]);
    });

    it.each<RecallFormat>(['json', 'yaml'])(
      'supports dynamic RecallFormat overload for %s',
      async (format) => {
        search.mockResolvedValue([{ id: 'ki-1', aiIndexId: 'ops', content: 'Match' }]);

        const { response }: RecallServiceResult<RecallResponse> = await createService().recall(
          context(),
          {
            query: QUERY,
            user_id: USER_ID,
            include: ['ai_index:*'],
            format,
          }
        );

        if (format === 'yaml') {
          expect('context' in response).toBe(true);
        } else {
          expect('results' in response).toBe(true);
        }
      }
    );
  });

  describe('stats', () => {
    it('reports store counts and tokensReturned across multiple stores in json mode', async () => {
      search.mockResolvedValue([
        { id: 'ki-1', aiIndexId: 'ops', content: 'Deployments require a ticket' },
        { id: 'ki-2', aiIndexId: 'docs', content: 'Verify canary health after rollout' },
      ]);
      searchSessionMemories.mockResolvedValue([memory()]);
      searchSessionEvents.mockResolvedValue([sessionEvent(), sessionEvent({ id: 'event-2' })]);

      const { response, stats } = await recall({
        include: ['session_events', 'session_memory', 'ai_index:*'],
        format: 'json',
      });

      const expectedTokens = response.results.reduce(
        (sum, item) => sum + estimateTextTokens(JSON.stringify(item)),
        0
      );
      expect(stats).toEqual({
        tokensReturned: expectedTokens,
        candidatesReranked: { total: 5, sessionEvents: 2, sessionMemory: 1, aiIndex: 2 },
        resultsReturned: { total: 5, sessionEvents: 2, sessionMemory: 1, aiIndex: 2 },
      });
    });

    it.each<
      [
        string,
        RecallRequest['include'],
        () => void,
        { total: number; sessionEvents: number; sessionMemory: number; aiIndex: number },
      ]
    >([
      [
        'session_events only',
        ['session_events'],
        () => {
          searchSessionEvents.mockResolvedValue([sessionEvent()]);
        },
        { total: 1, sessionEvents: 1, sessionMemory: 0, aiIndex: 0 },
      ],
      [
        'session_memory only',
        ['session_memory'],
        () => {
          searchSessionMemories.mockResolvedValue([memory(), memory({ id: 'memory-2' })]);
        },
        { total: 2, sessionEvents: 0, sessionMemory: 2, aiIndex: 0 },
      ],
      [
        'ai_index only',
        ['ai_index:*'],
        () => {
          search.mockResolvedValue([{ id: 'ki-1', aiIndexId: 'ops', content: 'Runbook' }]);
        },
        { total: 1, sessionEvents: 0, sessionMemory: 0, aiIndex: 1 },
      ],
    ])('reports zero for omitted stores on %s recalls', async (_label, include, setup, counts) => {
      setup();

      const { stats } = await recall({ include });

      expect(stats.candidatesReranked).toEqual(counts);
      expect(stats.resultsReturned).toEqual(counts);
      expect(stats.tokensReturned).toBeGreaterThan(0);
    });

    it.each<RecallFormat>(['json', 'yaml'])(
      'reports 0 tokens and zero counts for an empty %s recall',
      async (format) => {
        const { stats } = await recall({
          include: ['session_events', 'session_memory', 'ai_index:*'],
          format,
        });

        expect(stats).toEqual({
          tokensReturned: 0,
          candidatesReranked: { total: 0, sessionEvents: 0, sessionMemory: 0, aiIndex: 0 },
          resultsReturned: { total: 0, sessionEvents: 0, sessionMemory: 0, aiIndex: 0 },
        });
      }
    );

    it('separates candidatesReranked from resultsReturned when token_budget truncates results', async () => {
      const largeContent = 'x'.repeat(2_000);
      search.mockResolvedValue([
        { id: 'ki-1', aiIndexId: 'ops', content: largeContent },
        { id: 'ki-2', aiIndexId: 'docs', content: largeContent },
      ]);
      searchSessionMemories.mockResolvedValue([memory({ content: largeContent })]);
      searchSessionEvents.mockResolvedValue([sessionEvent({ content: largeContent })]);
      const rankedIds = ['event-1', 'ki-1', 'memory-1', 'ki-2'];
      rerank.mockImplementation(async ({ candidates }) =>
        [...candidates].sort((a, b) => rankedIds.indexOf(a.id) - rankedIds.indexOf(b.id))
      );

      const { response, stats } = await recall({
        include: ['session_events', 'session_memory', 'ai_index:*'],
        token_budget: 1_200,
        format: 'json',
      });

      expect(response.results.map(({ id }) => id)).toEqual(['event-1', 'ki-1']);
      expect(stats).toEqual({
        tokensReturned: response.results.reduce(
          (sum, item) => sum + estimateTextTokens(JSON.stringify(item)),
          0
        ),
        candidatesReranked: { total: 4, sessionEvents: 1, sessionMemory: 1, aiIndex: 2 },
        resultsReturned: { total: 2, sessionEvents: 1, sessionMemory: 0, aiIndex: 1 },
      });
    });

    it('reports tokensReturned matching the rendered YAML context in yaml mode', async () => {
      search.mockResolvedValue([
        { id: 'ki-1', aiIndexId: 'ops', content: 'Deployments require a ticket' },
      ]);
      searchSessionMemories.mockResolvedValue([memory()]);
      searchSessionEvents.mockResolvedValue([sessionEvent()]);

      const { response, stats } = await recall({
        include: ['session_events', 'session_memory', 'ai_index:*'],
        format: 'yaml',
      });

      expect(stats).toEqual({
        tokensReturned: estimateTextTokens(response.context),
        candidatesReranked: { total: 3, sessionEvents: 1, sessionMemory: 1, aiIndex: 1 },
        resultsReturned: { total: 3, sessionEvents: 1, sessionMemory: 1, aiIndex: 1 },
      });
    });
  });
});
