/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { chunk } from 'lodash';
import type {
  MsearchRequestItem,
  QueryDslQueryContainer,
  SearchHit,
} from '@elastic/elasticsearch/lib/api/types';
import type { ElasticsearchClient } from '@kbn/core/server';
import {
  DREAMING_MEMORY_KI_TYPES,
  ENTITY_TYPE_PREFIX,
  FACT_TYPE_PREFIX,
  RELATIONSHIP_KI_TYPE,
} from '../../common/dreaming';
import type { AiIndexDest } from '../../common/http_api/ai_indices';
import { buildAiIndexSpaceFilter } from '../../common/space_filter';
import { MAINTENANCE_CHANGED_PAGE_SIZE } from '../../common/step_types/gather_maintenance';
import { kiLifecyclePipeline } from '../ai_indices/ki_lifecycle';
import { relationshipEndsFilter } from '../ai_indices/ki_relationships';
import { baseContent } from '../dreaming/access_patterns';
import { kindOf, type DreamedKi } from '../dreaming/dreamed_ki';
import { SESSION_MEMORY_ID_PREFIX } from '../dreaming/ids';
import { isTombstone, toSessionMemory } from '../session_memory/service';
import type { SessionMemoryService, StoredSessionMemory } from '../session_memory/types';
import { SESSION_MEMORY_TYPE, toMemory } from '../step_types/read_session_memories';

const TERMS_CHUNK_SIZE = 1000;
const FORGOTTEN_READ_SIZE = 1000;
const MSEARCH_CHUNK_SIZE = 50;
const NEIGHBOR_OVERFETCH = 3;
const MAX_NEIGHBOR_QUERY_LENGTH = 2000;
const MAX_MATCHING = 2000;

const LATEST = {
  name: 'latest',
  size: 1,
  sort: [{ updated_at: { order: 'desc' as const, unmapped_type: 'date' as const } }],
};

type Hit = SearchHit<unknown>;

const latestOf = (hits: readonly Hit[]): DreamedKi[] =>
  hits.flatMap((hit) => {
    const latest = hit.inner_hits?.latest?.hits.hits[0]?._source as DreamedKi | undefined;
    return typeof latest?.id === 'string' ? [latest] : [];
  });

const itemTypes: QueryDslQueryContainer = {
  bool: {
    should: [{ prefix: { type: FACT_TYPE_PREFIX } }, { prefix: { type: ENTITY_TYPE_PREFIX } }],
    minimum_should_match: 1,
  },
};

const kindTypes = (kind: 'fact' | 'entity'): QueryDslQueryContainer => ({
  prefix: { type: kind === 'fact' ? FACT_TYPE_PREFIX : ENTITY_TYPE_PREFIX },
});

/** A position in the changes, after which a run reads on. */
export interface ChangeCursor {
  from: string;
  afterId: string;
}

export interface ChangedPage {
  /** The newest revision of each fact, entity, relationship and memory changed after the cursor. */
  kis: DreamedKi[];
  /** The cursor just past each of `kis`, in the same order. */
  cursors: ChangeCursor[];
  /** Where the next run continues, when this page was full. */
  resume?: ChangeCursor;
}

export interface ForgottenPage {
  /** The memory ids of the session memories of the AI index forgotten after the cursor. */
  memoryIds: string[];
  /** The cursor just past each of `memoryIds`, in the same order. */
  cursors: ChangeCursor[];
  /** Where the next run continues, when this page was full. */
  resume?: ChangeCursor;
}

/** What memory maintenance reads from an AI index. */
export interface MaintenanceReader {
  changedSince: (since: string, afterId: string | undefined) => Promise<ChangedPage>;
  /** The newest revision of each KI, deleted or not, visible in any space. */
  latestByIds: (ids: readonly string[]) => Promise<Map<string, DreamedKi>>;
  /** The newest revision of each fact and entity citing one of the URIs. */
  citing: (uris: readonly string[]) => Promise<DreamedKi[]>;
  /** The newest revision of each relationship that goes from or to one of the KIs. */
  linking: (kiIds: readonly string[]) => Promise<DreamedKi[]>;
  /** The newest revision of up to `size` facts and entities with an id greater than `afterId`. */
  sweep: (afterId: string | undefined, size: number) => Promise<DreamedKi[]>;
  /** The newest revisions of the items most similar to each, by id; may include deleted ones. */
  similar: (items: readonly DreamedKi[], size: number) => Promise<Map<string, DreamedKi[]>>;
  /** The session memories of the AI index forgotten after the cursor, oldest first. */
  forgottenSessionMemories: (since: string, afterId: string | undefined) => Promise<ForgottenPage>;
  /** Each session memory the AI index can read, or a deleted one where it was forgotten. */
  sessionMemories: (memoryIds: readonly string[]) => Promise<Map<string, DreamedKi>>;
  /** How many facts and entities are live in this space. */
  countLiveItems: () => Promise<number>;
}

