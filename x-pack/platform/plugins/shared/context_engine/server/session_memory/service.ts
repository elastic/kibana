/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { randomUUID } from 'crypto';
import type { ErrorCause, QueryDslQueryContainer } from '@elastic/elasticsearch/lib/api/types';
import type { ElasticsearchClient } from '@kbn/core/server';
import { MAX_SESSION_MEMORY_FORGET_IDS } from '@kbn/context-engine-common';
import { MAX_RECALL_SESSION_IDS, MAX_SESSION_MEMORY_SEARCH_SIZE } from '../../common/constants';
import { SESSION_MEMORY_DATA_STREAM } from './data_streams';
import type {
  ForgetResult,
  ListSessionMemoriesInput,
  SearchSessionMemoriesInput,
  SessionMemory,
  SessionMemoryScope,
  SessionMemoryService,
  StoredMemoryRevision,
  StoredSessionMemory,
  StoredTombstone,
} from './types';

const SEARCH_OVERFETCH_FACTOR = 2;

const assertScope = ({ space, userId }: SessionMemoryScope): void => {
  if (space.trim() === '') {
    throw new Error('Session memory scope requires a non-empty space');
  }
  if (userId.trim() === '') {
    throw new Error('Session memory scope requires a non-empty userId');
  }
};

// Every read and delete goes through this filter, so a memory in another space or of another user
// behaves exactly like one that does not exist.
const scopeFilter = ({ space, userId }: SessionMemoryScope): QueryDslQueryContainer[] => [
  { term: { space } },
  { term: { user_id: userId } },
];

const toErrorMessage = ({ type, reason, caused_by: cause }: ErrorCause): string => {
  const message = reason ?? type;
  return cause?.reason ? `${message}: ${cause.reason}` : message;
};

const assertReadSpace = (space: string): void => {
  if (space.trim() === '') {
    throw new Error('Reading session memories requires a non-empty space');
  }
};

const afterCursor = (since: string, after: string | undefined): QueryDslQueryContainer => ({
  bool: {
    should: [
      { range: { '@timestamp': { gt: since } } },
      ...(after
        ? [
            {
              bool: {
                filter: [{ term: { '@timestamp': since } }, { range: { id: { gt: after } } }],
              },
            },
          ]
        : []),
    ],
    minimum_should_match: 1,
  },
});

/** The revisions that sort after `cursor` when the newest comes first and ids break a tie. */
const olderThanCursor = ({
  revisedAt,
  id,
}: {
  revisedAt: string;
  id: string;
}): QueryDslQueryContainer => ({
  bool: {
    should: [
      { range: { '@timestamp': { lt: revisedAt } } },
      { bool: { filter: [{ term: { '@timestamp': revisedAt } }, { range: { id: { gt: id } } }] } },
    ],
    minimum_should_match: 1,
  },
});

/** Whether a revision is the tombstone forget writes. */
export const isTombstone = (revision: StoredSessionMemory): revision is StoredTombstone =>
  revision.deleted_at !== undefined;

/** The memory a revision written by remember holds. */
export const toSessionMemory = (revision: StoredMemoryRevision): SessionMemory => ({
  id: revision.id,
  sessionId: revision.session_id,
  userId: revision.user_id,
  aiIndexIds: revision.ai_index_id,
  content: revision.content,
  attributes: revision.attributes ?? {},
  revisedAt: revision['@timestamp'],
});

const toTombstone = (latest: StoredMemoryRevision, timestamp: string): StoredTombstone => ({
  '@timestamp': timestamp,
  id: latest.id,
  space: latest.space,
  session_id: latest.session_id,
  user_id: latest.user_id,
  ai_index_id: latest.ai_index_id,
  deleted_at: timestamp,
});

const toForgetResult = (
  id: string,
  latest: StoredSessionMemory | undefined,
  error: string | undefined
): ForgetResult => {
  if (error !== undefined) {
    return { id, outcome: 'failed', error };
  }
  if (!latest) {
    return { id, outcome: 'not_found' };
  }
  return { id, outcome: isTombstone(latest) ? 'already_forgotten' : 'forgotten' };
};

