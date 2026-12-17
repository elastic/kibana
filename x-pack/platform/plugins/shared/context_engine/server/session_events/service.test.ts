/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { errors } from '@elastic/elasticsearch';
import type {
  BulkResponse,
  BulkResponseItem,
  SearchResponse,
} from '@elastic/elasticsearch/lib/api/types';
import { elasticsearchServiceMock } from '@kbn/core/server/mocks';
import { elasticsearchClientMock } from '@kbn/core-elasticsearch-client-server-mocks';
import {
  MAX_RECALL_SESSION_IDS,
  MAX_SESSION_EVENTS_SEARCH_RESPONSE_BYTES,
  MAX_SESSION_EVENTS_SEARCH_SIZE,
} from '../../common/constants';
import { isSemanticSearchAvailable } from '../utils/semantic_search_availability';
import { SESSION_EVENTS_DATA_STREAM } from './data_streams';
import { createSessionEventsService } from './service';
import type { SessionEventInput, SessionEventsScope, StoredSessionEvent } from './types';

jest.mock('../utils/semantic_search_availability');

const isSemanticSearchAvailableMock = jest.mocked(isSemanticSearchAvailable);

const NOW = new Date('2026-11-16T10:00:00.000Z');
const scope: SessionEventsScope = { space: 'default', userId: 'jdoe' };
const base = { turn_id: 'turn-1', event_at: '2026-11-16T09:59:00.000Z' };

const STRICT_TEMPLATE_FIELDS = [
  '@timestamp',
  'event_at',
  'id',
  'seq',
  'space',
  'ai_index_id',
  'session_id',
  'turn_id',
  'user_id',
  'type',
  'content',
  'tool_name',
  'status',
  'raw',
];

const created: BulkResponseItem = { _index: '.ds-events', status: 201, result: 'created' };
const inferenceFailure: BulkResponseItem = {
  _index: '.ds-events',
  status: 400,
  error: {
    type: 'inference_exception',
    reason: 'Exception when running inference',
    caused_by: { type: 'status_exception', reason: 'Inference endpoint is unavailable' },
  },
};
const versionConflict: BulkResponseItem = {
  _index: '.ds-events',
  status: 409,
  error: { type: 'version_conflict_engine_exception', reason: 'document already exists' },
};

const bulkResponse = (items: BulkResponseItem[]): BulkResponse => ({
  errors: items.some(({ error }) => error !== undefined),
  took: 1,
  items: items.map((create) => ({ create })),
});

