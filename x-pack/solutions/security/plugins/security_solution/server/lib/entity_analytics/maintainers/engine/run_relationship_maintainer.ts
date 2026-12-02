/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { randomUUID } from 'crypto';

import type { ElasticsearchClient } from '@kbn/core/server';
import type { Logger } from '@kbn/logging';
import type {
  EntityUpdateClient,
  EntityMetadataClient,
  RelationshipsClient,
} from '@kbn/entity-store/server';

import type {
  RelationshipIntegrationConfig,
  RelationshipMaintainerName,
  CompositeAfterKey,
  CompositeBucket,
} from './types';
import {
  buildActorDiscoveryQuery,
  buildActorPageFilter,
  buildLookbackFilter,
  getPageActorValues,
} from './build_actor_discovery_query';
import { getRelationshipKeys, preRunReset } from './pre_run_reset';
import { isIndexNotFound, errMsg } from './es_errors';
import { buildTargetsPerActorQuery } from './build_targets_per_actor_query';
import { parseTargetsPerActorRows } from './parse_targets_per_actor_rows';
import {
  writeEntityIds,
  type LinkChanges,
  type WriteEntityIdsResult,
  type WriteEntityIdsPageState,
} from './update_entities';
import {
  writeRelationshipMetadatas,
  type WriteRelationshipMetadatasResult,
} from './write_relationship_metadatas';
import { LOOKBACK_WINDOW, MAX_ITERATIONS, DEFAULT_ESQL_TIMEOUT_MS } from './constants';
import { assertValidNamespace } from './validate_namespace';
import type {
  IntegrationStage,
  RelationshipMaintainerSourceResult,
  RelationshipMaintainerTelemetryCollector,
} from '../types';
export type { RelationshipMaintainerSourceResult, RelationshipMaintainerTelemetryCollector };

interface CompositeAggregations {
  users: {
    buckets: CompositeBucket[];
    after_key?: CompositeAfterKey;
  };
}

interface EsqlQueryResult {
  columns: Array<{ name: string; type: string }>;
  values: unknown[][];
}

function mergeRelTypeApplied(
  a: Record<string, number>,
  b: Record<string, number>
): Record<string, number> {
  const merged = { ...a };
  for (const [k, v] of Object.entries(b)) {
    merged[k] = (merged[k] ?? 0) + v;
  }
  return merged;
}

function mergeLinkChanges(
  a: Record<string, LinkChanges>,
  b: Record<string, LinkChanges>
): Record<string, LinkChanges> {
  const merged = { ...a };
  for (const [relType, { added, removed }] of Object.entries(b)) {
    merged[relType] = {
      added: (merged[relType]?.added ?? 0) + added,
      removed: (merged[relType]?.removed ?? 0) + removed,
    };
  }
  return merged;
}

/** Returns the actor page on success, null to stop iteration (index missing or aborted), throws on real error. */
async function fetchActorPage(
  config: RelationshipIntegrationConfig,
  esClient: ElasticsearchClient,
  logger: Logger,
  namespace: string,
  afterKey: CompositeAfterKey | undefined,
  transportOpts: { signal?: AbortSignal; requestTimeout?: number } | undefined,
  signal: AbortSignal | undefined,
  logPrefix: string
): Promise<{ buckets: CompositeBucket[]; newAfterKey: CompositeAfterKey | undefined } | null> {
  try {
    const result = await esClient.search(
      { index: config.indexPattern(namespace), ...buildActorDiscoveryQuery(config, afterKey) },
      transportOpts
    );
    const aggs = result.aggregations as CompositeAggregations | undefined;
    return {
      buckets: aggs?.users?.buckets ?? [],
      newAfterKey: aggs?.users?.after_key,
    };
  } catch (err) {
    if (isIndexNotFound(err)) {
      logger.info(`${logPrefix} Index "${config.indexPattern(namespace)}" not found, skipping`);
      return null;
    }
    if (signal?.aborted) {
      logger.info(`${logPrefix} Aborted during composite aggregation`);
      return null;
    }
    throw err;
  }
}

