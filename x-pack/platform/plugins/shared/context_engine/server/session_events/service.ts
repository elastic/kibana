/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { QueryDslQueryContainer } from '@elastic/elasticsearch/lib/api/types';
import type { SessionEventRole } from '@kbn/context-engine-common';
import type { ElasticsearchClient } from '@kbn/core/server';
import { isMaximumResponseSizeExceededError } from '@kbn/es-errors';
import {
  MAX_RECALL_SESSION_IDS,
  MAX_SESSION_EVENTS_SEARCH_RESPONSE_BYTES,
  MAX_SESSION_EVENTS_SEARCH_SIZE,
} from '../../common/constants';
import { SESSION_EVENTS_DATA_STREAM } from './data_streams';
import type {
  SaveEventResult,
  SearchSessionEventsInput,
  SessionEventSearchResult,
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

const SEARCHABLE_EVENT_ROLES: readonly SessionEventRole[] = ['user', 'assistant'];
const SEARCH_SOURCE_FIELDS = [
  'id',
  'session_id',
  'turn_id',
  'user_id',
  'ai_index_id',
  'type',
  'content',
  'event_at',
] as const;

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

const validateSearchInput = ({ query, sessionIds, size }: SearchSessionEventsInput): string[] => {
  if (query.trim() === '') {
    throw new Error('Session events search requires a non-empty query');
  }
  if (!Number.isInteger(size) || size < 0 || size > MAX_SESSION_EVENTS_SEARCH_SIZE) {
    throw new Error(
      `Session events search size must be an integer from 0 to ${MAX_SESSION_EVENTS_SEARCH_SIZE}`
    );
  }
  const uniqueSessionIds = [...new Set(sessionIds ?? [])];
  if (uniqueSessionIds.some((sessionId) => sessionId.trim() === '')) {
    throw new Error('Session events search requires non-empty session ids');
  }
  if (uniqueSessionIds.length > MAX_RECALL_SESSION_IDS) {
    throw new Error(`Cannot search more than ${MAX_RECALL_SESSION_IDS} sessions at once`);
  }
  return uniqueSessionIds;
};

const isNonBlankString = (value: string | undefined): value is string =>
  typeof value === 'string' && value.trim() !== '';

const parseSearchHit = (
  source: StoredSessionEvent | undefined
): SessionEventSearchResult | undefined => {
  if (!source || (source.type !== 'user' && source.type !== 'assistant')) {
    return undefined;
  }
  const {
    id,
    session_id: sessionId,
    turn_id: turnId,
    user_id: userId,
    ai_index_id: aiIndexIds,
    type: role,
    content,
    event_at: eventAt,
  } = source;
  if (
    !isNonBlankString(id) ||
    !isNonBlankString(sessionId) ||
    !isNonBlankString(turnId) ||
    !isNonBlankString(userId) ||
    !isNonBlankString(content) ||
    !isNonBlankString(eventAt)
  ) {
    return undefined;
  }
  return {
    id,
    sessionId,
    turnId,
    userId,
    aiIndexIds: Array.isArray(aiIndexIds) ? aiIndexIds : [],
    role,
    content,
    eventAt,
  };
};

const collectSearchResults = (
  hits: ReadonlyArray<{ readonly _source?: StoredSessionEvent }>,
  size: number
): SessionEventSearchResult[] => {
  const seenBySession = new Map<string, Set<string>>();
  const results: SessionEventSearchResult[] = [];
  for (const { _source } of hits) {
    if (results.length >= size) {
      break;
    }
    const parsed = parseSearchHit(_source);
    if (!parsed) {
      continue;
    }
    let seenIds = seenBySession.get(parsed.sessionId);
    if (!seenIds) {
      seenIds = new Set<string>();
      seenBySession.set(parsed.sessionId, seenIds);
    }
    if (seenIds.has(parsed.id)) {
      continue;
    }
    seenIds.add(parsed.id);
    results.push(parsed);
  }
  return results;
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

  // Temporarily uses Query DSL until Elasticsearch ES|QL fixes the hardcoded k = 10 limit on
  // dense semantic_text (elastic/elasticsearch#137538).
  search: async (scope, input) => {
    assertScope(scope);
    const uniqueSessionIds = validateSearchInput(input);
    const { query, size } = input;
    if (size === 0) {
      return [];
    }

    const { space, userId } = scope;
    const filter: QueryDslQueryContainer[] = [
      { term: { space } },
      { term: { user_id: userId } },
      { terms: { type: [...SEARCHABLE_EVENT_ROLES] } },
      ...(uniqueSessionIds.length > 0 ? [{ terms: { session_id: uniqueSessionIds } }] : []),
    ];

    const retriever = {
      rrf: {
        retrievers: [
          { standard: { query: { match: { content: query } } } },
          { standard: { query: { match: { 'content.semantic_text': query } } } },
        ],
        filter,
        rank_window_size: size,
      },
    };
    const transportOptions = {
      maxResponseSize: MAX_SESSION_EVENTS_SEARCH_RESPONSE_BYTES,
      // Keep the byte cap on the uncompressed response even if elasticsearch.compression is enabled.
      headers: { 'accept-encoding': 'identity' },
    };

    for (let fetchSize = size; ; fetchSize = Math.floor(fetchSize / 2)) {
      try {
        const response = await esClient.search<StoredSessionEvent>(
          {
            index: SESSION_EVENTS_DATA_STREAM,
            ignore_unavailable: true,
            allow_partial_search_results: false,
            size: fetchSize,
            _source: [...SEARCH_SOURCE_FIELDS],
            retriever,
          },
          transportOptions
        );
        return collectSearchResults(response.hits.hits, fetchSize);
      } catch (error) {
        if (fetchSize <= 1 || !isMaximumResponseSizeExceededError(error)) {
          throw error;
        }
      }
    }
  },
});
