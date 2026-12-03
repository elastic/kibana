/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient } from '@kbn/core/server';
import type {
  SaveEventResult,
  SessionEventsScope,
  SessionEventsService,
  StoredSessionEvent,
} from './types';

const SAVE_EVENT_PATH = '/_context_engine/memory/_save_event';

const EVENTS_PATH = '/_context_engine/memory/_events';
const TURN_PATH = '/_context_engine/memory/_turn';

interface ListEventsResponse {
  count: number;
  results: Array<{ saved_at: string; session_id: string; event_id: string; turn_id: string }>;
}

interface TurnResponse {
  count: number;
  results: StoredSessionEvent[];
}

interface SaveEventResponse {
  results: Array<{ id: string; result: 'created' | 'failed'; error?: string }>;
}

const assertScope = ({ space, userId }: SessionEventsScope): void => {
  if (space.trim() === '') {
    throw new Error('Session events scope requires a non-empty space');
  }
  if (userId.trim() === '') {
    throw new Error('Session events scope requires a non-empty userId');
  }
};

const toResult = ({ id, result, error }: SaveEventResponse['results'][number]): SaveEventResult =>
  result === 'failed' ? { id, status: result, error: error ?? result } : { id, status: result };

const assertSpace = (space: string): void => {
  if (space.trim() === '') {
    throw new Error('Reading session events requires a non-empty space');
  }
};

/** Creates the service that saves and reads session events through the Elasticsearch Context Engine memory APIs. */
export const createSessionEventsService = (
  esClient: ElasticsearchClient
): SessionEventsService => ({
  saveEvents: async (scope, { sessionId, aiIndexIds = [], events }) => {
    assertScope(scope);
    if (events.length === 0) {
      return { results: [] };
    }

    const { space, userId } = scope;
    const { results } = await esClient.transport.request<SaveEventResponse>({
      method: 'POST',
      path: SAVE_EVENT_PATH,
      body: {
        space,
        user_id: userId,
        session_id: sessionId,
        ai_index_ids: aiIndexIds,
        events,
      },
    });
    return { results: results.map(toResult) };
  },

  listEvents: async ({ space, aiIndexId, since, after, until, size }) => {
    assertSpace(space);
    const { results } = await esClient.transport.request<ListEventsResponse>({
      method: 'GET',
      path: EVENTS_PATH,
      querystring: {
        space,
        ai_index_id: aiIndexId,
        since,
        until,
        ...(after && { after_session_id: after.sessionId, after_event_id: after.eventId }),
        size,
      },
    });
    return results.map((position) => ({
      savedAt: position.saved_at,
      sessionId: position.session_id,
      eventId: position.event_id,
      turnId: position.turn_id,
    }));
  },

  getTurn: async ({ space, aiIndexId, sessionId, turnId, limit }) => {
    assertSpace(space);
    const { results } = await esClient.transport.request<TurnResponse>({
      method: 'GET',
      path: TURN_PATH,
      querystring: {
        space,
        ai_index_id: aiIndexId,
        session_id: sessionId,
        turn_id: turnId,
        size: limit,
      },
    });
    return results;
  },
});
