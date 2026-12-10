/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { QueryDslQueryContainer, SortResults } from '@elastic/elasticsearch/lib/api/types';
import type { ElasticsearchClient } from '@kbn/core/server';
import { ENTITY_ID_FIELD } from '../../../common/domain/definitions/common_fields';
import type {
  EntityRelationships,
  EntityRowsReader,
  EntityRowsReaderOptions,
  GraphEntity,
  GraphReader,
  GraphReaderOptions,
  GraphSearch,
  Relationship,
} from '../../domain/relationships/types';
import { kindOfIdsField } from './relationship_arrays';
import {
  RelationshipsIndexNotFoundError,
  type HitFields,
  type RelationshipsIndex,
} from './relationships_reader';

// Reads the whole graph of a space, for the jobs that hold it in memory: every entity of the latest
// entities index, then every relationship of a RelationshipsIndex. Each read pages one point in
// time to its end with search_after, from doc values, cut into as many slices as requests may be in
// flight, so each slice has one request open at a time.

/** Hits a page may return at default settings (index.max_result_window). */
const PAGE_SIZE = 10_000;
const KEEP_ALIVE = '5m';

const SUB_TYPE_FIELD = 'entity.sub_type';
const CRITICALITY_FIELD = 'asset.criticality';

interface Scan {
  readonly read: GraphSearch['read'];
  readonly index: string;
  readonly query: QueryDslQueryContainer;
  readonly docvalueFields: readonly string[];
}

interface SlicePage {
  readonly slice: number;
  readonly hits: readonly HitFields[];
  readonly next?: SortResults;
}

const isNotFound = (error: unknown): boolean =>
  (error as { meta?: { statusCode?: number } })?.meta?.statusCode === 404;

const closePointInTime = async (esClient: ElasticsearchClient, id: string): Promise<void> => {
  try {
    await esClient.closePointInTime({ id });
  } catch (error) {
    // A point in time left idle past its keep alive has already closed itself.
    if (!isNotFound(error)) throw error;
  }
};

/** Every document the query matches, a page at a time, as each hit's doc values. */
const scan = async function* (
  esClient: ElasticsearchClient,
  { read, index, query, docvalueFields }: Scan,
  { requestsInFlight, signal, onSearch }: GraphReaderOptions
): AsyncGenerator<readonly HitFields[]> {
  let pitId: string;
  try {
    ({ id: pitId } = await esClient.openPointInTime({ index, keep_alive: KEEP_ALIVE }, { signal }));
  } catch (error) {
    if (isNotFound(error)) throw new RelationshipsIndexNotFoundError(index);
    throw error;
  }
  const slices = Math.max(1, requestsInFlight);

  const readPage = async (slice: number, searchAfter?: SortResults): Promise<SlicePage> => {
    const sentAt = performance.now();
    const response = await esClient.search<unknown>(
      {
        size: PAGE_SIZE,
        track_total_hits: false,
        _source: false,
        docvalue_fields: [...docvalueFields],
        query,
        pit: { id: pitId, keep_alive: KEEP_ALIVE },
        sort: ['_shard_doc'],
        // The client types a slice's id as a string; Elasticsearch reads it as a number either way.
        ...(slices > 1 && { slice: { id: String(slice), max: slices } }),
        ...(searchAfter && { search_after: searchAfter }),
      },
      { signal }
    );
    pitId = response.pit_id ?? pitId;
    const { hits } = response.hits;
    onSearch?.({
      read,
      tookMs: response.took,
      roundTripMs: performance.now() - sentAt,
      documents: hits.length,
    });
    const last = hits[hits.length - 1];
    return {
      slice,
      hits: hits.map(({ fields }) => fields ?? {}),
      next: hits.length === PAGE_SIZE && last?.sort ? last.sort : undefined,
    };
  };

  // One request per slice: a slice's next page is asked for as soon as its last one arrives,
  // before that page is handed on.
  const inFlight = new Map<number, Promise<SlicePage>>();
  for (let slice = 0; slice < slices; slice++) inFlight.set(slice, readPage(slice));
  try {
    while (inFlight.size > 0) {
      const page = await Promise.race(inFlight.values());
      inFlight.delete(page.slice);
      if (page.next) inFlight.set(page.slice, readPage(page.slice, page.next));
      yield page.hits;
    }
  } finally {
    // A caller that stops early leaves requests in flight. Let them settle before closing.
    await Promise.allSettled(inFlight.values());
    await closePointInTime(esClient, pitId);
  }
};

const entityOf = (fields: HitFields): GraphEntity | undefined => {
  const entityId = fields[ENTITY_ID_FIELD]?.[0];
  if (typeof entityId !== 'string' || entityId === '') return undefined;
  const criticality = fields[CRITICALITY_FIELD]?.[0];
  return {
    entityId,
    subType: String(fields[SUB_TYPE_FIELD]?.[0] ?? ''),
    ...(typeof criticality === 'string' && { criticality }),
  };
};