/** Returns the ES|QL result on success, null to stop iteration (aborted), throws on real error. */
async function fetchTargetsForActors(
  config: RelationshipIntegrationConfig,
  esClient: ElasticsearchClient,
  logger: Logger,
  namespace: string,
  buckets: CompositeBucket[],
  transportOpts: { signal?: AbortSignal; requestTimeout?: number } | undefined,
  signal: AbortSignal | undefined,
  logPrefix: string
): Promise<EsqlQueryResult | null> {
  const esqlFilter = {
    bool: {
      filter: [...buildLookbackFilter(config), buildActorPageFilter(config, buckets)],
    },
  };
  const pageActorValues =
    config.kind === 'override' && config.scopeToPageActorValues
      ? getPageActorValues(config, buckets)
      : undefined;
  try {
    const result = await esClient.esql.query(
      {
        query: buildTargetsPerActorQuery(config, namespace, pageActorValues),
        filter: esqlFilter,
        ...(pageActorValues ? { params: pageActorValues } : {}),
      },
      transportOpts
    );
    // Defense in depth: ES|QL responses are typed loosely on the client,
    // and a partial-success or future protocol change could omit columns/values.
    // Guarding here means the engine logs a warning and skips the page rather
    // than crashing in `parseTargetsPerActorRows` with a misleading TypeError.
    const typed = result as unknown as Partial<EsqlQueryResult>;
    if (!Array.isArray(typed.columns) || !Array.isArray(typed.values)) {
      logger.warn(
        `${logPrefix} ES|QL returned unexpected response shape (columns or values not arrays); skipping page`
      );
      return null;
    }

    return { columns: typed.columns, values: typed.values };
  } catch (err) {
    if (signal?.aborted) {
      logger.info(`${logPrefix} Aborted during ES|QL query`);
      return null;
    }
    throw err;
  }
}

/**
 * Runs Step 1 + Step 2 + write for one integration end-to-end. Writes each
 * page's records to the entity store immediately after parsing, so the engine
 * never holds more than one page of records in memory at a time.
 *
 * Memory bound: one page's records at a time (≤ COMPOSITE_PAGE_SIZE per page).
 *
 * Abort semantics: if the abort fires mid-pagination, the partial records
 * collected so far are still written before returning (best-effort
 * persistence — the records are derived from the run, not authoritative,
 * and partial writes are no worse than a re-run).
 */
