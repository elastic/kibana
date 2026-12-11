/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient } from '@kbn/core/server';
import type { QueryDslQueryContainer } from '@elastic/elasticsearch/lib/api/types';
import type { EntityUpdateClient } from '@kbn/entity-store/server';
import type { EntityType } from '../../../../../../common/entity_analytics/types';
import type { WatchlistObject } from '../../../../../../common/api/entity_analytics/watchlists/management/common.gen';
import type { EntityRiskScoreRecord } from '../../../../../../common/api/entity_analytics/common';
import type { RiskScoreDataClient } from '../../risk_score_data_client';
import { ALL_ALIASES, aliasesOf, calculateResolutionGroupScores } from './resolution_scores';
import type { ResolutionScoring } from './resolution_scores';
import { zeroResolutionScores } from './zero_resolution_scores';
import { persistScoresToEntityStore, persistScoresToRiskIndex } from './persist_scores';
import { scoreChanged } from './store_join';
import type { EntityStoreRefresh } from '../../persist_risk_scores_to_entity_store';
import type { ResolutionStepResult } from './pipeline_types';
import type { PageStepTimings } from '../instrumentation/page_timing_types';
import type { ScopedLogger } from '../utils/with_log_context';

interface RunResolutionScoringParams {
  esClient: ElasticsearchClient;
  crudClient: EntityUpdateClient;
  logger: ScopedLogger;
  entityType: EntityType;
  alertsIndex: string;
  pageSize: number;
  sampleSize: number;
  now: string;
  calculationRunId: string;
  abortSignal?: AbortSignal;
  watchlistConfigs: Map<string, WatchlistObject>;
  writer: Awaited<ReturnType<RiskScoreDataClient['getWriter']>>;
  targetEntityIds?: string[];
  alertFilters: QueryDslQueryContainer[];
  refresh?: Parameters<typeof persistScoresToRiskIndex>[0]['refresh'];
  /** Entity store `refresh` for the per-page writes. Omit to wait, as single-entity runs do. */
  entityStoreRefresh?: EntityStoreRefresh;
  /** When true, populate `scores` in the result. Omit for full-population runs. */
  collectScores?: boolean;
  /** Stage-owned collector shared across scoring and persistence, including failed pages. */
  pageTimings: PageStepTimings;
}

export const runResolutionScoringStep = async ({
  esClient,
  crudClient,
  logger: runLogger,
  entityType,
  alertsIndex,
  pageSize,
  sampleSize,
  now,
  calculationRunId,
  abortSignal,
  watchlistConfigs,
  writer,
  targetEntityIds,
  alertFilters,
  refresh,
  entityStoreRefresh,
  collectScores,
  pageTimings,
}: RunResolutionScoringParams): Promise<ResolutionStepResult> => {
  runLogger.debug(
    `starting phase 2 resolution scoring: page_size=${pageSize}, sample_size=${sampleSize}`
  );
  let pagesProcessed = 0;
  let scoresWrittenRiskIndex = 0;
  let scoresWrittenEntityStore = 0;
  let scoresFailed = 0;
  let scoresUnchangedInStore = 0;
  const newScores: Record<string, number> = {};
  const scoredTargetIds = new Set<string>();

  const writeScores = async (
    scores: EntityRiskScoreRecord[],
    storeScores: EntityRiskScoreRecord[]
  ) => {
    const docsWrittenRiskIndex = await persistScoresToRiskIndex({
      writer,
      entityType,
      scores,
      logger: runLogger,
      refresh,
      pageTimings,
    });
    const { docsWritten, errorsCount } = await pageTimings.time(['store', 'write'], () =>
      persistScoresToEntityStore({
        crudClient,
        logger: runLogger,
        entityType,
        scores: storeScores,
        refresh: entityStoreRefresh,
      })
    );
    const unchangedCount = scores.length - storeScores.length;
    scoresWrittenRiskIndex += docsWrittenRiskIndex;
    scoresUnchangedInStore += unchangedCount;
    pageTimings.count('scoresUnchangedInStore', unchangedCount);
    pageTimings.count('storeDocumentsWritten', docsWritten);
    pageTimings.count('storeWriteFailures', errorsCount);
    scoresWrittenEntityStore += docsWritten;
    scoresFailed += errorsCount;

    if (collectScores) {
      for (const score of scores) {
        if ((score.related_entities?.length ?? 0) > 0) {
          newScores[score.id_value] = score.calculated_score_norm;
        }
      }
    }
  };

  const scoring: ResolutionScoring = {
    esClient,
    crudClient,
    pageTimings,
    logger: runLogger,
    abortSignal,
    entityType,
    alertsIndex,
    alertFilters,
    pageSize,
    sampleSize,
    now,
    calculationRunId,
    watchlistConfigs,
  };
  const aliasFilter = targetEntityIds ? aliasesOf(targetEntityIds) : ALL_ALIASES;

  for await (const { scores: pageScores, entities } of calculateResolutionGroupScores(
    scoring,
    aliasFilter
  )) {
    if (abortSignal?.aborted) {
      runLogger.info('Resolution scoring aborted between pages');
      break;
    }
    pagesProcessed += 1;
    if (pageScores.length > 0) {
      // Tracked before the write, so a failed write doesn't look like a group with nothing to score
      // and get its score zeroed below.
      for (const score of pageScores) {
        scoredTargetIds.add(score.id_value);
      }
      const changedScores = pageScores.filter((score) =>
        scoreChanged(score, entities.get(score.id_value)?.entity?.relationships?.resolution?.risk)
      );
      await writeScores(pageScores, changedScores);
    }
  }
  const aborted = abortSignal?.aborted === true;

  // A targeted run clears the stale score of a target whose group has no alert left, instead of
  // leaving it on screen until the next full run's `resetToZero`. A processed page means the store
  // holds the targets' groups, which is exact for the single target recalculation passes.
  if (targetEntityIds && pagesProcessed > 0 && !aborted) {
    const unscoredTargetIds = targetEntityIds.filter((id) => !scoredTargetIds.has(id));
    if (unscoredTargetIds.length > 0) {
      let zeroScores: EntityRiskScoreRecord[] = [];
      try {
        zeroScores = await zeroResolutionScores(scoring, unscoredTargetIds);
      } catch (error) {
        runLogger.warn(
          `Error building zero resolution scores, keeping the previous scores in place: ${error}`
        );
      }
      if (zeroScores.length > 0) {
        await writeScores(zeroScores, zeroScores);
      }
    }
  }

  if (scoresWrittenRiskIndex === 0) {
    const skipReason = aborted
      ? 'aborted'
      : pagesProcessed === 0
        ? 'no_alias_groups'
        : 'no_matching_alerts';
    runLogger.debug(
      `phase 2 resolution scoring produced no writes: reason=${skipReason}, pages=${pagesProcessed}`
    );
    return {
      scoresWrittenRiskIndex: 0,
      scoresWrittenEntityStore,
      scoresFailed,
      pagesProcessed,
      skippedReason: !aborted && pagesProcessed === 0 ? 'no_alias_groups' : undefined,
      scores: newScores,
      scoresUnchangedInStore,
    };
  }

  runLogger.debug(
    `phase 2 resolution scoring wrote ${scoresWrittenRiskIndex} docs across ${pagesProcessed} page(s)`
  );

  return {
    scoresWrittenRiskIndex,
    scoresWrittenEntityStore,
    scoresFailed,
    pagesProcessed,
    scores: newScores,
    scoresUnchangedInStore,
  };
};
