/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { QueryDslQueryContainer } from '@elastic/elasticsearch/lib/api/types';
import type { ElasticsearchClient } from '@kbn/core/server';
import { SESSION_EVENTS_DATA_STREAM } from './data_streams';
import type {
  SaveEventResult,
  SessionEventsScope,
  SessionEventsService,
  StoredSessionEvent,
} from './types';

const SAVE_EVENT_PATH = '/_context_engine/memory/_save_event';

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

const indexFilter = (space: string, aiIndexId: string): QueryDslQueryContainer[] => [
  { term: { space } },
  { term: { ai_index_id: aiIndexId } },
];

const sortEvents = (events: StoredSessionEvent[]): StoredSessionEvent[] =>
  events.every(({ seq }) => seq !== undefined)
    ? [...events].sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0) || compareEvents(a, b))
    : [...events].sort(compareEvents);

const compareEvents = (a: StoredSessionEvent, b: StoredSessionEvent): number => {
  return (
    Date.parse(a.event_at) - Date.parse(b.event_at) ||
    Date.parse(a['@timestamp']) - Date.parse(b['@timestamp'])
  );
};

const withoutResent = (events: StoredSessionEvent[]): StoredSessionEvent[] => {
  const seen = new Set<string>();
  return [...events]
    .sort((a, b) => Date.parse(a['@timestamp']) - Date.parse(b['@timestamp']))
    .filter(({ id }) => !seen.has(id) && !!seen.add(id));
};

/** `esClient` must send the product origin that system data streams require, as core's clients do. */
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
    const found = await esClient.search<StoredSessionEvent>({
      index: SESSION_EVENTS_DATA_STREAM,
      ignore_unavailable: true,
      allow_partial_search_results: false,
      size,
      sort: [{ '@timestamp': 'asc' }, { session_id: 'asc' }, { id: 'asc' }],
      ...(after && { search_after: [Date.parse(since), after.sessionId, after.eventId] }),
      _source: ['@timestamp', 'session_id', 'turn_id', 'id'],
      query: {
        bool: {
          filter: [
            ...indexFilter(space, aiIndexId),
            {
              range: {
                '@timestamp': after ? { gte: since, lte: until } : { gt: since, lte: until },
              },
            },
          ],
        },
      },
    });
    return found.hits.hits.flatMap(({ _source }) =>
      _source
        ? [
            {
              savedAt: _source['@timestamp'],
              sessionId: _source.session_id,
              eventId: _source.id,
              turnId: _source.turn_id,
            },
          ]
        : []
    );
  },

  getTurn: async ({ space, aiIndexId, sessionId, turnId, limit }) => {
    assertSpace(space);
    const response = await esClient.search<StoredSessionEvent>({
      index: SESSION_EVENTS_DATA_STREAM,
      ignore_unavailable: true,
      allow_partial_search_results: false,
      size: limit,
      sort: [{ '@timestamp': 'asc' }],
      query: {
        bool: {
          filter: [
            ...indexFilter(space, aiIndexId),
            { term: { session_id: sessionId } },
            { term: { turn_id: turnId } },
          ],
        },
      },
    });
    return sortEvents(withoutResent(response.hits.hits.flatMap(({ _source }) => _source ?? [])));
  },
});
