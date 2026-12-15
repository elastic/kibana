/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger, IScopedClusterClient } from '@kbn/core/server';
import type { EsqlToRecords } from '@elastic/elasticsearch/lib/helpers';
import type { ProjectRouting } from '@kbn/cloud-security-posture-common/schema/graph/v1';
import { fetchEvents } from './fetch_events_graph';
import { fetchEntities, fetchEntityRelationships } from './fetch_entity_relationships_graph';
import {
  regroupEvents,
  enrichEventDocData,
  regroupRelationships,
  enrichRelationshipDocData,
  enrichEntityRecords,
} from './parse_records';
import { fetchEntityEnrichment, type EntityEnrichmentFields } from './fetch_entity_enrichment';
import { resolveEntitiesIndexName, addValuesToSet } from './utils';
import type {
  EsQuery,
  EntityId,
  OriginEventId,
  EventEdge,
  EventEsqlRow,
  RelationshipEdge,
  RelationshipEsqlRow,
  EntityRecord,
  AiSummaryReader,
  GraphAiSummary,
} from './types';

export interface FetchGraphParams {
  esClient: IScopedClusterClient;
  logger: Logger;
  start: string | number;
  end: string | number;
  originEventIds: OriginEventId[];
  showUnknownTarget: boolean;
  indexPatterns: string[];
  spaceId: string;
  esQuery?: EsQuery;
  entityIds?: EntityId[];
  pinnedIds?: string[];
  projectRouting?: ProjectRouting;
  integrationRuntimeEvalsEnabled?: boolean;
  /**
   * Reads the origin entity's persisted AI summary as the current user. Set by the route only
   * when the license and privilege gates pass; when absent no summary is read. A failing reader
   * is tolerated: the graph is still returned, without a summary.
   */
  aiSummaryReader?: AiSummaryReader;
}

export interface FetchGraphResult {
  events: EventEdge[];
  relationships: RelationshipEdge[];
  entities: EntityRecord[];
}

const emptyEventsResult: EsqlToRecords<EventEsqlRow> = { columns: [], records: [] };
const emptyRelationshipsResult: EsqlToRecords<RelationshipEsqlRow> = { columns: [], records: [] };
const emptyEntitiesResult: EsqlToRecords<EntityRecord> = { columns: [], records: [] };

/**
 * Fetches graph data including both events and entity relationships.
 * Orchestrates parallel fetching of events from logs/alerts and relationships from entity store.
 * After fetching, performs a single consolidated enrichment query and re-groups results
 * by type/subtype, restoring the previous LOOKUP JOIN behavior in a CPS-safe way.
 */
