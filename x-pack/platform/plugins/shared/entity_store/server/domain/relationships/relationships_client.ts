/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/logging';
import type { ElasticsearchClient } from '@kbn/core/server';
import type { SortOrder } from '@elastic/elasticsearch/lib/api/types';
import {
  RELATIONSHIP_OBSERVED_ACTION,
  type RelationshipKind,
  type RelationshipMetadataDoc,
} from '../../../common/domain/entity_metadata/relationship_metadata';
import { ENTITY_METADATA, getEntitiesAlias } from '../../../common/domain/entity_index';
import { runWithSpan } from '../../telemetry/traces';
import { searchRelationshipMetadata } from '../../infra/elasticsearch/relationships';
import { edgesIndex } from '../../infra/elasticsearch/edges';
import { relationshipArraysIndex } from '../../infra/elasticsearch/relationship_arrays';
import { openRelationshipsReader } from '../../infra/elasticsearch/relationships_reader';
import { graphReader, openEntityRowsReader } from '../../infra/elasticsearch/graph_reader';
import { clearRelationshipIdsByEntitySource } from '../../infra/elasticsearch';
import { resolveLatestEntitiesIndexName } from '../asset_manager/resolve_entity_store_indices';
import { EntityStoreNotInstalledError } from '../errors';
import type {
  EntityRowsReader,
  EntityRowsReaderOptions,
  GraphReader,
  GraphReaderOptions,
  RelationshipsReader,
  RelationshipsReaderOptions,
} from './types';

// Poll cadence for the background update-by-query behind `clearRelationshipIds`,
// matching the history-snapshot client's settings for the same helper.
const CLEAR_RELATIONSHIPS_POLL_INTERVAL_MS = 30 * 1000;
const CLEAR_RELATIONSHIPS_POLL_MIN_INTERVAL_MS = 5 * 1000;

interface ListRelationshipMetadataParams {
  entityId: string;
  kind?: RelationshipKind;
  target?: string;
  from?: string;
  to?: string;
  page?: number;
  perPage?: number;
  sortField?: '@timestamp' | 'event.ingested';
  sortOrder?: SortOrder;
}

interface EarliestObservationByTargetParams {
  entityId: string;
  kind: RelationshipKind;
  targets: string[];
}

interface EarliestObservationByTargetAggs {
  by_target: {
    buckets: Array<{
      key: string;
      earliest?: { value?: number | null };
    }>;
  };
}

interface ListRelationshipMetadataResult {
  records: RelationshipMetadataDoc[];
  total: number;
  page: number;
  perPage: number;
}

interface ClearRelationshipIdsParams {
  entitySource: string;
  relationshipKey: string;
  signal?: AbortSignal;
}

interface RelationshipsClientDependencies {
  logger: Logger;
  esClient: ElasticsearchClient;
  namespace: string;
}

/**
 * Domain client for entity relationships. Reads relationship records from the
 * entity metadata datastream (filtered by `event.action: relationship_observed`);
 * metadata writes go through the `EntityMetadataClient`. Also clears relationship
 * ids on the latest entities index for snapshot-source maintainers.
 */
export class RelationshipsClient {
  private readonly logger: Logger;
  private readonly esClient: ElasticsearchClient;
  private readonly namespace: string;

  constructor(deps: RelationshipsClientDependencies) {
    this.logger = deps.logger;
    this.esClient = deps.esClient;
    this.namespace = deps.namespace;
    this.initWithTracing();
  }

  private initWithTracing(): void {
    const { namespace } = this;

    const baseListRelationshipMetadata = this.listRelationshipMetadata.bind(this);
    const tracedListRelationshipMetadata = (
      params: ListRelationshipMetadataParams
    ): Promise<ListRelationshipMetadataResult> =>
      runWithSpan({
        name: 'entityStore.relationships.list_metadata',
        namespace,
        attributes: {
          'entity_store.relationships.operation': 'list_metadata',
        },
        cb: () => baseListRelationshipMetadata(params),
      });

    Object.defineProperty(this, 'listRelationshipMetadata', {
      value: tracedListRelationshipMetadata,
      configurable: true,
      writable: true,
    });

    const baseGetEarliestObservationByTarget = this.getEarliestObservationByTarget.bind(this);
    const tracedGetEarliestObservationByTarget = (
      params: EarliestObservationByTargetParams
    ): Promise<Map<string, number>> =>
      runWithSpan({
        name: 'entityStore.relationships.earliest_observation_by_target',
        namespace,
        attributes: {
          'entity_store.relationships.operation': 'earliest_observation_by_target',
        },
        cb: () => baseGetEarliestObservationByTarget(params),
      });

    Object.defineProperty(this, 'getEarliestObservationByTarget', {
      value: tracedGetEarliestObservationByTarget,
      configurable: true,
      writable: true,
    });

    const baseClearRelationshipIds = this.clearRelationshipIds.bind(this);
    const tracedClearRelationshipIds = (
      params: ClearRelationshipIdsParams
    ): Promise<{ updated: number; total: number }> =>
      runWithSpan({
        name: 'entityStore.relationships.clear_relationship_ids',
        namespace,
        attributes: {
          'entity_store.relationships.operation': 'clear_relationship_ids',
          'entity_store.entity_source': params.entitySource,
          'entity_store.relationship_key': params.relationshipKey,
        },
        cb: () => baseClearRelationshipIds(params),
      });

    Object.defineProperty(this, 'clearRelationshipIds', {
      value: tracedClearRelationshipIds,
      configurable: true,
      writable: true,
    });
  }