const neighborText = ({ title, content }: DreamedKi): string =>
  [title, baseContent(content)].filter(Boolean).join('\n').slice(0, MAX_NEIGHBOR_QUERY_LENGTH);

const sessionMemoryKiOf = (
  revision: StoredSessionMemory,
  aiIndexId: string,
  spaceId: string
): DreamedKi | undefined => {
  if (isTombstone(revision)) {
    return {
      id: `${SESSION_MEMORY_ID_PREFIX}${revision.id}`,
      type: SESSION_MEMORY_TYPE,
      title: '',
      updated_at: revision.deleted_at,
      governance: { lifecycle: { status: 'deleted' } },
    };
  }
  return revision.ai_index_id.includes(aiIndexId)
    ? toMemory(toSessionMemory(revision), spaceId)
    : undefined;
};

export const createMaintenanceReader = ({
  esClient,
  dest,
  spaceId,
  aiIndexId,
  sessionMemoryService,
  abortSignal,
}: {
  esClient: ElasticsearchClient;
  dest: AiIndexDest;
  spaceId: string;
  aiIndexId: string;
  sessionMemoryService: SessionMemoryService;
  abortSignal?: AbortSignal;
}): MaintenanceReader => {
  const spaceFilter = buildAiIndexSpaceFilter(spaceId);
  const search = async (body: Record<string, unknown>): Promise<Hit[]> => {
    const response = await esClient.search(
      { index: dest.value, ignore_unavailable: true, _source: false, ...body },
      { signal: abortSignal }
    );
    return response.hits.hits;
  };

  /** Hits per item; with `tolerateBadRequest`, undefined where the AI index rejects the query. */
  const similarBy = async (
    items: readonly DreamedKi[],
    size: number,
    match: (ki: DreamedKi) => QueryDslQueryContainer,
    tolerateBadRequest: boolean
  ): Promise<Array<Hit[] | undefined>> => {
    const searches: MsearchRequestItem[] = items.flatMap((ki) => [
      { index: dest.value, ignore_unavailable: true },
      {
        size: size * NEIGHBOR_OVERFETCH,
        _source: false,
        collapse: { field: 'id', inner_hits: LATEST },
        query: {
          bool: {
            must: [match(ki)],
            filter: [kindTypes(kindOf(ki) ?? 'fact'), spaceFilter],
            must_not: [{ term: { id: ki.id } }],
          },
        },
      },
    ]);
    const { responses } = await esClient.msearch({ searches }, { signal: abortSignal });
    return responses.map((response) => {
      if (!('error' in response)) {
        return response.hits.hits;
      }
      if (response.status === 400 && tolerateBadRequest) {
        return undefined;
      }
      throw new Error(
        `Could not look up similar items (${response.status}): ${
          response.error.reason ?? response.error.type
        }`
      );
    });
  };

  const latestByIds = async (ids: readonly string[]): Promise<Map<string, DreamedKi>> => {
    const found = new Map<string, DreamedKi>();
    for (const part of chunk([...new Set(ids)], TERMS_CHUNK_SIZE)) {
      const hits = await search({
        size: part.length,
        collapse: { field: 'id', inner_hits: LATEST },
        query: { bool: { filter: [{ terms: { id: part } }] } },
      });
      for (const ki of latestOf(hits)) {
        found.set(ki.id, ki);
      }
    }
    return found;
  };

  const latestMatching = async (
    values: readonly string[],
    filterOf: (part: string[]) => QueryDslQueryContainer[]
  ): Promise<DreamedKi[]> => {
    const found = new Map<string, DreamedKi>();
    for (const part of chunk([...new Set(values)], TERMS_CHUNK_SIZE)) {
      const hits = await search({
        size: MAX_MATCHING,
        collapse: { field: 'id', inner_hits: LATEST },
        query: { bool: { filter: [...filterOf(part), spaceFilter] } },
      });
      for (const ki of latestOf(hits)) {
        found.set(ki.id, ki);
      }
    }
    return [...found.values()];
  };

  return {
    changedSince: async (since, afterId) => {
      const hits = await search({
        size: MAINTENANCE_CHANGED_PAGE_SIZE,
        sort: [{ updated_at: 'asc' }, { id: 'asc' }],
        collapse: { field: 'id', inner_hits: LATEST },
        _source: ['id', 'updated_at'],
        query: {
          bool: {
            filter: [
              {
                bool: {
                  should: [
                    itemTypes,
                    { term: { type: RELATIONSHIP_KI_TYPE } },
                    { terms: { type: [...DREAMING_MEMORY_KI_TYPES] } },
                  ],
                  minimum_should_match: 1,
                },
              },
              {
                bool: {
                  should: [
                    { range: { updated_at: { gt: since } } },
                    ...(afterId
                      ? [
                          {
                            bool: {
                              filter: [
                                { term: { updated_at: since } },
                                { range: { id: { gt: afterId } } },
                              ],
                            },
                          },
                        ]
                      : []),
                  ],
                  minimum_should_match: 1,
                },
              },
              spaceFilter,
            ],
          },
        },
      });
      const kis: DreamedKi[] = [];
      const cursors: ChangeCursor[] = [];
      for (const hit of hits) {
        const position = hit._source as { id?: string; updated_at?: string } | undefined;
        const [latest] = latestOf([hit]);
        if (latest && position?.id !== undefined && position.updated_at !== undefined) {
          kis.push(latest);
          cursors.push({ from: position.updated_at, afterId: position.id });
        }
      }
      const last = cursors.at(-1);
      return {
        kis,
        cursors,
        ...(hits.length === MAINTENANCE_CHANGED_PAGE_SIZE && last && { resume: last }),
      };
    },

    latestByIds,

    citing: (uris) =>
      latestMatching(uris, (part) => [itemTypes, { terms: { 'references.uri': part } }]),

    linking: (kiIds) =>
      latestMatching(kiIds, (part) => [
        { term: { type: RELATIONSHIP_KI_TYPE } },
        relationshipEndsFilter(part),
      ]),

    sweep: async (afterId, size) =>
      latestOf(
        await search({
          size,
          sort: [{ id: 'asc' }],
          collapse: { field: 'id', inner_hits: LATEST },
          ...(afterId && { search_after: [afterId] }),
          query: { bool: { filter: [itemTypes, spaceFilter] } },
        })
      ),

    similar: async (items, size) => {
      const lexical = (ki: DreamedKi): QueryDslQueryContainer => ({
        multi_match: { query: neighborText(ki), fields: ['title', 'content'] },
      });
      const hybrid = (ki: DreamedKi): QueryDslQueryContainer => ({
        bool: {
          should: [
            { semantic: { field: 'content.semantic', query: neighborText(ki) } },
            lexical(ki),
          ],
          minimum_should_match: 1,
        },
      });
      const neighbors = new Map<string, DreamedKi[]>();
      let semantic = true;
      for (const part of chunk(items, MSEARCH_CHUNK_SIZE)) {
        const first = await similarBy(part, size, semantic ? hybrid : lexical, semantic);
        const unsuited = part.filter((_, position) => first[position] === undefined);
        if (unsuited.length > 0) {
          semantic = false;
        }
        const retried = unsuited.length > 0 ? await similarBy(unsuited, size, lexical, false) : [];
        let next = 0;
        part.forEach((ki, position) => {
          const hits = first[position] ?? retried[next++] ?? [];
          neighbors.set(ki.id, latestOf(hits));
        });
      }
      const newest = await latestByIds([...neighbors.values()].flat().map(({ id }) => id));
      return new Map(
        [...neighbors].map(([id, matches]) => [
          id,
          matches.flatMap((match) => newest.get(match.id) ?? []),
        ])
      );
    },

    forgottenSessionMemories: async (since, afterId) => {
      const { forgotten, next } = await sessionMemoryService.readForgotten({
        space: spaceId,
        aiIndexId,
        since,
        ...(afterId && { after: afterId }),
        size: FORGOTTEN_READ_SIZE,
      });
      return {
        memoryIds: forgotten.map(({ id }) => `${SESSION_MEMORY_ID_PREFIX}${id}`),
        cursors: forgotten.map(({ id, forgottenAt }) => ({ from: forgottenAt, afterId: id })),
        ...(next && { resume: { from: next.forgottenAt, afterId: next.id } }),
      };
    },

    sessionMemories: async (memoryIds) => {
      const ids = [...new Set(memoryIds)].flatMap((memoryId) =>
        memoryId.startsWith(SESSION_MEMORY_ID_PREFIX)
          ? [memoryId.slice(SESSION_MEMORY_ID_PREFIX.length)]
          : []
      );
      const found = new Map<string, DreamedKi>();
      for (const part of chunk(ids, TERMS_CHUNK_SIZE)) {
        const latest = await sessionMemoryService.readLatest({ space: spaceId, ids: part });
        for (const revision of latest.values()) {
          const ki = sessionMemoryKiOf(revision, aiIndexId, spaceId);
          if (ki) {
            found.set(ki.id, ki);
          }
        }
      }
      return found;
    },

    countLiveItems: async () => {
      const { values } = await esClient.esql.query(
        {
          query: [
            `FROM ${dest.value} METADATA _id`,
            `WHERE STARTS_WITH(type, "${FACT_TYPE_PREFIX}") OR STARTS_WITH(type, "${ENTITY_TYPE_PREFIX}")`,
            ...kiLifecyclePipeline(dest.type),
            'STATS items = COUNT(*)',
          ].join('\n| '),
          filter: spaceFilter,
        },
        { signal: abortSignal }
      );
      const [[items] = []] = values;
      return typeof items === 'number' ? items : 0;
    },
  };
};
