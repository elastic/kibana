/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient } from '@kbn/core/server';
import { isResponseError } from '@kbn/es-errors';
import { MAX_RECALL_SESSION_IDS } from '../../common/constants';
import { SessionMemoryNotFoundError } from '../session_memory_client/errors';
import type {
  ForgetResult,
  RecalledSessionMemory,
  SearchSessionMemoriesInput,
  SessionMemory,
  SessionMemoryScope,
  SessionMemoryService,
} from './types';

// Still read directly by `readByIds`, which has no Elasticsearch API yet.
const SESSION_MEMORY_DATA_STREAM = '.context-engine-session-memory';

interface StoredSessionMemory {
  '@timestamp': string;
  id: string;
  session_id: string;
  user_id: string;
  ai_index_id: string[];
  content?: string;
  attributes?: Record<string, string>;
  deleted_at?: string;
}

const REMEMBER_PATH = '/_context_engine/memory/_remember';
const FORGET_PATH = '/_context_engine/memory/_forget';
const RECALL_PATH = '/_context_engine/_recall';
const EXISTS_PATH = '/_context_engine/memory/_exists';
const REVISED_PATH = '/_context_engine/memory/_revised';

interface RememberResponse {
  id: string;
  result: 'created' | 'updated';
}

interface RecallResponse {
  results: Array<{
    id: string;
    session_id: string;
    source: 'session_memory';
    date: string;
    content: string;
    attributes?: Record<string, string>;
  }>;
}

interface ExistsResponse {
  exists: boolean;
}

interface RevisedResponse {
  count: number;
  results: Array<{
    id: string;
    session_id: string;
    user_id: string;
    ai_index_ids: string[];
    content: string;
    attributes: Record<string, string>;
    revised_at: string;
  }>;
  next?: { revised_at: string; id: string };
}

interface ForgetResponse {
  results: Array<{
    id: string;
    result: 'forgotten' | 'already_forgotten' | 'not_found' | 'failed';
    error?: string;
  }>;
}

const assertScope = ({ space, userId }: SessionMemoryScope): void => {
  if (space.trim() === '') {
    throw new Error('Session memory scope requires a non-empty space');
  }
  if (userId.trim() === '') {
    throw new Error('Session memory scope requires a non-empty userId');
  }
};

const toSessionMemory = (memory: RevisedResponse['results'][number]): SessionMemory => ({
  id: memory.id,
  sessionId: memory.session_id,
  userId: memory.user_id,
  aiIndexIds: memory.ai_index_ids,
  content: memory.content,
  attributes: memory.attributes,
  revisedAt: memory.revised_at,
});

const toForgetResult = ({ id, result, error }: ForgetResponse['results'][number]): ForgetResult =>
  result === 'failed' ? { id, outcome: result, error: error ?? result } : { id, outcome: result };

const validateSearchInput = ({ query, sessionIds }: SearchSessionMemoriesInput): string[] => {
  if (query.trim() === '') {
    throw new Error('Session memory search requires a non-empty query');
  }
  const uniqueSessionIds = [...new Set(sessionIds ?? [])];
  if (uniqueSessionIds.some((sessionId) => sessionId.trim() === '')) {
    throw new Error('Session memory search requires non-empty session ids');
  }
  if (uniqueSessionIds.length > MAX_RECALL_SESSION_IDS) {
    throw new Error(`Cannot search more than ${MAX_RECALL_SESSION_IDS} sessions at once`);
  }
  return uniqueSessionIds;
};

const toRecalledSessionMemory = ({
  id,
  session_id: sessionId,
  date,
  content,
  attributes,
}: RecallResponse['results'][number]): RecalledSessionMemory => ({
  id,
  sessionId,
  content,
  attributes: attributes ?? {},
  revisedAt: date,
});

/**
 * Creates the service that remembers and forgets through the Elasticsearch Context Engine memory
 * APIs, which own the session memory data stream.
 */
