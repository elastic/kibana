/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  QueryDslQueryContainer,
  SearchHit,
  SortResults,
} from '@elastic/elasticsearch/lib/api/types';
import type { ElasticsearchClient } from '@kbn/core/server';
import type {
  Relationship,
  RelationshipsReader,
  RelationshipsReaderOptions,
} from '../../domain/relationships/types';

// Reads the relationships into a set of entities with Query DSL and search_after, from one point
// in time for the reader's life: each chunk of target ids is paged through to its end, whatever the
// row limits of ES|QL. A RelationshipsIndex says where the relationships are stored and how a hit
// becomes relationships.

/** A terms query's most terms (index.max_terms_count), and the most ids a request carries. */
export const MAX_TERMS = 65_536;
/** Hits a page may return at default settings (index.max_result_window). */
const PAGE_SIZE = 10_000;
const KEEP_ALIVE = '5m';

export type HitFields = NonNullable<SearchHit['fields']>;

/** Where a space's relationships are stored, and how to search them by target. */
export interface RelationshipsIndex {
  readonly index: string;
  /** Target ids a search is sent at most, so that its query holds at most MAX_TERMS terms. */
  readonly chunkSize: number;
  /** Matches the documents holding a relationship into any of these entities. */
  readonly query: (targetIds: readonly string[]) => QueryDslQueryContainer;
  /**
   * Matches at least every document holding a relationship, for a reader of the whole graph. It may
   * match documents holding none: those give no relationships.
   */
  readonly queryAll: QueryDslQueryContainer;
  readonly docvalueFields: readonly string[];
  /**
   * The relationships a matched document holds into any of these entities, or every relationship
   * it holds when no entities are given.
   */
  readonly relationshipsIn: (fields: HitFields, targetIds?: ReadonlySet<string>) => Relationship[];
}

export class RelationshipsIndexNotFoundError extends Error {
  constructor(index: string) {
    super(`The index ${index} doesn't exist, so there are no relationships to read`);
  }
}

interface PageState {
  readonly chunk: readonly string[];
  readonly targetIds: ReadonlySet<string>;
  readonly searchAfter?: SortResults;
}

interface PageResult {
  readonly relationships: readonly Relationship[];
  readonly next?: PageState;
}

const isNotFound = (error: unknown): boolean =>
  (error as { meta?: { statusCode?: number } })?.meta?.statusCode === 404;

/**
 * Opens a reader over a RelationshipsIndex, with one point in time held until close is called.
 * Throws RelationshipsIndexNotFoundError when the index doesn't exist.
 */
export const openRelationshipsReader = async (
  esClient: ElasticsearchClient,
  { index, chunkSize, query, docvalueFields, relationshipsIn }: RelationshipsIndex,
  { requestsInFlight, signal, onSearch }: RelationshipsReaderOptions
): Promise<{ reader: RelationshipsReader; close: () => Promise<void> }> => {
  let pitId: string;
  try {
    ({ id: pitId } = await esClient.openPointInTime({ index, keep_alive: KEEP_ALIVE }, { signal }));
  } catch (error) {
    if (isNotFound(error)) throw new RelationshipsIndexNotFoundError(index);
    throw error;
  }

  const readPage = async (state: PageState): Promise<PageResult> => {
    const sentAt = performance.now();
    const response = await esClient.search<unknown>(
      {
        size: PAGE_SIZE,
        track_total_hits: false,
        _source: false,
        docvalue_fields: [...docvalueFields],
        query: query(state.chunk),
        pit: { id: pitId, keep_alive: KEEP_ALIVE },
        sort: ['_shard_doc'],
        ...(state.searchAfter && { search_after: state.searchAfter }),
      },
      { signal }
    );
    pitId = response.pit_id ?? pitId;
    const { hits } = response.hits;
    const relationships = hits.flatMap(({ fields }) =>
      relationshipsIn(fields ?? {}, state.targetIds)
    );
    onSearch?.({
      tookMs: response.took,
      roundTripMs: performance.now() - sentAt,
      relationships: relationships.length,
    });
    const last = hits[hits.length - 1];
    return {
      relationships,
      next:
        hits.length === PAGE_SIZE && last?.sort ? { ...state, searchAfter: last.sort } : undefined,
    };
  };

  const relationshipsInto = async function* (
    entityIds: readonly string[]
  ): AsyncGenerator<readonly Relationship[]> {
    const chunks: Array<readonly string[]> = [];
    for (let at = 0; at < entityIds.length; at += chunkSize) {
      chunks.push(entityIds.slice(at, at + chunkSize));
    }
    const firstPage = (chunk: readonly string[]): PageState => ({
      chunk,
      targetIds: new Set(chunk),
    });
    // Up to requestsInFlight pages are read at once. A chunk's next page is asked for as soon as
    // its last one arrives, before that page is handed on.
    const inFlight = new Map<number, Promise<{ slot: number; page: PageResult }>>();
    let nextChunk = 0;
    let nextSlot = 0;
    const start = (state: PageState): void => {
      const slot = nextSlot++;
      inFlight.set(
        slot,
        readPage(state).then((page) => ({ slot, page }))
      );
    };
    while (nextChunk < chunks.length && inFlight.size < requestsInFlight) {
      start(firstPage(chunks[nextChunk++]));
    }
    try {
      while (inFlight.size > 0) {
        const { slot, page } = await Promise.race(inFlight.values());
        inFlight.delete(slot);
        if (page.next) start(page.next);
        else if (nextChunk < chunks.length) start(firstPage(chunks[nextChunk++]));
        yield page.relationships;
      }
    } finally {
      // A caller that stops early leaves requests in flight. Let them settle before returning.
      await Promise.allSettled(inFlight.values());
    }
  };

  return {
    reader: { relationshipsInto },
    close: async () => {
      try {
        await esClient.closePointInTime({ id: pitId });
      } catch (error) {
        // A point in time left idle past its keep alive has already closed itself.
        if (!isNotFound(error)) throw error;
      }
    },
  };
};