/**
 * A reader of the whole graph: the entities of entitiesIndex and the relationships of
 * relationshipsIndex. Nothing is read until one of its reads is iterated. A read of an index that
 * doesn't exist throws RelationshipsIndexNotFoundError.
 */
export const graphReader = (
  esClient: ElasticsearchClient,
  entitiesIndex: string,
  relationshipsIndex: RelationshipsIndex,
  options: GraphReaderOptions
): GraphReader => {
  const everyEntity: Scan = {
    read: 'entities',
    index: entitiesIndex,
    query: { match_all: {} },
    docvalueFields: [ENTITY_ID_FIELD, SUB_TYPE_FIELD, CRITICALITY_FIELD],
  };
  const everyRelationship: Scan = {
    read: 'relationships',
    index: relationshipsIndex.index,
    query: relationshipsIndex.queryAll,
    docvalueFields: relationshipsIndex.docvalueFields,
  };
  return {
    countEntities: async () => {
      const { count } = await esClient.count({ index: entitiesIndex }, { signal: options.signal });
      return count;
    },
    async *entities(): AsyncGenerator<readonly GraphEntity[]> {
      for await (const page of scan(esClient, everyEntity, options)) {
        yield page.flatMap((fields) => entityOf(fields) ?? []);
      }
    },
    async *relationships(): AsyncGenerator<readonly Relationship[]> {
      for await (const page of scan(esClient, everyRelationship, options)) {
        yield page.flatMap((fields) => relationshipsIndex.relationshipsIn(fields));
      }
    },
  };
};

/**
 * Opens a reader of the entities of entitiesIndex, each with the relationships its arrays hold,
 * for a job that reads the graph again on every pass. arraysIndex is the RelationshipsIndex of the
 * relationship arrays on the same index. One point in time is held until close is called, and each
 * read pages it in shard order with one request at a time, so every read gives the entities in
 * the same order.
 */
export const openEntityRowsReader = async (
  esClient: ElasticsearchClient,
  entitiesIndex: string,
  arraysIndex: RelationshipsIndex,
  { signal, onSearch }: EntityRowsReaderOptions
): Promise<{ reader: EntityRowsReader; close: () => Promise<void> }> => {
  let { id: pitId } = await esClient.openPointInTime(
    { index: entitiesIndex, keep_alive: KEEP_ALIVE },
    { signal }
  );
  // Each ids field with the kind it holds, in the arrays index's own order.
  const kindFields = arraysIndex.docvalueFields.flatMap((field) => {
    const kind = kindOfIdsField(field);
    return kind === undefined ? [] : [{ field, kind }];
  });

  const rowOf = (fields: HitFields): EntityRelationships | undefined => {
    const entityId = fields[ENTITY_ID_FIELD]?.[0];
    if (typeof entityId !== 'string' || entityId === '') return undefined;
    const targetEntityIds: string[] = [];
    const kinds: string[] = [];
    for (const { field, kind } of kindFields) {
      for (const targetEntityId of (fields[field] ?? []) as string[]) {
        targetEntityIds.push(targetEntityId);
        kinds.push(kind);
      }
    }
    return { entityId, targetEntityIds, kinds };
  };

  const rows = async function* (idsOnly: boolean): AsyncGenerator<readonly EntityRelationships[]> {
    const docvalueFields = idsOnly
      ? [ENTITY_ID_FIELD]
      : [ENTITY_ID_FIELD, ...kindFields.map(({ field }) => field)];
    let searchAfter: SortResults | undefined;
    for (;;) {
      const sentAt = performance.now();
      const response = await esClient.search<unknown>(
        {
          size: PAGE_SIZE,
          track_total_hits: false,
          _source: false,
          docvalue_fields: docvalueFields,
          query: { match_all: {} },
          pit: { id: pitId, keep_alive: KEEP_ALIVE },
          sort: ['_shard_doc'],
          ...(searchAfter && { search_after: searchAfter }),
        },
        { signal }
      );
      pitId = response.pit_id ?? pitId;
      const { hits } = response.hits;
      onSearch?.({
        read: 'rows',
        tookMs: response.took,
        roundTripMs: performance.now() - sentAt,
        documents: hits.length,
      });
      yield hits.flatMap(({ fields }) => rowOf(fields ?? {}) ?? []);
      const last = hits[hits.length - 1];
      if (hits.length < PAGE_SIZE || !last?.sort) return;
      searchAfter = last.sort;
    }
  };

  return {
    reader: {
      countEntities: async () => {
        const { count } = await esClient.count({ index: entitiesIndex }, { signal });
        return count;
      },
      rows,
    },
    close: () => closePointInTime(esClient, pitId),
  };
};
