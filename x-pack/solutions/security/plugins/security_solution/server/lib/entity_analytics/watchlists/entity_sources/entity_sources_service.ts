/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  ElasticsearchClient,
  Logger,
  SavedObjectsClientContract,
  StartServicesAccessor,
} from '@kbn/core/server';
import type { SortResults } from '@elastic/elasticsearch/lib/api/types';
import { CRUDClient } from '@kbn/entity-store/server/domain/crud/crud_client';
import { getEntitiesAlias, ENTITY_LATEST } from '@kbn/entity-store/server';
import { getFakeKibanaRequest } from '@kbn/security-plugin/server/authentication/api_keys/fake_kibana_request';
import type { StartPlugins } from '../../../../plugin';
import type { MonitoringEntitySource } from '../../../../../common/api/entity_analytics/watchlists/data_source/common.gen';
import {
  type IntegrationType,
  WatchlistEntitySourceClient,
  watchlistEntitySourceTypeName,
  type EntitySourceApiKeyFields,
} from './infra';
import { WatchlistConfigClient } from '../management/watchlist_config';
import type { IdentityProvider, WatchlistsByEuid } from '../entities/service';
import { createWatchlistEntitiesService } from '../entities/service';
import { getIndexForWatchlist } from '../entities/utils';
import { getBuiltInIndexSourceDefinition } from './built_in_index_sources';
import { createIndexSyncService } from './sync/index_sync';
import type { FullSyncState } from './sync/update_detection/update_detection';
import type { SyncResult } from './sync/sources_sync';
import { applyBulkRemoveSource } from './bulk/soft_delete';
import type { StaleEntity } from './bulk/soft_delete';
import { MANUAL_SOURCE_ID } from './manual/constants';

interface WatchlistMeta {
  name: string;
  id: string;
  index: string;
}

const DELETION_DETECTION_SOURCE_TYPES = ['index', 'store'] as const;

const buildIdentityProvider = (source: MonitoringEntitySource): IdentityProvider => {
  if (source.type === 'index') return { type: 'index', field: source.identifierField || '' };
  if (source.type === 'store') return { type: 'store', queryRule: source.queryRule || '' };
  return { type: 'integration', name: source.integrationName as IntegrationType };
};

/**
 * Generic paginated search that collects results page by page.
 * The `mapHit` callback extracts the desired value from each hit.
 */
const paginatedSearch = async <T>(
  esClient: ElasticsearchClient,
  params: {
    index: string;
    query: Record<string, unknown>;
    _source: string[] | false;
    sort: Array<Record<string, string>>;
  },
  mapHit: (hit: { _id?: string; _source?: unknown }) => T | undefined,
  abortSignal?: AbortSignal
): Promise<T[]> => {
  const results: T[] = [];
  let searchAfter: SortResults | undefined;
  const pageSize = 1000;

  while (true) {
    if (abortSignal?.aborted) {
      break;
    }

    const response = await esClient.search({
      ...params,
      size: pageSize,
      ...(searchAfter ? { search_after: searchAfter } : {}),
    });

    for (const hit of response.hits.hits) {
      const value = mapHit(hit);
      if (value !== undefined) results.push(value);
    }

    if (response.hits.hits.length < pageSize) break;
    searchAfter = response.hits.hits[response.hits.hits.length - 1].sort;
  }

  return results;
};

export type EntitySourcesService = ReturnType<typeof createEntitySourcesService>;

/**
 * Runs a watchlist sync and never rejects — errors are swallowed and logged.
 * Callers that want fire-and-forget behavior (not waiting on
 * a potentially full entity-store scan, only on the source being saved) should call this as
 * `void syncWatchlistInBackground(...)`;
 */
export const syncWatchlistInBackground = async ({
  watchlistId,
  logContext,
  ...serviceParams
}: {
  watchlistId: string;
  logContext: string;
} & Parameters<typeof createEntitySourcesService>[0]): Promise<void> => {
  const { logger } = serviceParams;
  try {
    const entitySourcesService = createEntitySourcesService(serviceParams);
    await entitySourcesService.syncWatchlist(watchlistId);
    logger.info(`[${logContext}] Background sync completed for watchlist ${watchlistId}`);
  } catch (syncError) {
    const errorMessage = syncError instanceof Error ? syncError.message : String(syncError);
    logger.warn(
      `[${logContext}] Background sync failed for watchlist ${watchlistId}: ${errorMessage}`
    );
  }
};