  public async listRelationshipMetadata(
    params: ListRelationshipMetadataParams
  ): Promise<ListRelationshipMetadataResult> {
    const page = params.page ?? 1;
    const perPage = params.perPage ?? 10;
    const sortField = params.sortField ?? '@timestamp';
    const sortOrder: SortOrder = params.sortOrder ?? 'desc';

    const resp = await searchRelationshipMetadata(this.esClient, {
      index: getEntitiesAlias(ENTITY_METADATA, this.namespace),
      entityId: params.entityId,
      kind: params.kind,
      target: params.target,
      from: params.from,
      to: params.to,
      sortField,
      sortOrder,
      pageOffset: (page - 1) * perPage,
      pageSize: perPage,
    });

    const records = resp.hits.hits
      .map((hit) => hit._source)
      .filter((src): src is RelationshipMetadataDoc => src !== undefined);
    const total =
      typeof resp.hits.total === 'number' ? resp.hits.total : (resp.hits.total?.value ?? 0);

    return { records, total, page, perPage };
  }

  public async getEarliestObservationByTarget(
    params: EarliestObservationByTargetParams
  ): Promise<Map<string, number>> {
    const { entityId, kind, targets } = params;
    const result = new Map<string, number>();
    if (targets.length === 0) return result;

    const targetField = `entity.relationships.${kind}.target`;
    const resp = await this.esClient.search<unknown, EarliestObservationByTargetAggs>({
      index: getEntitiesAlias(ENTITY_METADATA, this.namespace),
      size: 0,
      track_total_hits: false,
      query: {
        bool: {
          filter: [
            { term: { 'event.action': RELATIONSHIP_OBSERVED_ACTION } },
            { term: { 'entity.id': entityId } },
            { terms: { [targetField]: targets } },
          ],
        },
      },
      aggs: {
        by_target: {
          terms: { field: targetField, include: targets, size: targets.length },
          aggs: { earliest: { min: { field: '@timestamp' } } },
        },
      },
    });

    const buckets = resp.aggregations?.by_target.buckets ?? [];
    for (const bucket of buckets) {
      const earliestMs = bucket.earliest?.value;
      if (typeof earliestMs === 'number') result.set(bucket.key, earliestMs);
    }

    return result;
  }

  /**
   * Runs `run` with a reader over the space's relationships, holding one point in time until
   * `run` settles, so every read sees the same relationships.
   */
  public async withReader<T>(
    options: RelationshipsReaderOptions,
    run: (reader: RelationshipsReader) => Promise<T>
  ): Promise<T> {
    const { format, kinds } = options;
    const relationshipsIndex =
      format === 'arrays'
        ? await relationshipArraysIndex(
            this.esClient,
            await resolveLatestEntitiesIndexName(this.esClient, this.namespace),
            kinds
          )
        : edgesIndex(this.namespace, kinds);
    const { reader, close } = await openRelationshipsReader(
      this.esClient,
      relationshipsIndex,
      options
    );
    try {
      return await run(reader);
    } finally {
      await close();
    }
  }

  /**
   * A reader of the space's whole graph, for a job that holds it in memory: every entity of the
   * latest entities index, and every relationship of the options' kinds, from the edges index or
   * the relationship arrays. Each read holds a point in time of its own until it ends.
   */
  public async graphReader(options: GraphReaderOptions): Promise<GraphReader> {
    const { format, kinds } = options;
    const entitiesIndex = await resolveLatestEntitiesIndexName(this.esClient, this.namespace);
    const relationshipsIndex =
      format === 'arrays'
        ? await relationshipArraysIndex(this.esClient, entitiesIndex, kinds)
        : edgesIndex(this.namespace, kinds);
    return graphReader(this.esClient, entitiesIndex, relationshipsIndex, options);
  }

  /**
   * Runs `run` with a reader of the space's entities, each with the relationships of the options'
   * kinds its arrays hold, for a job that reads the graph again on every pass instead of holding
   * it. One point in time is held until `run` settles, so every read gives the same entities in
   * the same order.
   */
  public async withEntityRowsReader<T>(
    options: EntityRowsReaderOptions,
    run: (reader: EntityRowsReader) => Promise<T>
  ): Promise<T> {
    const entitiesIndex = await resolveLatestEntitiesIndexName(this.esClient, this.namespace);
    const arraysIndex = await relationshipArraysIndex(this.esClient, entitiesIndex, options.kinds);
    const { reader, close } = await openEntityRowsReader(
      this.esClient,
      entitiesIndex,
      arraysIndex,
      options
    );
    try {
      return await run(reader);
    } finally {
      await close();
    }
  }

  /**
   * Clears `entity.relationships.<relationshipKey>.ids` for every entity from
   * `entitySource`. Intended for snapshot-source maintainers that repopulate the
   * relationship from a full scan immediately afterwards.
   *
   * Runs as a background task and polls until it completes: this is a
   * full-index mutation, so on a large tenant a synchronous update-by-query can
   * exceed the client's request timeout and abandon the reset half-applied.
   * `forever: true` defers to the caller's own budget (the maintainer's 1h task
   * timeout) and to `signal` for cancellation.
   */
  public async clearRelationshipIds({
    entitySource,
    relationshipKey,
    signal,
  }: ClearRelationshipIdsParams): Promise<{ updated: number; total: number }> {
    const index = await resolveLatestEntitiesIndexName(this.esClient, this.namespace);
    const exists = await this.esClient.indices.exists({ index });
    if (!exists) {
      throw new EntityStoreNotInstalledError();
    }

    return clearRelationshipIdsByEntitySource(this.esClient, {
      index,
      entitySource,
      relationshipKey,
      signal,
      waitForTask: {
        logger: this.logger,
        minTimeout: CLEAR_RELATIONSHIPS_POLL_MIN_INTERVAL_MS,
        maxTimeout: CLEAR_RELATIONSHIPS_POLL_INTERVAL_MS,
        forever: true,
      },
    });
  }
}
