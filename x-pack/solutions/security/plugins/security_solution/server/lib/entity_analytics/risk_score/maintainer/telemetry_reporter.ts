/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AnalyticsServiceSetup } from '@kbn/core/server';
import type { RiskScoreDistribution } from '@kbn/entity-store/common';
import {
  RISK_SCORE_MAINTAINER_RUN_SUMMARY_EVENT,
  RISK_SCORE_MAINTAINER_STAGE_SUMMARY_EVENT,
  type RiskScoreRunSummaryEvent,
  type RiskScoreMaintainerStageSummaryEvent,
} from '../../../telemetry/event_based/events';
import type { RiskScoreBandDistribution } from './risk_score_distribution';
import type { ResolutionCounts } from './steps/pipeline_types';

const toLowercaseDistribution = ({
  Critical,
  High,
  Moderate,
  Low,
  Unknown,
  normP50,
  normP90,
}: RiskScoreBandDistribution): RiskScoreDistribution => ({
  critical: Critical,
  high: High,
  moderate: Moderate,
  low: Low,
  unknown: Unknown,
  normP50,
  normP90,
});

const toTelemetryDistributionField = (
  key: 'baseScoreDistribution' | 'resolutionScoreDistribution',
  distribution: RiskScoreBandDistribution | undefined
) => (distribution === undefined ? {} : { [key]: toLowercaseDistribution(distribution) });

const ERROR_MESSAGE_MAX_LENGTH = 500;
const EMPTY_RUN_COUNTERS = {
  scoresWrittenTotal: 0,
  scoresWrittenBase: 0,
  scoresWrittenResolution: 0,
  scoresWrittenResetToZero: 0,
  pagesProcessed: 0,
  lookupPrunedDocs: 0,
};

type GlobalSkipReason = 'feature_disabled' | 'license_insufficient';
type StageSkipReason = 'reset_to_zero_disabled' | 'lookup_empty' | 'resolution_disabled';
export type MaintainerErrorKind =
  | 'esql_query_failed'
  | 'bulk_write_failed'
  | 'entity_store_write_failed'
  | 'entity_fetch_failed'
  | 'unexpected';

interface MaintainerRunContext {
  calculationRunId: string;
  namespace: string;
  entityType: string;
  idBasedRiskScoringEnabled: boolean;
}

interface GlobalSkipInput {
  namespace: string;
  skipReason: GlobalSkipReason;
  idBasedRiskScoringEnabled: boolean;
}

type StageContextFields = keyof MaintainerRunContext;

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

type LocalStageSummaryEvent<TStage extends RiskScoreMaintainerStageSummaryEvent['stage']> =
  DistributiveOmit<
    Extract<RiskScoreMaintainerStageSummaryEvent, { stage: TStage }>,
    StageContextFields
  >;

type RunStageSummaryEvent = LocalStageSummaryEvent<
  'phase1_base_scoring' | 'phase2_resolution_scoring' | 'reset_to_zero'
>;

type Phase0StageSummaryEvent = LocalStageSummaryEvent<'phase0_lookup_build'>;
type Phase0Failure = { status: 'aborted' } | { status: 'error'; errorKind: MaintainerErrorKind };
type RunSummaryFields = Omit<
  RiskScoreRunSummaryEvent,
  keyof MaintainerRunContext | 'durationMs' | 'phase0DurationMs' | 'totalWallTimeMs'
>;