export const createEntitySourcesService = ({
  esClient,
  soClient,
  logger,
  namespace,
  getStartServices,
  hasEncryptionKey,
}: {
  esClient: ElasticsearchClient;
  soClient: SavedObjectsClientContract;
  logger: Logger;
  namespace: string;
  getStartServices: StartServicesAccessor<StartPlugins>;
  hasEncryptionKey: boolean;
}) => {
  const watchlistClient = new WatchlistConfigClient({ esClient, soClient, logger, namespace });
  const descriptorClient = new WatchlistEntitySourceClient({
    soClient,
    namespace,
    esClient,
    getStartServices,
    logger,
    hasEncryptionKey,
  });
  const crudClient = new CRUDClient({ logger, esClient, namespace });
  const watchlistEntitiesService = createWatchlistEntitiesService({
    esClient,
    namespace,
  });

  /** Returns a scoped ES client for reading from a given index source*/
  const getSourceEsClient = async (
    source: MonitoringEntitySource
  ): Promise<ElasticsearchClient | undefined> => {
    const [coreStart, pluginsStart] = await getStartServices();
    // The installer's index sources have no key: they are read as Kibana, from the index in code.
    if (getBuiltInIndexSourceDefinition(namespace, source)) {
      return coreStart.elasticsearch.client.asInternalUser;
    }
    const esoClient = pluginsStart.encryptedSavedObjects?.getClient({
      includedHiddenTypes: [watchlistEntitySourceTypeName],
    });
    const coreElasticsearchClient = coreStart.elasticsearch.client;
    if (!esoClient) return;

    try {
      const decrypted = await esoClient.getDecryptedAsInternalUser<EntitySourceApiKeyFields>(
        watchlistEntitySourceTypeName,
        source.id,
        { namespace }
      );

      const { apiKeyId, apiKey } = decrypted.attributes;
      if (!apiKeyId || !apiKey) return;

      const apiKeyFakeRequest = getFakeKibanaRequest({ id: apiKeyId, api_key: apiKey });
      return coreElasticsearchClient.asScoped(apiKeyFakeRequest).asCurrentUser;
    } catch (err) {
      logger.warn(
        `[WatchlistSync] Failed to get scoped client for source ${source.id}: ${
          err instanceof Error ? err.message : String(err)
        }`
      );
    }
  };

  /** Returns true and logs if the abort signal has fired. Use as: `if (isAborted(signal, 'context')) break/return;` */
  const isAborted = (signal: AbortSignal | undefined, context: string): boolean => {
    if (signal?.aborted) {
      logger.info(`[WatchlistSync] Abort signal received: ${context}`);
      return true;
    }
    return false;
  };

  /** Finds all entity docs in the watchlist index that belong to a specific source. */
  const findEntitiesBySource = (
    meta: WatchlistMeta,
    sourceId: string,
    abortSignal?: AbortSignal
  ): Promise<StaleEntity[]> =>
    paginatedSearch(
      esClient,
      {
        index: meta.index,
        query: {
          bool: {
            must: [
              { term: { 'labels.source_ids': sourceId } },
              { term: { 'watchlist.id': meta.id } },
            ],
          },
        },
        _source: false,
        sort: [{ 'entity.id': 'asc' }],
      },
      (hit) => (hit._id ? { docId: hit._id, sourceId } : undefined),
      abortSignal
    );

  /** Builds a map of euid → current watchlist memberships from the entity store. */
  const buildWatchlistsByEuid = async (
    meta: WatchlistMeta,
    abortSignal?: AbortSignal
  ): Promise<WatchlistsByEuid> => {
    // Collect euids from the watchlist index
    const euids = await paginatedSearch<string>(
      esClient,
      {
        index: meta.index,
        query: { term: { 'watchlist.id': meta.id } },
        _source: ['entity.id'],
        sort: [{ 'entity.id': 'asc' }],
      },
      (hit) => (hit._source as { entity?: { id?: string } })?.entity?.id,
      abortSignal
    );

    if (euids.length === 0) return new Map();

    // Query entity store for current watchlist memberships
    const watchlistsByEuid: WatchlistsByEuid = new Map();
    const entityStoreIndex = getEntitiesAlias(ENTITY_LATEST, namespace);
    const pageSize = 1000;

    for (let i = 0; i < euids.length; i += pageSize) {
      const batch = euids.slice(i, i + pageSize);
      const response = await esClient.search<Record<string, unknown>>({
        index: entityStoreIndex,
        size: batch.length,
        query: { terms: { 'entity.id': batch } },
        _source: ['entity.id', 'entity.attributes.watchlists'],
      });

      for (const hit of response.hits.hits) {
        const src = hit._source as
          | { entity?: { id?: string; attributes?: { watchlists?: unknown } } }
          | undefined;
        const euid = src?.entity?.id;
        const raw = src?.entity?.attributes?.watchlists;
        if (!euid) {
          // skip
        } else if (Array.isArray(raw)) {
          watchlistsByEuid.set(euid, raw as string[]);
        } else if (typeof raw === 'string') {
          watchlistsByEuid.set(euid, [raw]);
        }
      }
    }

    return watchlistsByEuid;
  };

  /**
   * Removes entities from orphaned sources (sources that no longer exist but
   * still have entities in the watchlist index). Skips active sources and any
   * explicitly ignored source IDs (defaults to skipping MANUAL_SOURCE_ID).
   */
  const cleanupOrphanedEntities = async (
    meta: WatchlistMeta,
    activeSourceIds: string[] = [],
    ignoredSourceIds: string[] = [MANUAL_SOURCE_ID],
    abortSignal?: AbortSignal
  ) => {
    const aggResponse = await esClient.search({
      index: meta.index,
      size: 0,
      query: { term: { 'watchlist.id': meta.id } },
      aggs: {
        source_ids: { terms: { field: 'labels.source_ids', size: 100 } },
      },
    });

    const excludedIds = new Set([...ignoredSourceIds, ...activeSourceIds]);
    const orphanedSourceIds: string[] = (
      (aggResponse.aggregations?.source_ids as { buckets: Array<{ key: string }> })?.buckets ?? []
    )
      .map((b) => b.key)
      .filter((id) => !excludedIds.has(id));

    if (orphanedSourceIds.length === 0) {
      logger.debug(`[WatchlistSync] No orphaned sources for watchlist ${meta.id}`);
      return;
    }

    const watchlistsByEuid = await buildWatchlistsByEuid(meta, abortSignal);

    for (const sourceId of orphanedSourceIds) {
      if (isAborted(abortSignal, 'stopping orphaned entity cleanup')) break;
      const staleEntities = await findEntitiesBySource(meta, sourceId, abortSignal);
      if (staleEntities.length === 0) {
        // No entities for this orphaned source
      } else {
        logger.info(
          `[WatchlistSync] Cleaning up ${staleEntities.length} entities for orphaned source ${sourceId}`
        );

        for (const sourceType of DELETION_DETECTION_SOURCE_TYPES) {
          await applyBulkRemoveSource({
            esClient,
            crudClient,
            logger,
            staleEntities,
            sourceType,
            watchlist: meta,
            watchlistsByEuid,
          });
        }
      }
    }
  };

  const syncWatchlist = async (watchlistId: string, abortSignal?: AbortSignal) => {
    const watchlist = await watchlistClient.get(watchlistId);
    const sourceIds = await watchlistClient.getEntitySourceIds(watchlistId);
    const meta: WatchlistMeta = {
      name: watchlist.name,
      id: watchlist.id || watchlistId,
      index: getIndexForWatchlist(namespace),
    };

    const { sources: existingReferencedSources } = sourceIds.length
      ? await descriptorClient.list({ per_page: sourceIds.length }, sourceIds)
      : { sources: [] };

    await Promise.all(
      existingReferencedSources.map(async (storedSource) => {
        // A built-in index source is read by its definition in code, never by what is stored on it.
        const source = {
          ...storedSource,
          ...getBuiltInIndexSourceDefinition(namespace, storedSource),
        };
        const dataEsClient = source.type === 'index' ? await getSourceEsClient(source) : esClient;
        if (!dataEsClient) {
          logger.warn(`[WatchlistSync] Skipping index source ${source.id}: no API key stored.`);
          return;
        }

        const indexSyncService = createIndexSyncService({
          internalEsClient: esClient,
          dataEsClient,
          crudClient,
          logger,
          descriptorClient,
          watchlist: meta,
        });

        const identity = buildIdentityProvider(source);
        let prevMaxEntityId: string | undefined;
        let lastWatchlistsByEuid: WatchlistsByEuid = new Map();

        // Resolved once per source, before paging, and reused for every page below plus the tail pass
        let fullSyncState: FullSyncState & { completedAt?: string } = { hasNewFullSync: false };
        try {
          fullSyncState = await indexSyncService.resolveFullSyncState(source);
        } catch (error) {
          logger.warn(
            `[WatchlistSync] Failed to resolve full-sync state for source ${source.id}: ${String(
              error
            )}`
          );
        }

        let anySourceCallFailed = false;
        const trackResult = ([result]: SyncResult[]) => {
          if (!result || result.failed) {
            anySourceCallFailed = true;
          }
        };

        for await (const page of watchlistEntitiesService.listEntityStoreEntities(identity)) {
          trackResult(
            await indexSyncService.plainIndexSync(
              [
                {
                  source,
                  entityStoreEntityIdsByType: page.entityIdsByType,
                  correlationMap: page.correlationMap,
                  watchlistsByEuid: page.watchlistsByEuid,
                  pageRange: { gt: prevMaxEntityId, lte: page.maxEntityId },
                },
              ],
              fullSyncState
            )
          );
          prevMaxEntityId = page.maxEntityId;
          lastWatchlistsByEuid = page.watchlistsByEuid;
          if (abortSignal?.aborted) return;
        }

        if (abortSignal?.aborted) return;

        // Tail pass: catch watchlist entries with entity.id beyond the last store page.
        // Empty correlationMap causes detectForIndexSource to no-op (no correlation values to query).
        trackResult(
          await indexSyncService.plainIndexSync(
            [
              {
                source,
                entityStoreEntityIdsByType: { user: [], host: [], service: [], generic: [] },
                correlationMap: new Map(),
                watchlistsByEuid: lastWatchlistsByEuid,
                pageRange: prevMaxEntityId ? { gt: prevMaxEntityId } : undefined,
              },
            ],
            fullSyncState
          )
        );

        if (fullSyncState.hasNewFullSync && fullSyncState.completedAt && !anySourceCallFailed) {
          try {
            await indexSyncService.markFullSyncProcessed(source, fullSyncState.completedAt);
          } catch (error) {
            logger.warn(
              `[WatchlistSync] Failed to persist full-sync marker for source ${source.id}: ${String(
                error
              )}`
            );
          }
        }
      })
    );

    if (isAborted(abortSignal, `after index sync for watchlist ${watchlistId}, skipping cleanup`))
      return;

    // Use ids of sources that are both referenced and still exist (not just referenced) as
    // "active" for cleanup — a source can end up referenced-but-deleted if removing it was
    // interrupted between deleting the source and unlinking the reference; treating a dangling
    // reference as active here would permanently exclude its entities from cleanup.
    const existingSourceIds = existingReferencedSources.map((s) => s.id);
    await cleanupOrphanedEntities(meta, existingSourceIds, undefined, abortSignal);

    logger.info(`[WatchlistSync] Completed sync for watchlist ${watchlistId} (${watchlist.name})`);
  };

  const syncAllWatchlists = async ({ abortSignal }: { abortSignal?: AbortSignal } = {}) => {
    const allWatchlists = await watchlistClient.list();
    // The id field is always present on persisted watchlists (set from saved object id);
    // it is only optional in the shared OpenAPI schema because create requests omit it.
    const watchlists = allWatchlists.filter((w): w is typeof w & { id: string } => w.id != null);

    if (watchlists.length === 0) {
      logger.debug(`No watchlists found for namespace "${namespace}". Skipping sync.`);
      return;
    }

    logger.debug(`Found ${watchlists.length} watchlist(s) to sync in namespace "${namespace}"`);

    for (const watchlist of watchlists) {
      if (isAborted(abortSignal, 'stopping watchlist sync')) break;

      try {
        logger.debug(`Syncing watchlist "${watchlist.name}" (${watchlist.id})`);
        await syncWatchlist(watchlist.id, abortSignal);
      } catch (err) {
        logger.error(
          `Failed to sync watchlist "${watchlist.name}" (${watchlist.id}): ${
            err instanceof Error ? err.message : String(err)
          }`
        );
      }
    }

    if (abortSignal?.aborted) {
      logger.info(
        `[WatchlistSync] Watchlist sync for namespace "${namespace}" stopped (abort) before all ${watchlists.length} watchlist(s) were processed.`
      );
    } else {
      logger.info(
        `[WatchlistSync] Completed sync of ${watchlists.length} watchlist(s) for namespace "${namespace}"`
      );
    }
  };

  const deleteWatchlistEntities = async (watchlistId: string) => {
    const watchlist = await watchlistClient.get(watchlistId);
    const meta: WatchlistMeta = {
      name: watchlist.name,
      id: watchlist.id || watchlistId,
      index: getIndexForWatchlist(namespace),
    };
    // Pass empty ignoredSourceIds so all sources — including manual — are treated as orphaned.
    await cleanupOrphanedEntities(meta, [], []);
  };

  return { syncWatchlist, syncAllWatchlists, deleteWatchlistEntities };
};