export const fetchGraph = async ({
  esClient,
  logger,
  start,
  end,
  originEventIds,
  showUnknownTarget,
  indexPatterns,
  spaceId,
  esQuery,
  entityIds,
  pinnedIds,
  projectRouting,
  integrationRuntimeEvalsEnabled,
  aiSummaryReader,
}: FetchGraphParams): Promise<FetchGraphResult> => {
  // Only fetch events when originEventIds or esQuery are provided
  const hasOriginEventIds = originEventIds.length > 0;
  const hasEsQuery =
    !!esQuery?.bool.filter?.length ||
    !!esQuery?.bool.must?.length ||
    !!esQuery?.bool.should?.length ||
    !!esQuery?.bool.must_not?.length;

  const hasEntityIds = entityIds && entityIds.length > 0;

  // Single index resolution upfront (null when no live index), reused by all
  // entity-store-backed fetches and the downstream enrichment query. Runs in parallel
  // with the events fetch since events hit logs/alerts indices and don't depend on it.
  const [eventsResult, entityStoreIndexName] = await Promise.all([
    hasOriginEventIds || hasEsQuery
      ? fetchEvents({
          esClient,
          logger,
          start,
          end,
          originEventIds,
          showUnknownTarget,
          indexPatterns,
          spaceId,
          esQuery,
          pinnedIds,
          projectRouting,
          integrationRuntimeEvalsEnabled,
        }).catch((error) => {
          logger.error(`Failed to fetch events: ${error.message}`);
          throw error;
        })
      : Promise.resolve(emptyEventsResult),
    resolveEntitiesIndexName(esClient, logger, spaceId),
  ]);

  // Relationships and pinned entities both require the entity store index.
  const relationshipsPromise = hasEntityIds
    ? fetchEntityRelationships({
        esClient,
        logger,
        entityIds,
        entityStoreIndexName,
        pinnedIds,
      }).catch((error) => {
        logger.error(`Failed to fetch entity relationships: ${error.message}`);
        throw error;
      })
    : Promise.resolve(emptyRelationshipsResult);

  // We fetch the entities just in case they don't have any relationships. We would still like to see them in the graph.
  // These entities suppose to be pinned anyway. So there's no worry that they might be part of a group.
  const entitiesPromise = hasEntityIds
    ? fetchEntities({
        esClient,
        logger,
        entityIds,
        entityStoreIndexName,
      }).catch((error) => {
        logger.error(`Failed to fetch entities: ${error.message}`);
        throw error;
      })
    : Promise.resolve(emptyEntitiesResult);

  const [relationshipsResult, entitiesResult] = await Promise.all([
    relationshipsPromise,
    entitiesPromise,
  ]);

  logger.trace(
    `Fetched [events: ${eventsResult.records.length}] [relationships: ${relationshipsResult.records.length}]`
  );

  // Collect all entity IDs for a single consolidated enrichment query
  const allEntityIds = new Set<string>();
  for (const r of eventsResult.records) {
    addValuesToSet(allEntityIds, r.actorEntityId, { dropEmpty: true });
    addValuesToSet(allEntityIds, r.targetEntityId, { dropEmpty: true });
  }
  for (const r of relationshipsResult.records) {
    // actorIds / targetIds are the multi-value sets of same-type actors/targets merged in the
    // ES|QL STATS (targetId is no longer a STATS group key — see fetch_entity_relationships_graph).
    addValuesToSet(allEntityIds, r.actorIds, { dropEmpty: true });
    addValuesToSet(allEntityIds, r.targetIds, { dropEmpty: true });
  }
  for (const r of entitiesResult.records) {
    if (r.id) allEntityIds.add(r.id);
  }

  // The summary is only shown for the (single) origin entity, and only when it is in the entity
  // store (i.e. part of the ids being enriched). It runs concurrently with the enrichment pass.
  const originEntityId = entityIds?.find(({ isOrigin }) => isOrigin)?.id;
  // A failing read (rejection or synchronous throw) only means no summary, never a failed graph.
  // The entity id is deliberately not logged: origin ids may contain PII.
  const readAiSummary = async (
    reader: AiSummaryReader,
    entityId: string
  ): Promise<GraphAiSummary | undefined> => {
    try {
      return await reader(entityId);
    } catch (error) {
      logger.warn(`Failed to read entity AI summary: ${error.message}`);
      return undefined;
    }
  };
  const aiSummaryPromise =
    aiSummaryReader && originEntityId != null && allEntityIds.has(originEntityId)
      ? readAiSummary(aiSummaryReader, originEntityId)
      : Promise.resolve(undefined);

  const enrichmentPromise =
    allEntityIds.size > 0
      ? fetchEntityEnrichment({
          esClient,
          logger,
          entityIds: [...allEntityIds],
          entityStoreIndexName,
        }).catch((error) => {
          logger.error(`Failed to enrich entities: ${error.message}`);
          throw error;
        })
      : Promise.resolve(new Map<string, EntityEnrichmentFields>());

  const [enrichmentMap, aiSummary] = await Promise.all([enrichmentPromise, aiSummaryPromise]);

  // rebuildDocData emits the summary on the entity doc from here; no entry in the map means the
  // origin is not in the entity store, so there is nothing to attach it to.
  const originEnrichment = originEntityId != null ? enrichmentMap.get(originEntityId) : undefined;
  if (aiSummary && originEntityId != null && originEnrichment) {
    enrichmentMap.set(originEntityId, { ...originEnrichment, aiSummary });
  }

  return {
    events: enrichEventDocData(regroupEvents(eventsResult.records, enrichmentMap), enrichmentMap),
    relationships: enrichRelationshipDocData(
      regroupRelationships(relationshipsResult.records, enrichmentMap),
      enrichmentMap
    ),
    entities: enrichEntityRecords(entitiesResult.records, enrichmentMap),
  };
};