export const createRiskScoreMaintainerTelemetryReporter = ({
  telemetry,
}: {
  telemetry: AnalyticsServiceSetup;
}) => {
  const reportEvent = (eventType: string, properties: Record<string, unknown>) => {
    telemetry?.reportEvent?.(eventType, properties);
  };

  const reportRunSummary = (properties: RiskScoreRunSummaryEvent) => {
    reportEvent(RISK_SCORE_MAINTAINER_RUN_SUMMARY_EVENT.eventType, { ...properties });
  };

  let lastGlobalSkipReason: GlobalSkipReason | undefined;

  const forRun = ({
    maintainerRunStartedAtMs,
    phase0DurationMs,
    ...runContext
  }: MaintainerRunContext & { maintainerRunStartedAtMs: number; phase0DurationMs?: number }) => {
    const runStartedAtMs = Date.now();
    const reportSummary = (input: RunSummaryFields) => {
      const now = Date.now();
      reportRunSummary({
        ...runContext,
        durationMs: now - runStartedAtMs,
        ...(phase0DurationMs !== undefined ? { phase0DurationMs } : {}),
        totalWallTimeMs: now - maintainerRunStartedAtMs,
        ...input,
      });
    };

    const reportRunStageSummary = (input: RunStageSummaryEvent) => {
      reportEvent(RISK_SCORE_MAINTAINER_STAGE_SUMMARY_EVENT.eventType, {
        ...runContext,
        ...input,
      });
    };

    const startBaseStage = () => {
      const stageStartedAtMs = Date.now();
      return {
        success: (input: {
          pagesProcessed: number;
          scoresWritten: number;
          scoresMissingFromStore: number;
          entitiesCreated: number;
          entityCreationsSkipped: number;
          entityCreationsFailed: number;
        }) =>
          reportRunStageSummary({
            stage: 'phase1_base_scoring',
            status: 'success',
            durationMs: Date.now() - stageStartedAtMs,
            pagesProcessed: input.pagesProcessed,
            scoresWritten: input.scoresWritten,
            scoresMissingFromStore: input.scoresMissingFromStore,
            entitiesCreated: input.entitiesCreated,
            entityCreationsSkipped: input.entityCreationsSkipped,
            entityCreationsFailed: input.entityCreationsFailed,
          }),
        error: (input: { errorKind: MaintainerErrorKind }) =>
          reportRunStageSummary({
            stage: 'phase1_base_scoring',
            status: 'error',
            durationMs: Date.now() - stageStartedAtMs,
            errorKind: input.errorKind,
          }),
      };
    };

    const startResolutionStage = () => {
      const stageStartedAtMs = Date.now();
      return {
        success: (input: { pagesProcessed: number; scoresWritten: number }) =>
          reportRunStageSummary({
            stage: 'phase2_resolution_scoring',
            status: 'success',
            durationMs: Date.now() - stageStartedAtMs,
            pagesProcessed: input.pagesProcessed,
            scoresWritten: input.scoresWritten,
          }),
        error: (input: { errorKind: MaintainerErrorKind }) =>
          reportRunStageSummary({
            stage: 'phase2_resolution_scoring',
            status: 'error',
            durationMs: Date.now() - stageStartedAtMs,
            errorKind: input.errorKind,
          }),
        skipped: (skipReason: Exclude<StageSkipReason, 'reset_to_zero_disabled'>) =>
          reportRunStageSummary({
            stage: 'phase2_resolution_scoring',
            status: 'skipped',
            durationMs: Date.now() - stageStartedAtMs,
            skipReason,
          }),
      };
    };

    const startResetStage = () => {
      const stageStartedAtMs = Date.now();
      return {
        success: (input: { scoresWritten: number; resetBatchLimitHit: boolean }) =>
          reportRunStageSummary({
            stage: 'reset_to_zero',
            status: 'success',
            durationMs: Date.now() - stageStartedAtMs,
            scoresWritten: input.scoresWritten,
            resetBatchLimitHit: input.resetBatchLimitHit,
          }),
        error: (input: { errorKind: MaintainerErrorKind }) =>
          reportRunStageSummary({
            stage: 'reset_to_zero',
            status: 'error',
            durationMs: Date.now() - stageStartedAtMs,
            errorKind: input.errorKind,
          }),
        skipped: () =>
          reportRunStageSummary({
            stage: 'reset_to_zero',
            status: 'skipped',
            durationMs: 0,
            skipReason: 'reset_to_zero_disabled',
          }),
      };
    };

    return {
      startBaseStage,
      startResolutionStage,
      startResetStage,
      errorSummary: (input: { errorKind: MaintainerErrorKind }) => {
        reportSummary({
          status: 'error',
          errorKind: input.errorKind,
          ...EMPTY_RUN_COUNTERS,
        });
      },
      completionSummary: (input: {
        runStatus: 'success' | 'error' | 'aborted';
        runErrorKind?: MaintainerErrorKind;
        scoresWrittenBase: number;
        scoresWrittenResolution: number;
        scoresWrittenResetToZero: number;
        pagesProcessed: number;
        lookupPrunedDocs: number;
        baseScoreDistribution?: RiskScoreBandDistribution;
        resolutionScoreDistribution?: RiskScoreBandDistribution;
        resolutionCounts?: ResolutionCounts;
      }) => {
        reportSummary({
          status: input.runStatus,
          errorKind: input.runErrorKind,
          scoresWrittenTotal:
            input.scoresWrittenBase +
            input.scoresWrittenResolution +
            input.scoresWrittenResetToZero,
          scoresWrittenBase: input.scoresWrittenBase,
          scoresWrittenResolution: input.scoresWrittenResolution,
          scoresWrittenResetToZero: input.scoresWrittenResetToZero,
          pagesProcessed: input.pagesProcessed,
          lookupPrunedDocs: input.lookupPrunedDocs,
          ...input.resolutionCounts,
          ...toTelemetryDistributionField('baseScoreDistribution', input.baseScoreDistribution),
          ...toTelemetryDistributionField(
            'resolutionScoreDistribution',
            input.resolutionScoreDistribution
          ),
        });
      },
    };
  };

  return {
    startPhase0LookupBuildStage: ({
      maintainerRunStartedAtMs,
      ...runContext
    }: Omit<MaintainerRunContext, 'entityType'> & {
      maintainerRunStartedAtMs: number;
    }) => {
      const phase0Context = { ...runContext, entityType: 'all' };
      const reportPhase0 = (input: Phase0StageSummaryEvent) => {
        reportEvent(RISK_SCORE_MAINTAINER_STAGE_SUMMARY_EVENT.eventType, {
          ...phase0Context,
          ...input,
        });
      };

      return {
        success: (input: {
          entitiesIterated: number;
          lookupRowsWritten: number;
          pagesProcessed?: number;
          bulkBatches?: number;
          lookupRowsFailed?: number;
          durationMs: number;
        }) =>
          reportPhase0({
            stage: 'phase0_lookup_build',
            status: 'success',
            durationMs: input.durationMs,
            entitiesIterated: input.entitiesIterated,
            lookupRowsWritten: input.lookupRowsWritten,
            pagesProcessed: input.pagesProcessed,
            bulkBatches: input.bulkBatches,
            lookupRowsFailed: input.lookupRowsFailed,
          }),
        error: ({ durationMs, ...outcome }: Phase0Failure & { durationMs: number }) => {
          reportPhase0({ stage: 'phase0_lookup_build', durationMs, ...outcome });
          reportRunSummary({
            ...phase0Context,
            ...EMPTY_RUN_COUNTERS,
            ...outcome,
            durationMs,
            phase0DurationMs: durationMs,
            totalWallTimeMs: Date.now() - maintainerRunStartedAtMs,
          });
        },
      };
    },
    reportGlobalSkipIfChanged: ({
      namespace,
      skipReason,
      idBasedRiskScoringEnabled,
    }: GlobalSkipInput) => {
      if (lastGlobalSkipReason === skipReason) {
        return;
      }

      reportRunSummary({
        namespace,
        entityType: 'all',
        status: 'skipped',
        skipReason,
        durationMs: 0,
        ...EMPTY_RUN_COUNTERS,
        idBasedRiskScoringEnabled,
      });
      lastGlobalSkipReason = skipReason;
    },
    clearGlobalSkipReason: () => {
      lastGlobalSkipReason = undefined;
    },
    getErrorMessage: (error: unknown): string => {
      return getErrorMessage(error);
    },
    forRun,
  };
};

const getErrorMessage = (error: unknown): string => {
  const fallback = 'unknown_error';
  if (!error || typeof error !== 'object') {
    return fallback;
  }

  const message = 'message' in error ? String(error.message) : fallback;
  return message.substring(0, ERROR_MESSAGE_MAX_LENGTH);
};
