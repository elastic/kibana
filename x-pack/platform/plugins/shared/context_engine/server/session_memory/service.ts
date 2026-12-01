/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { QueryDslQueryContainer } from '@elastic/elasticsearch/lib/api/types';
import type { ElasticsearchClient } from '@kbn/core/server';
import { isResponseError } from '@kbn/es-errors';
import { MAX_RECALL_SESSION_IDS } from '../../common/constants';
import { SessionMemoryNotFoundError } from '../session_memory_client/errors';
import { SESSION_MEMORY_DATA_STREAM } from './data_streams';
import type {
  ForgetResult,
  RecalledSessionMemory,
  SearchSessionMemoriesInput,
  SessionMemory,
  SessionMemoryScope,
  SessionMemoryService,
  StoredMemoryRevision,
  StoredSessionMemory,
  StoredTombstone,
} from './types';

const REMEMBER_PATH = '/_context_engine/memory/_remember';
const FORGET_PATH = '/_context_engine/memory/_forget';
const RECALL_PATH = '/_context_engine/_recall';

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

// Every direct read goes through this filter, so a memory in another space or of another user
// behaves exactly like one that does not exist.
const scopeFilter = ({ space, userId }: SessionMemoryScope): QueryDslQueryContainer[] => [
  { term: { space } },
  { term: { user_id: userId } },
];

const isTombstone = (revision: StoredSessionMemory): revision is StoredTombstone =>
  revision.deleted_at !== undefined;

const toSessionMemory = (revision: StoredMemoryRevision): SessionMemory => ({
  id: revision.id,
  sessionId: revision.session_id,
  userId: revision.user_id,
  aiIndexIds: revision.ai_index_id,
  content: revision.content,
  attributes: revision.attributes ?? {},
  revisedAt: revision['@timestamp'],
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
    const response = await esClient.search<StoredSessionMemory>({
      index: SESSION_MEMORY_DATA_STREAM,
      // The data stream does not exist before the first write.
      ignore_unavailable: true,
      allow_partial_search_results: false,
      size: 0,
      terminate_after: 1,
      track_total_hits: 1,
      query: {
        bool: { filter: [...scopeFilter(scope), { term: { ai_index_id: aiIndexId } }] },
      },
    });
    const { total = 0 } = response.hits;
    return (typeof total === 'number' ? total : total.value) > 0;
  },

  readRevised: async ({ space, aiIndexId, since, after, size }) => {
    if (space.trim() === '') {
      throw new Error('Reading session memories requires a non-empty space');
    }
    const afterCursor: QueryDslQueryContainer[] = [{ range: { '@timestamp': { gt: since } } }];
    if (after) {
      afterCursor.push({
        bool: { filter: [{ term: { '@timestamp': since } }, { range: { id: { gt: after } } }] },
      });
    }
    const found = await esClient.search<StoredSessionMemory>({
      index: SESSION_MEMORY_DATA_STREAM,
      ignore_unavailable: true,
      allow_partial_search_results: false,
      size,
      sort: [{ '@timestamp': 'asc' }, { id: 'asc' }],
      collapse: { field: 'id' },
      _source: ['@timestamp', 'id'],
      query: {
        bool: {
          filter: [
            { term: { space } },
            { term: { ai_index_id: aiIndexId } },
            { bool: { should: afterCursor, minimum_should_match: 1 } },
          ],
        },
      },
    });
    const candidates = found.hits.hits.flatMap(({ _source }) => _source ?? []);
    if (candidates.length === 0) {
      return { memories: [] };
    }
    const last = candidates[candidates.length - 1];
    const next =
      candidates.length === size ? { revisedAt: last['@timestamp'], id: last.id } : undefined;

    const latest = await esClient.search<StoredSessionMemory>({
      index: SESSION_MEMORY_DATA_STREAM,
      ignore_unavailable: true,
      allow_partial_search_results: false,
      size: candidates.length,
      query: {
        bool: { filter: [{ term: { space } }, { terms: { id: candidates.map((c) => c.id) } }] },
      },
      collapse: { field: 'id' },
      sort: [{ '@timestamp': 'desc' }],
    });
    const revisions = latest.hits.hits.flatMap(({ _source }) => _source ?? []);
    const byId = new Map(revisions.map((revision) => [revision.id, revision]));
    // A memory revised again past this read's cursor is left for the read that reaches that
    // revision, so that one read does not return it a second time.
    const revisedPastCursor = ({ '@timestamp': revisedAt, id }: StoredSessionMemory): boolean =>
      next !== undefined &&
      (revisedAt > next.revisedAt || (revisedAt === next.revisedAt && id > next.id));
    const memories = candidates.flatMap(({ id }) => {
      const revision = byId.get(id);
      return revision &&
        !isTombstone(revision) &&
        revision.ai_index_id.includes(aiIndexId) &&
        !revisedPastCursor(revision)
        ? [toSessionMemory(revision)]
        : [];
    });
    return { memories, ...(next && { next }) };
  },
});
