/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { elasticsearchServiceMock } from '@kbn/core/server/mocks';
import { SESSION_EVENTS_DATA_STREAM } from './data_streams';
import { createSessionEventsService } from './service';
import type { SessionEventInput, SessionEventsScope, StoredSessionEvent } from './types';

const scope: SessionEventsScope = { space: 'default', userId: 'jdoe' };
const base = { turn_id: 'turn-1', event_at: '2026-11-16T09:59:00.000Z' };

describe('createSessionEventsService', () => {
  const esClient = elasticsearchServiceMock.createElasticsearchClient();
  const service = createSessionEventsService(esClient);

  beforeEach(() => {
    esClient.transport.request.mockReset();
  });

  it('sends the events as they were sent, with the scope, to the save event API', async () => {
    const events: SessionEventInput[] = [
      { ...base, type: 'user', id: 'e1', seq: 1, content: 'why is checkout slow?' },
      {
        ...base,
        type: 'tool',
        id: 'e2',
        tool_call_id: 'call-1',
        tool_name: 'search_logs',
        result: { hits: 3 },
      },
    ];
    esClient.transport.request.mockResolvedValueOnce({
      results: [
        { id: 'e1', result: 'created' },
        { id: 'e2', result: 'created' },
      ],
    });

    await service.saveEvents(scope, { sessionId: 'session-1', aiIndexIds: ['ops-memory'], events });

    expect(esClient.transport.request).toHaveBeenCalledTimes(1);
    expect(esClient.transport.request).toHaveBeenCalledWith({
      method: 'POST',
      path: '/_context_engine/memory/_save_event',
      body: {
        space: 'default',
        user_id: 'jdoe',
        session_id: 'session-1',
        ai_index_ids: ['ops-memory'],
        events,
      },
    });
  });

  it('defaults the AI index ids to none', async () => {
    esClient.transport.request.mockResolvedValueOnce({ results: [{ id: 'e1', result: 'created' }] });

    await service.saveEvents(scope, {
      sessionId: 'session-1',
      events: [{ ...base, type: 'meta', id: 'e1' }],
    });

    expect(esClient.transport.request).toHaveBeenCalledWith(
      expect.objectContaining({ body: expect.objectContaining({ ai_index_ids: [] }) })
    );
  });

  it('reports each event as created or failed, in order', async () => {
    esClient.transport.request.mockResolvedValueOnce({
      results: [
        { id: 'e1', result: 'created' },
        {
          id: 'e2',
          result: 'failed',
          error: 'Exception when running inference: Inference endpoint is unavailable',
        },
      ],
    });

    await expect(
      service.saveEvents(scope, {
        sessionId: 'session-1',
        events: [
          { ...base, type: 'meta', id: 'e1' },
          { ...base, type: 'user', id: 'e2', content: 'hello' },
        ],
      })
    ).resolves.toEqual({
      results: [
        { id: 'e1', status: 'created' },
        {
          id: 'e2',
          status: 'failed',
          error: 'Exception when running inference: Inference endpoint is unavailable',
        },
      ],
    });
  });

  it('makes no request for an empty batch', async () => {
    await expect(
      service.saveEvents(scope, { sessionId: 'session-1', events: [] })
    ).resolves.toEqual({ results: [] });
    expect(esClient.transport.request).not.toHaveBeenCalled();
  });

  it('throws when the whole request fails', async () => {
    esClient.transport.request.mockRejectedValueOnce(
      new Error('no_shard_available_action_exception')
    );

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
    expect(esClient.transport.request).not.toHaveBeenCalled();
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
});