async function runIntegration(
  config: RelationshipIntegrationConfig,
  esClient: ElasticsearchClient,
  logger: Logger,
  namespace: string,
  crudClient: EntityUpdateClient,
  entityMetadataClient: EntityMetadataClient,
  relationshipsClient: RelationshipsClient,
  signal: AbortSignal | undefined,
  metadataContext: { scanId: string; observedAt: string },
  requestTimeoutMs: number | undefined,
  logPrefix: string
): Promise<{
  buckets: number;
  recordsCount: number;
  write: WriteEntityIdsResult;
  metadata: WriteRelationshipMetadatasResult;
  outcome: 'index_missing' | 'empty' | 'partial' | 'producing' | 'error';
  /** Set only when `outcome` is 'error' — which step threw. */
  failedStage?: IntegrationStage;
  iterations: number;
  truncated: boolean;
}> {
  let afterKey: CompositeAfterKey | undefined;
  let iterations = 0;
  let truncated = false;
  let totalBuckets = 0;
  let totalRecordsCount = 0;
  const timeoutMs = requestTimeoutMs ?? DEFAULT_ESQL_TIMEOUT_MS;
  const transportOpts: { signal?: AbortSignal; requestTimeout?: number } = {
    requestTimeout: timeoutMs,
  };
  if (signal) transportOpts.signal = signal;
  let outcome: 'index_missing' | 'empty' | 'partial' | 'producing' | 'error' = 'producing';

  // Per-page write accumulators — initialized before the loop, accumulated inside.
  let totalWriteResult: WriteEntityIdsResult = {
    updated: 0,
    notFound: 0,
    errors: 0,
    targetIdsNotInStore: 0,
    relationshipTypeApplied: {},
    relationshipTypeLinks: {},
    relationshipTypeLinkChanges: {},
    relationshipTypesNotCompared: [],
  };
  let totalMetadataResult: WriteRelationshipMetadatasResult = {
    docsAttempted: 0,
    docsApplied: 0,
    docsFailed: 0,
  };

  const resetOutcome = await preRunReset(
    config,
    esClient,
    logger,
    namespace,
    relationshipsClient,
    signal,
    transportOpts,
    logPrefix
  );
  if (resetOutcome !== 'proceed') {
    return {
      buckets: 0,
      recordsCount: 0,
      write: totalWriteResult,
      metadata: totalMetadataResult,
      outcome: resetOutcome,
      iterations: 0,
      truncated: false,
    };
  }

  // A reset empties the stored lists, so every id written after it would look new and none
  // removed. The writes skip the comparison and the keys are reported as not compared.
  const compareWithStoredIds = !config.resetRelationshipsBeforeRun;
  if (!compareWithStoredIds) {
    totalWriteResult.relationshipTypesNotCompared = getRelationshipKeys(config);
  }

  // Labels the catch-block log so operators can tell which step failed.
  let failingStage: IntegrationStage | undefined;
  const runStage = async <T>(stage: IntegrationStage, fn: () => Promise<T>): Promise<T> => {
    try {
      return await fn();
    } catch (err) {
      failingStage = stage;
      throw err;
    }
  };

  try {
    do {
      if (signal?.aborted) {
        logger.info(`${logPrefix} Aborted during pagination`);
        outcome = totalBuckets === 0 ? 'empty' : 'partial';
        break;
      }
      iterations++;
      if (iterations > MAX_ITERATIONS) {
        logger.warn(`${logPrefix} Reached MAX_ITERATIONS (${MAX_ITERATIONS}), stopping`);
        if (config.resetRelationshipsBeforeRun) {
          // The relationship was cleared but not fully repopulated, so data is
          // incomplete until the next clean run.
          logger.warn(
            `${logPrefix} Relationship was cleared before this run but pagination was truncated — data is incomplete until the next clean run`
          );
        }
        outcome = 'partial';
        truncated = true;
        break;
      }

      const actorPage = await runStage('fetch-actors', () =>
        fetchActorPage(
          config,
          esClient,
          logger,
          namespace,
          afterKey,
          transportOpts,
          signal,
          logPrefix
        )
      );
      if (actorPage === null) {
        outcome = signal?.aborted ? (totalBuckets === 0 ? 'empty' : 'partial') : 'index_missing';
        break;
      }

      const { buckets, newAfterKey } = actorPage;
      logger.info(`${logPrefix} Found ${buckets.length} user buckets`);
      totalBuckets += buckets.length;
      if (buckets.length === 0) {
        if (iterations === 1) outcome = 'empty';
        break;
      }

      const esqlResult = await runStage('fetch-targets', () =>
        fetchTargetsForActors(
          config,
          esClient,
          logger,
          namespace,
          buckets,
          transportOpts,
          signal,
          logPrefix
        )
      );
      if (esqlResult === null) {
        outcome = 'partial';
        break;
      }

      const { columns, values } = esqlResult;
      const pageRecords = parseTargetsPerActorRows(columns, values, config, logger);
      logger.debug(`${logPrefix} Produced ${pageRecords.length} records`);
      totalRecordsCount += pageRecords.length;

      // Stream per-page: write entity IDs immediately after parsing each page.
      // Both writes are inside the loop so any transport failure sets outcome:
      // 'error' and the outer loop continues to other integrations.
      if (pageRecords.length > 0) {
        const pageWrite: WriteEntityIdsResult & WriteEntityIdsPageState = await runStage(
          'entity-write',
          () =>
            writeEntityIds(
              crudClient,
              logger,
              pageRecords,
              esClient,
              namespace,
              config.validateTargetIds,
              logPrefix,
              compareWithStoredIds
            )
        );
        // Accumulate the entity write immediately — BEFORE the metadata write,
        // which can throw. These entities are already durable in the store, so
        // the counter must reflect them even if the rest of this page fails.
        totalWriteResult = {
          updated: totalWriteResult.updated + pageWrite.updated,
          notFound: totalWriteResult.notFound + pageWrite.notFound,
          errors: totalWriteResult.errors + pageWrite.errors,
          targetIdsNotInStore: totalWriteResult.targetIdsNotInStore + pageWrite.targetIdsNotInStore,
          relationshipTypeApplied: mergeRelTypeApplied(
            totalWriteResult.relationshipTypeApplied,
            pageWrite.relationshipTypeApplied
          ),
          relationshipTypeLinks: mergeRelTypeApplied(
            totalWriteResult.relationshipTypeLinks,
            pageWrite.relationshipTypeLinks
          ),
          relationshipTypeLinkChanges: mergeLinkChanges(
            totalWriteResult.relationshipTypeLinkChanges,
            pageWrite.relationshipTypeLinkChanges
          ),
          relationshipTypesNotCompared: Array.from(
            new Set([
              ...totalWriteResult.relationshipTypesNotCompared,
              ...pageWrite.relationshipTypesNotCompared,
            ])
          ),
        };

        const { validTargetIds, succeededEntityIds } = pageWrite;
        // Only write metadata for actors that actually landed in the latest index.
        // When bulkUpdateEntity returns a 404 (actor not yet extracted), we skip
        // the metadata write for that actor so the two stores stay in sync.
        const actorFiltered = pageRecords.filter(
          (r) => r.entityId !== null && succeededEntityIds.has(r.entityId)
        );
        // When target validation also ran, further restrict to the validated target set.
        const metadataRecords = validTargetIds
          ? actorFiltered.flatMap((r) => {
              const filteredRels: Record<string, string[]> = {};
              for (const [relType, targetEuids] of Object.entries(r.relationships)) {
                const valid = targetEuids.filter((id) => validTargetIds.has(id));
                if (valid.length > 0) filteredRels[relType] = valid;
              }
              return Object.keys(filteredRels).length > 0
                ? [{ ...r, relationships: filteredRels }]
                : [];
            })
          : actorFiltered;
        const pageMetadata = await runStage('metadata-write', () =>
          writeRelationshipMetadatas(
            entityMetadataClient,
            logger,
            metadataRecords,
            {
              scanId: metadataContext.scanId,
              lookbackWindow: config.disableLookbackWindow ? '' : LOOKBACK_WINDOW,
              entitySource: config.id,
              observedAt: metadataContext.observedAt,
            },
            logPrefix
          )
        );

        totalMetadataResult = {
          docsAttempted: totalMetadataResult.docsAttempted + pageMetadata.docsAttempted,
          docsApplied: totalMetadataResult.docsApplied + pageMetadata.docsApplied,
          docsFailed: totalMetadataResult.docsFailed + pageMetadata.docsFailed,
        };
      }

      // Composite agg's documented termination contract is "stop when after_key
      // is absent." Trust newAfterKey directly rather than inferring termination
      // from a partial-page heuristic — composite aggs can return a partial last
      // page with after_key still set in some edge cases (e.g. sub-aggregation
      // filters that drop bucket candidates).
      afterKey = newAfterKey;
    } while (afterKey);

    // When truncated, the final loop pass incremented `iterations` before
    // breaking without fetching a page — clamp to actual pages completed.
    const completedIterations = truncated ? MAX_ITERATIONS : iterations;
    return {
      buckets: totalBuckets,
      recordsCount: totalRecordsCount,
      write: totalWriteResult,
      metadata: totalMetadataResult,
      outcome,
      iterations: completedIterations,
      truncated,
    };
  } catch (err) {
    logger.error(
      `${logPrefix} Integration failed at stage=${failingStage ?? 'unknown'}: ${errMsg(err)}`
    );
    // Return the counters accumulated so far, NOT zeros. Writes stream per page,
    // so pages 1..N-1 are already durable in the entity store when a later page
    // throws (e.g. requestTimeoutMs firing during esql.query or writeEntityIds).
    // Reporting zeros here would tell operators `written=0 records=<big>` during
    // exactly the timeout scenario the configurable timeout exists to surface.
    return {
      buckets: totalBuckets,
      recordsCount: totalRecordsCount,
      write: totalWriteResult,
      metadata: totalMetadataResult,
      outcome: 'error',
      failedStage: failingStage,
      iterations,
      truncated,
    };
  }
}