describe('createSessionEventsService', () => {
  const esClient = elasticsearchServiceMock.createElasticsearchClient();
  const service = createSessionEventsService(esClient);

  const save = async (
    events: readonly SessionEventInput[],
    { sessionId = 'session-1', aiIndexIds = ['ops-memory'], saveScope = scope } = {}
  ) => {
    esClient.bulk.mockResolvedValueOnce(bulkResponse(events.map(() => created)));
    const { results } = await service.saveEvents(saveScope, { sessionId, aiIndexIds, events });
    const [request] = esClient.bulk.mock.calls[esClient.bulk.mock.calls.length - 1];
    const operations = request.operations ?? [];
    return {
      request,
      results,
      actions: operations.filter((_, index) => index % 2 === 0),
      documents: operations.filter((_, index) => index % 2 === 1) as StoredSessionEvent[],
    };
  };

  const saveOne = async (event: SessionEventInput): Promise<StoredSessionEvent> => {
    const { documents } = await save([event]);
    return documents[0];
  };

  beforeAll(() => {
    jest.useFakeTimers({ now: NOW });
  });

  afterAll(() => {
    jest.useRealTimers();
  });

  beforeEach(() => {
    esClient.bulk.mockReset();
  });

  it('writes one document per event from the scope, the input and the event', async () => {
    const event: SessionEventInput = {
      ...base,
      type: 'tool',
      id: 'event-1',
      seq: 3,
      tool_call_id: 'call-1',
      tool_name: 'search',
      result: '{"hits":2}',
      status: 'successful',
    };

    expect(await saveOne(event)).toEqual({
      '@timestamp': NOW.toISOString(),
      event_at: base.event_at,
      id: 'event-1',
      seq: 3,
      space: 'default',
      ai_index_id: ['ops-memory'],
      session_id: 'session-1',
      turn_id: 'turn-1',
      user_id: 'jdoe',
      type: 'tool',
      tool_name: 'search',
      status: 'successful',
      raw: event,
    });
  });

  it('sends one bulk request of create operations that must target a data stream', async () => {
    const { request, actions } = await save([
      { ...base, type: 'meta', id: 'event-1' },
      { ...base, type: 'meta', id: 'event-2' },
    ]);

    expect(esClient.bulk).toHaveBeenCalledTimes(1);
    expect(request.refresh).toBeUndefined();
    expect(request.require_data_stream).toBe(true);
    expect(actions).toEqual([
      { create: { _index: SESSION_EVENTS_DATA_STREAM } },
      { create: { _index: SESSION_EVENTS_DATA_STREAM } },
    ]);
  });

  it('defaults the AI index ids to none and leaves out a missing seq', async () => {
    esClient.bulk.mockResolvedValueOnce(bulkResponse([created]));
    await service.saveEvents(scope, {
      sessionId: 'session-1',
      events: [{ ...base, type: 'meta', id: 'event-1' }],
    });

    const [document] = (esClient.bulk.mock.calls[0][0].operations ?? []).slice(1);
    expect(document).toMatchObject({ ai_index_id: [] });
    expect(document).not.toHaveProperty('seq');
  });

  describe('content', () => {
    it('is indexed for user and assistant events', async () => {
      expect(
        await saveOne({ ...base, type: 'user', id: 'e1', content: 'Why is it slow?' })
      ).toEqual(expect.objectContaining({ content: 'Why is it slow?' }));
      expect(
        await saveOne({ ...base, type: 'assistant', id: 'e2', content: 'The pool is full.' })
      ).toEqual(expect.objectContaining({ content: 'The pool is full.' }));
    });

    it('is kept only in raw for reasoning events', async () => {
      const event: SessionEventInput = {
        ...base,
        type: 'reasoning',
        id: 'e1',
        content: 'Check the pool first.',
      };
      const document = await saveOne(event);

      expect(document).not.toHaveProperty('content');
      expect(document.raw).toEqual(event);
    });

    it('is left out of an assistant event without content', async () => {
      expect(await saveOne({ ...base, type: 'assistant', id: 'e1' })).not.toHaveProperty('content');
    });
  });

  describe('tool_name', () => {
    it('lists each tool an assistant event calls once', async () => {
      const document = await saveOne({
        ...base,
        type: 'assistant',
        id: 'e1',
        content: 'Searching both indices.',
        tool_calls: [
          { id: 'call-1', name: 'search', args: '{"index":"logs"}' },
          { id: 'call-2', name: 'search', args: '{"index":"metrics"}' },
          { id: 'call-3', name: 'fetch' },
        ],
      });

      expect(document).toHaveProperty('tool_name', ['search', 'fetch']);
      expect(document).toHaveProperty('content', 'Searching both indices.');
    });

    it('is left out of an assistant event without calls', async () => {
      expect(await saveOne({ ...base, type: 'assistant', id: 'e1' })).not.toHaveProperty(
        'tool_name'
      );
      expect(
        await saveOne({ ...base, type: 'assistant', id: 'e2', tool_calls: [] })
      ).not.toHaveProperty('tool_name');
    });

    it("is the tool event's own tool name", async () => {
      const document = await saveOne({
        ...base,
        type: 'tool',
        id: 'e1',
        tool_call_id: 'call-from-an-earlier-request',
        tool_name: 'fetch',
      });

      expect(document).toHaveProperty('tool_name', 'fetch');
    });
  });

  describe('status', () => {
    const toolEvent = {
      ...base,
      type: 'tool' as const,
      id: 'e1',
      tool_call_id: 'c1',
      tool_name: 'search',
    };

    it.each(['successful', 'failed'] as const)('keeps %s on a tool event', async (status) => {
      expect(await saveOne({ ...toolEvent, status })).toHaveProperty('status', status);
    });

    it('is unknown on a tool event whose outcome is null or missing', async () => {
      expect(await saveOne({ ...toolEvent, status: null })).toHaveProperty('status', 'unknown');
      expect(await saveOne(toolEvent)).toHaveProperty('status', 'unknown');
    });
  });

  it('keeps extra fields in raw only', async () => {
    const event = {
      ...base,
      type: 'meta' as const,
      id: 'e1',
      harness: { name: 'claude-code', version: '2.1.0' },
      content: 'not indexed on a meta event',
      status: 'failed',
      tool_name: 'not indexed either',
    };
    const document = await saveOne(event);

    expect(document.raw).toEqual(event);
    expect(STRICT_TEMPLATE_FIELDS).toEqual(expect.arrayContaining(Object.keys(document)));
    expect(document).not.toHaveProperty('content');
    expect(document).not.toHaveProperty('status');
    expect(document).not.toHaveProperty('tool_name');
  });

  it('reports each event as created or failed, in order, with the cause of a wrapped error', async () => {
    esClient.bulk.mockResolvedValueOnce(
      bulkResponse([created, inferenceFailure, versionConflict, created])
    );

    const { results } = await service.saveEvents(scope, {
      sessionId: 'session-1',
      events: [
        { ...base, type: 'meta', id: 'first' },
        { ...base, type: 'user', id: 'second', content: 'Why is it slow?' },
        { ...base, type: 'meta', id: 'third' },
        { ...base, type: 'meta', id: 'fourth' },
      ],
    });

    expect(results).toEqual([
      { id: 'first', status: 'created' },
      {
        id: 'second',
        status: 'failed',
        error: 'Exception when running inference: Inference endpoint is unavailable',
      },
      { id: 'third', status: 'failed', error: 'document already exists' },
      { id: 'fourth', status: 'created' },
    ]);
  });

  it('makes no request for an empty batch', async () => {
    await expect(
      service.saveEvents(scope, { sessionId: 'session-1', events: [] })
    ).resolves.toEqual({ results: [] });
    expect(esClient.bulk).not.toHaveBeenCalled();
  });

  it('throws when the whole request fails', async () => {
    esClient.bulk.mockRejectedValueOnce(new Error('no_shard_available_action_exception'));

    await expect(
      service.saveEvents(scope, {
        sessionId: 'session-1',
        events: [{ ...base, type: 'meta', id: 'e1' }],
      })
    ).rejects.toThrow('no_shard_available_action_exception');
  });

  it('rejects a blank space or userId', async () => {
    await expect(
      service.saveEvents({ space: '  ', userId: 'jdoe' }, { sessionId: 'session-1', events: [] })
    ).rejects.toThrow('non-empty space');
    await expect(
      service.saveEvents({ space: 'default', userId: '' }, { sessionId: 'session-1', events: [] })
    ).rejects.toThrow('non-empty userId');
    expect(esClient.bulk).not.toHaveBeenCalled();
  });

  describe('reading events', () => {
    const stored = (
      id: string,
      overrides: Partial<StoredSessionEvent> & { type?: 'user' | 'assistant' } = {}
    ): StoredSessionEvent =>
      ({
        '@timestamp': '2026-11-16T09:00:00.000Z',
        event_at: '2026-11-16T08:59:00.000Z',
        id,
        space: 'default',
        ai_index_id: ['ops-memory'],
        session_id: 'session-1',
        turn_id: 'turn-1',
        user_id: 'jdoe',
        type: 'user',
        content: id,
        raw: { type: 'user', id, content: id, ...base },
        ...overrides,
      }) as StoredSessionEvent;
    const searchResponseOf = (sources: StoredSessionEvent[]) => ({
      took: 1,
      timed_out: false,
      _shards: { total: 1, successful: 1, failed: 0 },
      hits: {
        hits: sources.map((_source, index) => ({ _index: '.ds', _id: `d${index}`, _source })),
      },
    });
    const input = {
      space: 'default',
      aiIndexId: 'ops-memory',
      since: '2026-11-16T00:00:00.000Z',
      until: '2026-11-16T09:55:00.000Z',
      size: 100,
    };

    beforeEach(() => {
      esClient.search.mockReset();
    });

    describe('listEvents', () => {
      it('lists the events saved in the window, oldest first, with their positions', async () => {
        esClient.search.mockResolvedValueOnce(searchResponseOf([stored('e-2')]));

        const positions = await service.listEvents(input);

        expect(esClient.search.mock.calls[0][0]).toEqual(
          expect.objectContaining({
            index: SESSION_EVENTS_DATA_STREAM,
            sort: [{ '@timestamp': 'asc' }, { session_id: 'asc' }, { id: 'asc' }],
            size: 100,
            query: {
              bool: {
                filter: [
                  { term: { space: 'default' } },
                  { term: { ai_index_id: 'ops-memory' } },
                  { range: { '@timestamp': { gt: input.since, lte: input.until } } },
                ],
              },
            },
          })
        );
        expect(esClient.search.mock.calls[0][0]).not.toHaveProperty('search_after');
        expect(positions).toEqual([
          {
            savedAt: '2026-11-16T09:00:00.000Z',
            sessionId: 'session-1',
            eventId: 'e-2',
            turnId: 'turn-1',
          },
        ]);
      });

      it('continues after the last event listed at the same time', async () => {
        esClient.search.mockResolvedValueOnce(searchResponseOf([]));

        await service.listEvents({
          ...input,
          after: { sessionId: 'session-1', eventId: 'e-2' },
        });

        expect(esClient.search.mock.calls[0][0]).toEqual(
          expect.objectContaining({ search_after: [Date.parse(input.since), 'session-1', 'e-2'] })
        );
        expect(JSON.stringify(esClient.search.mock.calls[0][0]?.query)).toContain(
          JSON.stringify({ range: { '@timestamp': { gte: input.since, lte: input.until } } })
        );
      });

      it('requires a space', async () => {
        await expect(service.listEvents({ ...input, space: '' })).rejects.toThrow('space');
      });
    });

    describe('getTurn', () => {
      const turn = {
        space: 'default',
        aiIndexId: 'ops-memory',
        sessionId: 'session-1',
        turnId: 'turn-1',
        limit: 1000,
      };

      it('reads the events of one session and turn', async () => {
        esClient.search.mockResolvedValueOnce(searchResponseOf([stored('e-1')]));

        await service.getTurn(turn);

        expect(esClient.search.mock.calls[0][0]).toEqual(
          expect.objectContaining({
            index: SESSION_EVENTS_DATA_STREAM,
            size: 1000,
            query: {
              bool: {
                filter: [
                  { term: { space: 'default' } },
                  { term: { ai_index_id: 'ops-memory' } },
                  { term: { session_id: 'session-1' } },
                  { term: { turn_id: 'turn-1' } },
                ],
              },
            },
          })
        );
      });

      it('orders by seq, and drops resent copies', async () => {
        esClient.search.mockResolvedValueOnce(
          searchResponseOf([
            stored('late', { seq: 2 }),
            stored('early', { seq: 1, '@timestamp': '2026-11-16T09:01:00.000Z' }),
            stored('late', { seq: 2, '@timestamp': '2026-11-16T09:02:00.000Z' }),
          ])
        );

        const events = await service.getTurn(turn);

        expect(events.map(({ id }) => id)).toEqual(['early', 'late']);
      });

      it('orders by seq only when every event has one, else by when the agent created them', async () => {
        esClient.search.mockResolvedValueOnce(
          searchResponseOf([
            stored('a', { seq: 5, event_at: '2026-11-16T08:00:00.000Z' }),
            stored('b', { event_at: '2026-11-16T07:00:00.000Z' }),
          ])
        );

        const events = await service.getTurn(turn);

        expect(events.map(({ id }) => id)).toEqual(['b', 'a']);
      });

      it('requires a space', async () => {
        await expect(service.getTurn({ ...turn, space: ' ' })).rejects.toThrow('space');
      });
    });
  });

  describe('search', () => {
    const searchHitsResponse = (
      hits: Array<{ _id?: string; _source?: Record<string, unknown> }>
    ): SearchResponse<StoredSessionEvent> => ({
      took: 1,
      timed_out: false,
      _shards: { total: 1, successful: 1, failed: 0 },
      hits: {
        hits: hits.map(({ _id, _source }, index) => ({
          _index: '.ds-events',
          _id: _id ?? `doc-${index}`,
          ...(_source !== undefined ? { _source: _source as unknown as StoredSessionEvent } : {}),
        })),
      },
    });
    const eventSource = (
      id: string,
      overrides: Record<string, unknown> = {}
    ): Record<string, unknown> => ({
      id,
      session_id: 'session-1',
      turn_id: 'turn-1',
      user_id: 'jdoe',
      ai_index_id: ['ops-memory'],
      type: 'user',
      content: `content for ${id}`,
      event_at: '2026-11-16T08:59:00.000Z',
      ...overrides,
    });
    const searchRequest = (callIndex = 0) => esClient.search.mock.calls[callIndex][0];

    beforeEach(() => {
      esClient.search.mockReset();
      esClient.search.mockResolvedValue(searchHitsResponse([]));
      isSemanticSearchAvailableMock.mockReset();
      isSemanticSearchAvailableMock.mockResolvedValue(true);
    });

    it('runs a lexical search when semantic search is unavailable', async () => {
      isSemanticSearchAvailableMock.mockResolvedValue(false);

      await service.search(scope, { query: 'connection pool', size: 25 });

      expect(isSemanticSearchAvailableMock).toHaveBeenCalledWith({
        esClient,
        index: SESSION_EVENTS_DATA_STREAM,
        field: 'content.semantic_text',
      });
      expect(searchRequest()?.retriever).toEqual({
        standard: {
          query: { match: { content: 'connection pool' } },
          filter: [
            { term: { space: 'default' } },
            { term: { user_id: 'jdoe' } },
            { terms: { type: ['user', 'assistant'] } },
          ],
        },
      });
    });

    it('runs a single hybrid RRF search in the caller scope for user and assistant events', async () => {
      await expect(service.search(scope, { query: 'connection pool', size: 25 })).resolves.toEqual(
        []
      );

      expect(esClient.search).toHaveBeenCalledTimes(1);
      expect(searchRequest()).toEqual({
        index: SESSION_EVENTS_DATA_STREAM,
        ignore_unavailable: true,
        allow_partial_search_results: false,
        size: 25,
        _source: [
          'id',
          'session_id',
          'turn_id',
          'user_id',
          'ai_index_id',
          'type',
          'content',
          'event_at',
        ],
        retriever: {
          rrf: {
            retrievers: [
              { standard: { query: { match: { content: 'connection pool' } } } },
              { standard: { query: { match: { 'content.semantic_text': 'connection pool' } } } },
            ],
            filter: [
              { term: { space: 'default' } },
              { term: { user_id: 'jdoe' } },
              { terms: { type: ['user', 'assistant'] } },
            ],
            rank_window_size: 25,
          },
        },
      });
      expect(esClient.search.mock.calls[0][1]).toEqual({
        maxResponseSize: MAX_SESSION_EVENTS_SEARCH_RESPONSE_BYTES,
        headers: { 'accept-encoding': 'identity' },
      });
      expect(searchRequest()).not.toHaveProperty('collapse');
      expect(searchRequest()?._source).not.toContain('raw');
    });

    it('deduplicates sessionIds in the RRF filter', async () => {
      await service.search(scope, {
        query: 'connection pool',
        sessionIds: ['session-1', 'session-2', 'session-1'],
        size: 10,
      });

      expect(searchRequest()?.retriever).toEqual(
        expect.objectContaining({
          rrf: expect.objectContaining({
            filter: [
              { term: { space: 'default' } },
              { term: { user_id: 'jdoe' } },
              { terms: { type: ['user', 'assistant'] } },
              { terms: { session_id: ['session-1', 'session-2'] } },
            ],
          }),
        })
      );
    });

    it('searches every session for an empty session id list, as when it is omitted', async () => {
      await service.search(scope, { query: 'connection pool', sessionIds: [], size: 10 });
      await service.search(scope, { query: 'connection pool', size: 10 });

      expect(searchRequest(0)).toEqual(searchRequest(1));
      expect(searchRequest(0)?.retriever).toEqual(
        expect.objectContaining({
          rrf: expect.objectContaining({
            filter: [
              { term: { space: 'default' } },
              { term: { user_id: 'jdoe' } },
              { terms: { type: ['user', 'assistant'] } },
            ],
          }),
        })
      );
    });

    it('returns nothing without calling Elasticsearch for size 0', async () => {
      await expect(service.search(scope, { query: 'pool', size: 0 })).resolves.toEqual([]);
      expect(esClient.search).not.toHaveBeenCalled();
    });

    it('preserves RRF rank order, maps user and assistant events, defaults missing ai_index_id, and keeps exact strings', async () => {
      esClient.search.mockResolvedValueOnce(
        searchHitsResponse([
          {
            _source: eventSource('e-2', {
              session_id: ' session-2 ',
              turn_id: 'turn-2',
              type: 'assistant',
              content: '  The pool is full.  ',
              event_at: '2026-11-16T09:02:00.000Z',
              ai_index_id: undefined,
            }),
          },
          {
            _source: eventSource('e-1', {
              session_id: 'session-1',
              turn_id: 'turn-1',
              type: 'user',
              content: 'Why is checkout slow?',
              event_at: '2026-11-16T09:01:00.000Z',
              ai_index_id: ['ops-memory', 'docs'],
            }),
          },
        ])
      );

      await expect(service.search(scope, { query: 'pool', size: 10 })).resolves.toEqual([
        {
          id: 'e-2',
          sessionId: ' session-2 ',
          turnId: 'turn-2',
          userId: 'jdoe',
          aiIndexIds: [],
          role: 'assistant',
          content: '  The pool is full.  ',
          eventAt: '2026-11-16T09:02:00.000Z',
        },
        {
          id: 'e-1',
          sessionId: 'session-1',
          turnId: 'turn-1',
          userId: 'jdoe',
          aiIndexIds: ['ops-memory', 'docs'],
          role: 'user',
          content: 'Why is checkout slow?',
          eventAt: '2026-11-16T09:01:00.000Z',
        },
      ]);
    });

    it('deduplicates resent copies with the same session and event id, keeping the highest-ranked hit', async () => {
      esClient.search.mockResolvedValueOnce(
        searchHitsResponse([
          { _source: eventSource('e-1', { content: 'first rank copy' }) },
          { _source: eventSource('e-2', { content: 'second event' }) },
          { _source: eventSource('e-1', { content: 'lower rank copy' }) },
        ])
      );

      const results = await service.search(scope, { query: 'pool', size: 10 });

      expect(results.map(({ id, content }) => ({ id, content }))).toEqual([
        { id: 'e-1', content: 'first rank copy' },
        { id: 'e-2', content: 'second event' },
      ]);
    });

    it('keeps events that share an id across different sessions and avoids delimiter collisions', async () => {
      esClient.search.mockResolvedValueOnce(
        searchHitsResponse([
          { _source: eventSource('e-1', { session_id: 'session-1', content: 'in session 1' }) },
          { _source: eventSource('e-1', { session_id: 'session-2', content: 'in session 2' }) },
          { _source: eventSource('c', { session_id: 'a:b', content: 'first split' }) },
          { _source: eventSource('b:c', { session_id: 'a', content: 'second split' }) },
        ])
      );

      const results = await service.search(scope, { query: 'pool', size: 10 });

      expect(results.map(({ sessionId, id, content }) => ({ sessionId, id, content }))).toEqual([
        { sessionId: 'session-1', id: 'e-1', content: 'in session 1' },
        { sessionId: 'session-2', id: 'e-1', content: 'in session 2' },
        { sessionId: 'a:b', id: 'c', content: 'first split' },
        { sessionId: 'a', id: 'b:c', content: 'second split' },
      ]);
    });

    it('caps returned results at size', async () => {
      esClient.search.mockResolvedValueOnce(
        searchHitsResponse([
          { _source: eventSource('e-1') },
          { _source: eventSource('e-2') },
          { _source: eventSource('e-3') },
          { _source: eventSource('e-4') },
        ])
      );

      const results = await service.search(scope, { query: 'pool', size: 2 });

      expect(results.map(({ id }) => id)).toEqual(['e-1', 'e-2']);
    });

    it('skips hits with missing source, non-searchable types, blank content, or missing required fields', async () => {
      esClient.search.mockResolvedValueOnce(
        searchHitsResponse([
          {},
          { _source: eventSource('e-tool', { type: 'tool', content: 'tool text' }) },
          { _source: eventSource('e-reasoning', { type: 'reasoning', content: 'thought' }) },
          { _source: eventSource('e-meta', { type: 'meta', content: 'meta text' }) },
          { _source: eventSource('e-no-content', { type: 'assistant', content: undefined }) },
          { _source: eventSource('e-empty-content', { content: '' }) },
          { _source: eventSource('e-blank-content', { content: '   ' }) },
          { _source: eventSource('', { content: 'missing id' }) },
          { _source: eventSource('   ', { content: 'blank id' }) },
          { _source: eventSource('e-no-session', { session_id: '' }) },
          { _source: eventSource('e-no-turn', { turn_id: '  ' }) },
          { _source: eventSource('e-no-user', { user_id: undefined }) },
          { _source: eventSource('e-no-date', { event_at: '' }) },
          { _source: eventSource('e-valid', { content: '  ' }) },
          { _source: eventSource('e-valid', { content: 'kept valid hit' }) },
        ])
      );

      const results = await service.search(scope, { query: 'pool', size: 10 });

      expect(results).toEqual([
        {
          id: 'e-valid',
          sessionId: 'session-1',
          turnId: 'turn-1',
          userId: 'jdoe',
          aiIndexIds: ['ops-memory'],
          role: 'user',
          content: 'kept valid hit',
          eventAt: '2026-11-16T08:59:00.000Z',
        },
      ]);
    });

    it('halves size and retries with rank_window_size unchanged when the response exceeds the byte cap', async () => {
      const responseTooLarge = new errors.RequestAbortedError(
        `The content length (30000000) is bigger than the maximum allowed string (${MAX_SESSION_EVENTS_SEARCH_RESPONSE_BYTES})`
      );
      esClient.search
        .mockRejectedValueOnce(responseTooLarge)
        .mockRejectedValueOnce(responseTooLarge)
        .mockResolvedValueOnce(
          searchHitsResponse([
            { _source: eventSource('e-1', { content: 'first hit' }) },
            { _source: eventSource('e-2', { content: 'second hit' }) },
          ])
        );

      const results = await service.search(scope, { query: 'pool', size: 10 });

      expect(results.map(({ id, content }) => ({ id, content }))).toEqual([
        { id: 'e-1', content: 'first hit' },
        { id: 'e-2', content: 'second hit' },
      ]);
      expect(esClient.search).toHaveBeenCalledTimes(3);
      expect(esClient.search.mock.calls.map(([req]) => req?.size)).toEqual([10, 5, 2]);
      for (let callIndex = 0; callIndex < 3; callIndex++) {
        expect(searchRequest(callIndex)?.retriever).toEqual(
          expect.objectContaining({
            rrf: expect.objectContaining({ rank_window_size: 10 }),
          })
        );
        expect(esClient.search.mock.calls[callIndex][1]).toEqual({
          maxResponseSize: MAX_SESSION_EVENTS_SEARCH_RESPONSE_BYTES,
          headers: { 'accept-encoding': 'identity' },
        });
      }
    });

    it('rethrows the response-size error when even a single hit exceeds the byte cap', async () => {
      const firstError = new errors.RequestAbortedError(
        `The content length (30000000) is bigger than the maximum allowed string (${MAX_SESSION_EVENTS_SEARCH_RESPONSE_BYTES})`
      );
      const finalError = new errors.RequestAbortedError(
        `The content length (25000000) is bigger than the maximum allowed string (${MAX_SESSION_EVENTS_SEARCH_RESPONSE_BYTES})`
      );
      esClient.search.mockRejectedValueOnce(firstError).mockRejectedValueOnce(finalError);

      await expect(service.search(scope, { query: 'pool', size: 3 })).rejects.toBe(finalError);

      expect(esClient.search.mock.calls.map(([req]) => req?.size)).toEqual([3, 1]);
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
      ['a non-size RequestAbortedError', new errors.RequestAbortedError('Request aborted')],
      ['a shard failure', new Error('all shards failed')],
    ])('rethrows %s from Elasticsearch without retrying', async (_, error) => {
      esClient.search.mockRejectedValueOnce(error);

      await expect(service.search(scope, { query: 'pool', size: 10 })).rejects.toBe(error);
      expect(esClient.search).toHaveBeenCalledTimes(1);
    });

    it.each([
      ['empty space', { space: '', userId: 'jdoe' }, /space/],
      ['blank space', { space: '   ', userId: 'jdoe' }, /space/],
      ['empty userId', { space: 'default', userId: '' }, /userId/],
      ['blank userId', { space: 'default', userId: '   ' }, /userId/],
    ])(
      'rejects %s before calling Elasticsearch, including with size 0',
      async (_, invalidScope, pattern) => {
        await expect(service.search(invalidScope, { query: 'pool', size: 10 })).rejects.toThrow(
          pattern
        );
        await expect(service.search(invalidScope, { query: 'pool', size: 0 })).rejects.toThrow(
          pattern
        );

        expect(esClient.search).not.toHaveBeenCalled();
      }
    );

    it.each<[string, { query: string; size: number; sessionIds?: string[] }, RegExp]>([
      ['an empty query', { query: '', size: 10 }, /query/],
      ['a blank query', { query: '   ', size: 10 }, /query/],
      ['a blank query with size 0', { query: ' ', size: 0 }, /query/],
      ['a negative size', { query: 'pool', size: -1 }, /size/],
      ['a fractional size', { query: 'pool', size: 1.5 }, /size/],
      ['a NaN size', { query: 'pool', size: NaN }, /size/],
      ['an infinite size', { query: 'pool', size: Infinity }, /size/],
      [
        'a size above the limit',
        { query: 'pool', size: MAX_SESSION_EVENTS_SEARCH_SIZE + 1 },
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
    ])('rejects %s before calling Elasticsearch', async (_, searchInput, pattern) => {
      await expect(service.search(scope, searchInput)).rejects.toThrow(pattern);
      expect(esClient.search).not.toHaveBeenCalled();
    });

    it('counts a repeated session id once against the limit', async () => {
      const sessionIds = Array.from({ length: MAX_RECALL_SESSION_IDS }, (_, i) => `s${i}`);

      await service.search(scope, { query: 'pool', sessionIds: [...sessionIds, 's0'], size: 10 });

      expect(searchRequest()?.retriever).toEqual(
        expect.objectContaining({
          rrf: expect.objectContaining({
            filter: [
              { term: { space: 'default' } },
              { term: { user_id: 'jdoe' } },
              { terms: { type: ['user', 'assistant'] } },
              { terms: { session_id: sessionIds } },
            ],
          }),
        })
      );
    });
  });
});