const latestRevisionsOf = async (
  esClient: ElasticsearchClient,
  space: string,
  ids: readonly string[]
): Promise<StoredSessionMemory[]> => {
  const latest = await esClient.search<StoredSessionMemory>({
    index: SESSION_MEMORY_DATA_STREAM,
    ignore_unavailable: true,
    allow_partial_search_results: false,
    size: ids.length,
    query: {
      bool: { filter: [{ term: { space } }, { terms: { id: [...ids] } }] },
    },
    collapse: { field: 'id' },
    sort: [{ '@timestamp': 'desc' }],
  });
  return latest.hits.hits.flatMap(({ _source }) => _source ?? []);
};

const validateSearchInput = ({ query, sessionIds, size }: SearchSessionMemoriesInput): string[] => {
  if (query.trim() === '') {
    throw new Error('Session memory search requires a non-empty query');
  }
  if (!Number.isInteger(size) || size < 0 || size > MAX_SESSION_MEMORY_SEARCH_SIZE) {
    throw new Error(
      `Session memory search size must be an integer from 0 to ${MAX_SESSION_MEMORY_SEARCH_SIZE}`
    );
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

/**
 * Creates the service that reads and writes the session memory data stream.
 * `esClient` must send the product origin that system data streams require, as core's clients do.
 */
export const createSessionMemoryService = (
  esClient: ElasticsearchClient
): SessionMemoryService => ({
  remember: async (scope, input) => {
    assertScope(scope);
    const { space, userId } = scope;
    const { id = randomUUID(), sessionId, content, aiIndexIds = [], attributes = {} } = input;
    await esClient.index<StoredMemoryRevision>({
      index: SESSION_MEMORY_DATA_STREAM,
      op_type: 'create',
      require_data_stream: true,
      document: {
        '@timestamp': new Date().toISOString(),
        id,
        space,
        session_id: sessionId,
        user_id: userId,
        ai_index_id: aiIndexIds,
        content,
        attributes,
      },
    });
    return { id };
  },

  get: async (scope, id) => {
    assertScope(scope);
    // A failed shard could hold the newest revision, a tombstone included, so a partial result is
    // an error rather than an older answer.
    const response = await esClient.search<StoredSessionMemory>({
      index: SESSION_MEMORY_DATA_STREAM,
      ignore_unavailable: true,
      allow_partial_search_results: false,
      query: { bool: { filter: [{ term: { id } }, ...scopeFilter(scope)] } },
      sort: [{ '@timestamp': 'desc' }],
      size: 1,
    });
    const latest = response.hits.hits[0]?._source;
    if (!latest || isTombstone(latest)) {
      return undefined;
    }
    return toSessionMemory(latest);
  },

  forget: async (scope, ids) => {
    assertScope(scope);
    const uniqueIds = [...new Set(ids)];
    if (uniqueIds.length === 0) {
      return [];
    }
    if (uniqueIds.length > MAX_SESSION_MEMORY_FORGET_IDS) {
      throw new Error(`Cannot forget more than ${MAX_SESSION_MEMORY_FORGET_IDS} memories at once`);
    }

    // Collapse to the latest revision of each memory before looking at tombstones. Filtering out
    // tombstones in the query instead would surface an older revision of a forgotten memory.
    const response = await esClient.search<StoredSessionMemory>({
      index: SESSION_MEMORY_DATA_STREAM,
      ignore_unavailable: true,
      allow_partial_search_results: false,
      query: { bool: { filter: [{ terms: { id: uniqueIds } }, ...scopeFilter(scope)] } },
      collapse: { field: 'id' },
      sort: [{ '@timestamp': 'desc' }],
      size: uniqueIds.length,
    });
    const latestRevisions = response.hits.hits.flatMap(({ _source }) => _source ?? []);
    const latestById = new Map(latestRevisions.map((latest) => [latest.id, latest]));

    const timestamp = new Date().toISOString();
    const tombstones = latestRevisions
      .filter((latest): latest is StoredMemoryRevision => !isTombstone(latest))
      .map((latest) => toTombstone(latest, timestamp));
    // The bulk API reports a rejected tombstone in its item instead of throwing, and keeps the order.
    const errorsById = new Map<string, string>();
    if (tombstones.length > 0) {
      const { items } = await esClient.bulk<StoredTombstone>({
        require_data_stream: true,
        operations: tombstones.flatMap((tombstone) => [
          { create: { _index: SESSION_MEMORY_DATA_STREAM } },
          tombstone,
        ]),
      });
      items.forEach(({ create }, index) => {
        if (create?.error) {
          errorsById.set(tombstones[index].id, toErrorMessage(create.error));
        }
      });
    }

    return uniqueIds.map((id) => toForgetResult(id, latestById.get(id), errorsById.get(id)));
  },

  // Temporarily uses Query DSL until Elasticsearch ES|QL fixes dense semantic_text pre-filtering
  // after INLINE STATS (elastic/elasticsearch#167719) and the hardcoded k = 10 limit
  // (elastic/elasticsearch#137538).
  search: async (scope, input) => {
    assertScope(scope);
    const uniqueSessionIds = validateSearchInput(input);
    const { query, size } = input;
    if (size === 0) {
      return [];
    }

    const fetchSize = Math.min(size * SEARCH_OVERFETCH_FACTOR, MAX_SESSION_MEMORY_SEARCH_SIZE);
    const filter: QueryDslQueryContainer[] = [
      ...scopeFilter(scope),
      ...(uniqueSessionIds.length > 0 ? [{ terms: { session_id: uniqueSessionIds } }] : []),
    ];

    const ranked = await esClient.search<StoredSessionMemory>({
      index: SESSION_MEMORY_DATA_STREAM,
      ignore_unavailable: true,
      allow_partial_search_results: false,
      size: fetchSize,
      _source: ['id'],
      retriever: {
        rrf: {
          retrievers: [
            { standard: { query: { match: { content: query } } } },
            { standard: { query: { match: { 'content.semantic_text': query } } } },
          ],
          filter,
          rank_window_size: fetchSize,
        },
      },
    });
    const rankedHits = ranked.hits.hits.flatMap(({ _id: docId, _source }) =>
      docId && typeof _source?.id === 'string' && _source.id !== ''
        ? [{ docId, id: _source.id }]
        : []
    );
    const candidateIds = [...new Set(rankedHits.map(({ id }) => id))];
    if (candidateIds.length === 0) {
      return [];
    }

    // Intentionally omit session_id so a newer revision or tombstone written under another session
    // still supersedes an older revision from the requested session.
    const latest = await esClient.search<StoredSessionMemory>({
      index: SESSION_MEMORY_DATA_STREAM,
      ignore_unavailable: true,
      allow_partial_search_results: false,
      size: candidateIds.length,
      query: {
        bool: { filter: [...scopeFilter(scope), { terms: { id: candidateIds } }] },
      },
      collapse: { field: 'id' },
      sort: [{ '@timestamp': 'desc' }],
    });
    const latestById = new Map(
      latest.hits.hits.flatMap(({ _id: docId, _source: revision }) =>
        docId && revision ? [[revision.id, { docId, revision }] as const] : []
      )
    );
    const sessionIdSet = uniqueSessionIds.length > 0 ? new Set(uniqueSessionIds) : undefined;
    const seenIds = new Set<string>();
    return rankedHits
      .flatMap(({ docId, id }) => {
        if (seenIds.has(id)) {
          return [];
        }
        const entry = latestById.get(id);
        if (
          !entry ||
          entry.docId !== docId ||
          isTombstone(entry.revision) ||
          (sessionIdSet !== undefined && !sessionIdSet.has(entry.revision.session_id))
        ) {
          return [];
        }
        seenIds.add(id);
        return [toSessionMemory(entry.revision)];
      })
      .slice(0, size);
  },

  list: async (scope, { sessionId, size }: ListSessionMemoriesInput) => {
    assertScope(scope);
    const memories: SessionMemory[] = [];
    const resolvedIds = new Set<string>();
    let cursor: { revisedAt: string; id: string } | undefined;

    // A page holds ids by any revision, and the latest revision of an id can be a tombstone, or a
    // revision that moved the memory to another session. Such an id fills a place in its page and
    // yields nothing, so older pages are read until the list is full or the revisions run out.
    while (memories.length < size) {
      const page = await esClient.search<StoredSessionMemory>({
        index: SESSION_MEMORY_DATA_STREAM,
        ignore_unavailable: true,
        allow_partial_search_results: false,
        size,
        sort: [{ '@timestamp': 'desc' }, { id: 'asc' }],
        collapse: { field: 'id' },
        _source: ['@timestamp', 'id'],
        query: {
          bool: {
            filter: [
              ...scopeFilter(scope),
              ...(sessionId !== undefined ? [{ term: { session_id: sessionId } }] : []),
              ...(cursor !== undefined ? [olderThanCursor(cursor)] : []),
            ],
          },
        },
      });
      const candidates = page.hits.hits.flatMap(({ _source }) => _source ?? []);
      // An older revision of an id that an earlier page already decided says nothing new.
      const newIds = candidates.flatMap(({ id }) => (resolvedIds.has(id) ? [] : [id]));

      if (newIds.length > 0) {
        // The session is left out here on purpose: the latest revision decides, in any session.
        const latest = await esClient.search<StoredSessionMemory>({
          index: SESSION_MEMORY_DATA_STREAM,
          ignore_unavailable: true,
          allow_partial_search_results: false,
          size: newIds.length,
          query: { bool: { filter: [...scopeFilter(scope), { terms: { id: newIds } }] } },
          collapse: { field: 'id' },
          sort: [{ '@timestamp': 'desc' }, { id: 'asc' }],
        });
        const latestById = new Map(
          latest.hits.hits.flatMap(({ _source: revision }) =>
            revision ? [[revision.id, revision] as const] : []
          )
        );
        for (const id of newIds) {
          resolvedIds.add(id);
          const revision = latestById.get(id);
          if (
            revision &&
            !isTombstone(revision) &&
            (sessionId === undefined || revision.session_id === sessionId)
          ) {
            memories.push(toSessionMemory(revision));
          }
        }
      }

      const last = candidates.at(-1);
      if (!last || candidates.length < size) {
        break;
      }
      cursor = { revisedAt: last['@timestamp'], id: last.id };
    }
    return memories.slice(0, size);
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
    assertReadSpace(space);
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
            afterCursor(since, after),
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

    const revisions = await latestRevisionsOf(
      esClient,
      space,
      candidates.map((c) => c.id)
    );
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

  readForgotten: async ({ space, aiIndexId, since, after, size }) => {
    assertReadSpace(space);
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
            afterCursor(since, after),
            { exists: { field: 'deleted_at' } },
          ],
        },
      },
    });
    const candidates = found.hits.hits.flatMap(({ _source }) => _source ?? []);
    const last = candidates.at(-1);
    if (!last) {
      return { forgotten: [] };
    }
    const revisions = await latestRevisionsOf(
      esClient,
      space,
      candidates.map(({ id }) => id)
    );
    const forgottenIds = new Set(
      revisions
        .filter((revision) => isTombstone(revision) && revision.ai_index_id.includes(aiIndexId))
        .map(({ id }) => id)
    );
    return {
      forgotten: candidates.flatMap(({ id, '@timestamp': forgottenAt }) =>
        forgottenIds.has(id) ? [{ id, forgottenAt }] : []
      ),
      ...(candidates.length === size && { next: { forgottenAt: last['@timestamp'], id: last.id } }),
    };
  },

  readLatest: async ({ space, ids }) => {
    assertReadSpace(space);
    const uniqueIds = [...new Set(ids)];
    if (uniqueIds.length === 0) {
      return new Map();
    }
    const revisions = await latestRevisionsOf(esClient, space, uniqueIds);
    return new Map(revisions.map((revision) => [revision.id, revision]));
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
      return revision && !isTombstone(revision) && revision.ai_index_id.includes(aiIndexId)
        ? [toSessionMemory(revision)]
        : [];
    });
  },
});