/**
 * Run loop for relationship maintainers.
 * Iterates over the provided integration configs and runs the composite agg +
 * ES|QL pipeline for each, writing optimistic EUIDs directly to
 * `entity.relationships[relType].ids` after each integration completes.
 *
 * Memory: bounded by one integration's record count
 * (≤ COMPOSITE_PAGE_SIZE × MAX_ITERATIONS) — see `runIntegration` for the
 * streaming write rationale.
 *
 * Abort: an abort fired between integrations skips the remaining
 * integrations entirely. An abort fired *during* an integration still
 * persists that integration's partial records (best-effort), then exits
 * the outer loop on the next iteration.
 */
export const runRelationshipMaintainer = async ({
  esClient,
  cpsEsClient,
  logger,
  namespace,
  crudClient,
  entityMetadataClient,
  relationshipsClient,
  integrations,
  maintainerName,
  signal,
  requestTimeoutMs,
  telemetryCollector,
}: {
  esClient: ElasticsearchClient;
  cpsEsClient?: ElasticsearchClient;
  logger: Logger;
  namespace: string;
  crudClient: EntityUpdateClient;
  entityMetadataClient: EntityMetadataClient;
  /** Used only by integrations that set `resetRelationshipsBeforeRun`. */
  relationshipsClient: RelationshipsClient;
  integrations: RelationshipIntegrationConfig[];
  /** Identifies which maintainer is running — embedded in per-integration completion logs for unambiguous attribution. */
  maintainerName: RelationshipMaintainerName;
  signal?: AbortSignal;
  /** Per-request timeout in milliseconds for ES client calls (search + esql.query). Defaults to DEFAULT_ESQL_TIMEOUT_MS (60s). */
  requestTimeoutMs?: number;
  /**
   * Optional. Engine populates one entry per integration into `sources` and
   * accumulates per-rel-type applied counts in `relationshipTypeApplied`, ids written
   * in `relationshipTypeLinks` and ids added and removed in `relationshipTypeLinkChanges`
   * for callers that want full-fidelity run telemetry.
   */
  telemetryCollector?: RelationshipMaintainerTelemetryCollector;
}): Promise<{
  totalBuckets: number;
  totalRecords: number;
  totalWritten: number;
  /**
   * Count of actor EUIDs the engine produced records for, but whose entity
   * store record returned a 404 from `bulkUpdateEntity`. A 404 means the
   * actor isn't in the store yet — extraction lag, namespace mismatch, or
   * suppression. Surfaced here (rather than silently logged) so the caller
   * (task scheduler / alerting) can react when the count is sustained.
   */
  totalNotFound: number;
  /** Count of non-404 errors returned by `bulkUpdateEntity` (5xx, etc.). */
  totalWriteErrors: number;
  /** Count of relationship metadata docs successfully appended to the metadata datastream. */
  totalMetadataDocsApplied: number;
  /**
   * Count of relationship metadata docs that failed to append. A non-zero value means writes
   * are failing silently — the entity relationships are in the store but their history is
   * incomplete. Surfaced here (rather than only logged) so the caller can react when the
   * count is sustained.
   */
  totalMetadataDocsFailed: number;
  /** Count of target EUIDs pruned because they don't exist in the entity store. */
  totalTargetIdsNotInStore: number;
  /** Total composite-agg pagination passes across all integrations. */
  totalIterations: number;
  /** True if any integration hit MAX_ITERATIONS and stopped early. */
  truncated: boolean;
  lastRunTimestamp: string;
}> => {
  // Defense-in-depth: namespace flows raw into eight `indexPattern(namespace)`
  // callbacks plus the Azure override fn. One guard at the engine boundary
  // is cheaper and stronger than trusting all callers.
  assertValidNamespace(namespace);

  // Capture run-start time as the watermark. Using end-of-run would exclude any
  // entity whose last_seen advanced between query execution and run completion —
  // a silent permanent gap on busy stores with long paginated runs.
  const runStartTimestamp = new Date().toISOString();

  const readClient = cpsEsClient ?? esClient;

  // One scan_id + observedAt for the whole maintainer pass. Every metadata doc
  // doc emitted across all integrations in this run carries the same values
  // so a reader can group records by maintainer-run.
  const metadataContext = {
    scanId: randomUUID(),
    observedAt: new Date().toISOString(),
  };

  let totalBuckets = 0;
  let totalRecords = 0;
  let totalWritten = 0;
  let totalNotFound = 0;
  let totalWriteErrors = 0;
  let totalMetadataDocsApplied = 0;
  let totalMetadataDocsFailed = 0;
  let totalTargetIdsNotInStore = 0;
  let totalIterations = 0;
  let truncated = false;
  const relationshipTypesNotCompared = new Set<string>();

  for (const config of integrations) {
    if (signal?.aborted) {
      logger.info('Relationship maintainer aborted, skipping remaining integrations');
      break;
    }
    const logPrefix = `[${maintainerName}][${config.id}]`;
    logger.info(`${logPrefix} Processing integration: ${config.name}`);
    const integrationStartMs = Date.now();
    const {
      buckets,
      recordsCount,
      write,
      metadata,
      outcome,
      failedStage,
      iterations,
      truncated: integrationTruncated,
    } = await runIntegration(
      config,
      readClient,
      logger,
      namespace,
      crudClient,
      entityMetadataClient,
      relationshipsClient,
      signal,
      metadataContext,
      requestTimeoutMs,
      logPrefix
    );

    const durationMs = Date.now() - integrationStartMs;
    logger.info(
      `${logPrefix} Integration complete: ` +
        `outcome=${outcome} slices=${iterations} records=${recordsCount} ` +
        `written=${write.updated} notFound=${write.notFound} errors=${write.errors} ` +
        `targetIdsNotInStore=${write.targetIdsNotInStore} ` +
        `truncated=${integrationTruncated} durationMs=${durationMs}`
    );

    totalIterations += iterations;
    if (integrationTruncated) truncated = true;

    // Accumulate unconditionally, including `outcome: 'error'`. Because writes
    // stream per page, a failed integration has still durably persisted every
    // page that completed before the throw — those entities are in the store
    // whether or not the integration finished. Excluding them would make the
    // run-level totals under-report real work and contradict the per-integration
    // completion log. `outcome` is reported separately (log + telemetry
    // `sources[].outcome`), so callers can still distinguish a clean run from a
    // partial one without the counters lying about what was written.
    if (outcome === 'error') {
      logger.warn(
        `${logPrefix} Integration failed after persisting ${write.updated} entities across ` +
          `${iterations} page(s); counting them toward run totals`
      );
    }
    totalBuckets += buckets;
    totalRecords += recordsCount;
    totalWritten += write.updated;
    totalNotFound += write.notFound;
    totalWriteErrors += write.errors;
    totalMetadataDocsApplied += metadata.docsApplied;
    totalMetadataDocsFailed += metadata.docsFailed;
    totalTargetIdsNotInStore += write.targetIdsNotInStore;

    if (telemetryCollector) {
      telemetryCollector.sources.push({
        id: config.id,
        scanned: buckets,
        qualified: recordsCount,
        outcome,
        applied: write.updated,
        ...(failedStage ? { failedStage } : {}),
      });
      for (const [relType, count] of Object.entries(write.relationshipTypeApplied)) {
        telemetryCollector.relationshipTypeApplied[relType] =
          (telemetryCollector.relationshipTypeApplied[relType] ?? 0) + count;
      }
      for (const [relType, links] of Object.entries(write.relationshipTypeLinks)) {
        telemetryCollector.relationshipTypeLinks[relType] =
          (telemetryCollector.relationshipTypeLinks[relType] ?? 0) + links;
      }
      telemetryCollector.relationshipTypeLinkChanges = mergeLinkChanges(
        telemetryCollector.relationshipTypeLinkChanges,
        write.relationshipTypeLinkChanges
      );
      for (const relType of write.relationshipTypesNotCompared) {
        relationshipTypesNotCompared.add(relType);
      }
    }
  }

  // Changes are reported for a type only when every write of it in this run was compared;
  // a partial count would read as a complete one.
  if (telemetryCollector) {
    telemetryCollector.relationshipTypeLinkChanges = Object.fromEntries(
      Object.entries(telemetryCollector.relationshipTypeLinkChanges).filter(
        ([relType]) => !relationshipTypesNotCompared.has(relType)
      )
    );
  }

  return {
    totalBuckets,
    totalRecords,
    totalWritten,
    totalNotFound,
    totalWriteErrors,
    totalMetadataDocsApplied,
    totalMetadataDocsFailed,
    totalTargetIdsNotInStore,
    totalIterations,
    truncated,
    lastRunTimestamp: runStartTimestamp,
  };
};
