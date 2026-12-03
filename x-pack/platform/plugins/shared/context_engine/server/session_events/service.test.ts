/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { elasticsearchServiceMock } from '@kbn/core/server/mocks';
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
    const input = {
      space: 'default',
      aiIndexId: 'ops-memory',
      since: '2026-11-16T00:00:00.000Z',
      until: '2026-11-16T09:55:00.000Z',
      size: 100,
    };

    describe('listEvents', () => {
      it('asks the events API for the window and maps the positions in order', async () => {
        esClient.transport.request.mockResolvedValueOnce({
          count: 2,
          results: [
            {
              saved_at: '2026-11-16T09:00:00.000Z',
              session_id: 'session-1',
              event_id: 'e1',
              turn_id: 'turn-1',
            },
            {
              saved_at: '2026-11-16T09:00:00.000Z',
              session_id: 'session-1',
              event_id: 'e2',
              turn_id: 'turn-2',
            },
          ],
        });

        await expect(service.listEvents(input)).resolves.toEqual([
          {
            savedAt: '2026-11-16T09:00:00.000Z',
            sessionId: 'session-1',
            eventId: 'e1',
            turnId: 'turn-1',
          },
          {
            savedAt: '2026-11-16T09:00:00.000Z',
            sessionId: 'session-1',
            eventId: 'e2',
            turnId: 'turn-2',
          },
        ]);
        expect(esClient.transport.request).toHaveBeenCalledWith({
          method: 'GET',
          path: '/_context_engine/memory/_events',
          querystring: {
            space: 'default',
            ai_index_id: 'ops-memory',
            since: '2026-11-16T00:00:00.000Z',
            until: '2026-11-16T09:55:00.000Z',
            size: 100,
          },
        });
      });

      it('continues after the last event listed at the same time', async () => {
        esClient.transport.request.mockResolvedValueOnce({ count: 0, results: [] });

        await service.listEvents({ ...input, after: { sessionId: 'session-1', eventId: 'e1' } });

        expect(esClient.transport.request).toHaveBeenCalledWith(
          expect.objectContaining({
            querystring: expect.objectContaining({
              after_session_id: 'session-1',
              after_event_id: 'e1',
            }),
          })
        );
      });

      it('requires a space', async () => {
        await expect(service.listEvents({ ...input, space: '' })).rejects.toThrow(/space/);
        expect(esClient.transport.request).not.toHaveBeenCalled();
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
      const stored = (id: string): StoredSessionEvent =>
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
        }) as StoredSessionEvent;

      it('asks the turn API for one session and turn and returns the events as stored', async () => {
        const events = [stored('e1'), stored('e2')];
        esClient.transport.request.mockResolvedValueOnce({ count: 2, results: events });

        await expect(service.getTurn(turn)).resolves.toEqual(events);
        expect(esClient.transport.request).toHaveBeenCalledWith({
          method: 'GET',
          path: '/_context_engine/memory/_turn',
          querystring: {
            space: 'default',
            ai_index_id: 'ops-memory',
            session_id: 'session-1',
            turn_id: 'turn-1',
            size: 1000,
          },
        });
      });

      it('requires a space', async () => {
        await expect(service.getTurn({ ...turn, space: ' ' })).rejects.toThrow(/space/);
        expect(esClient.transport.request).not.toHaveBeenCalled();
      });
    });
  });
});