export const createSessionMemoryService = (
  esClient: ElasticsearchClient
): SessionMemoryService => ({
  remember: async (scope, input) => {
    assertScope(scope);
    const { space, userId } = scope;
    const { id, sessionId, content, aiIndexIds = [], attributes = {} } = input;
    try {
      const response = await esClient.transport.request<RememberResponse>({
        method: 'POST',
        path: REMEMBER_PATH,
        body: {
          ...(id !== undefined && { id }),
          space,
          user_id: userId,
          session_id: sessionId,
          ai_index_ids: aiIndexIds,
          content,
          attributes,
        },
      });
      return { id: response.id };
    } catch (error) {
      if (id !== undefined && isResponseError(error) && error.statusCode === 404) {
        throw new SessionMemoryNotFoundError(id);
      }
      throw error;
    }
  },

  forget: async (scope, ids) => {
    assertScope(scope);
    const uniqueIds = [...new Set(ids)];
    if (uniqueIds.length === 0) {
      return [];
    }
    const { space, userId } = scope;
    const { results } = await esClient.transport.request<ForgetResponse>({
      method: 'POST',
      path: FORGET_PATH,
      body: { space, user_id: userId, ids: uniqueIds },
    });
    return results.map(toForgetResult);
  },

  search: async (scope, input) => {
    assertScope(scope);
    const uniqueSessionIds = validateSearchInput(input);
    const { space, userId } = scope;
    const { results } = await esClient.transport.request<RecallResponse>({
      method: 'POST',
      path: RECALL_PATH,
      body: {
        space,
        user_id: userId,
        query: input.query,
        include: ['session_memory'],
        ...(uniqueSessionIds.length > 0 && { session_ids: uniqueSessionIds }),
      },
    });
    return results.map(toRecalledSessionMemory);
  },

  hasAny: async (scope, aiIndexId) => {
    assertScope(scope);
    const { space, userId } = scope;
    const { exists } = await esClient.transport.request<ExistsResponse>({
      method: 'GET',
      path: EXISTS_PATH,
      querystring: { space, user_id: userId, ai_index_id: aiIndexId },
    });
    return exists;
  },

  readRevised: async ({ space, aiIndexId, since, after, size }) => {
    if (space.trim() === '') {
      throw new Error('Reading session memories requires a non-empty space');
    }
    const { results, next } = await esClient.transport.request<RevisedResponse>({
      method: 'GET',
      path: REVISED_PATH,
      querystring: { space, ai_index_id: aiIndexId, since, ...(after && { after }), size },
    });
    return {
      memories: results.map(toSessionMemory),
      ...(next && { next: { revisedAt: next.revised_at, id: next.id } }),
    };
  },

  readByIds: async ({ space, aiIndexId, ids }) => {
    if (space.trim() === '') {
      throw new Error('Reading session memories requires a non-empty space');
    }
    const uniqueIds = [...new Set(ids)];
    if (uniqueIds.length === 0) {
      return [];
    }
    const latest = await esClient.search<StoredSessionMemory>({
      index: SESSION_MEMORY_DATA_STREAM,
      ignore_unavailable: true,
      allow_partial_search_results: false,
      size: uniqueIds.length,
      query: { bool: { filter: [{ term: { space } }, { terms: { id: uniqueIds } }] } },
      collapse: { field: 'id' },
      sort: [{ '@timestamp': 'desc' }],
    });
    const byId = new Map(
      latest.hits.hits.flatMap(({ _source }) => (_source ? [[_source.id, _source] as const] : []))
    );
    return uniqueIds.flatMap((id) => {
      const revision = byId.get(id);
      return revision &&
        revision.deleted_at === undefined &&
        revision.ai_index_id.includes(aiIndexId)
        ? [
            {
              id: revision.id,
              sessionId: revision.session_id,
              userId: revision.user_id,
              aiIndexIds: revision.ai_index_id,
              content: revision.content ?? '',
              attributes: revision.attributes ?? {},
              revisedAt: revision['@timestamp'],
            },
          ]
        : [];
    });
  },
});
