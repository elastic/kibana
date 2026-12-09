/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AnalyticsServiceSetup } from '@kbn/core/server';
import {
  RISK_SCORE_MAINTAINER_RUN_SUMMARY_EVENT,
  RISK_SCORE_MAINTAINER_STAGE_SUMMARY_EVENT,
} from '../../../telemetry/event_based/events';
import { createRiskScoreMaintainerTelemetryReporter } from './telemetry_reporter';

describe('createRiskScoreMaintainerTelemetryReporter', () => {
  const reportEvent = jest.fn();
  const runContext = {
    namespace: 'default',
    entityType: 'host',
    idBasedRiskScoringEnabled: true,
    calculationRunId: 'run-1',
    maintainerRunStartedAtMs: 100,
  };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('sums base, resolution, and reset-to-zero counters into scoresWrittenTotal', () => {
    const reporter = createRiskScoreMaintainerTelemetryReporter({
      telemetry: { reportEvent } as unknown as AnalyticsServiceSetup,
    });

    reporter.forRun(runContext).completionSummary({
      runStatus: 'success',
      scoresWrittenBase: 3,
      scoresWrittenResolution: 2,
      scoresWrittenResetToZero: 1,
      pagesProcessed: 4,
      lookupPrunedDocs: 9,
    });

    expect(reportEvent).toHaveBeenCalledWith(
      RISK_SCORE_MAINTAINER_RUN_SUMMARY_EVENT.eventType,
      expect.objectContaining({ scoresWrittenTotal: 6 })
    );
    expect(reportEvent.mock.calls[0][1]).not.toHaveProperty('baseScoreDistribution');
    expect(reportEvent.mock.calls[0][1]).not.toHaveProperty('resolutionScoreDistribution');
  });

  it('correlates completion and stage summaries and keeps the two durations separate', () => {
    const now = jest.spyOn(Date, 'now').mockReturnValue(150);
    const reporter = createRiskScoreMaintainerTelemetryReporter({
      telemetry: { reportEvent } as unknown as AnalyticsServiceSetup,
    });
    const run = reporter.forRun({ ...runContext, phase0DurationMs: 40 });
    const resolution = run.startResolutionStage();

    now.mockReturnValue(200);
    resolution.success({ pagesProcessed: 1, scoresWritten: 0 });
    run.completionSummary({
      runStatus: 'success',
      scoresWrittenBase: 0,
      scoresWrittenResolution: 0,
      scoresWrittenResetToZero: 0,
      pagesProcessed: 1,
      lookupPrunedDocs: 0,
      resolutionCounts: { resolutionTargetsCount: 2, resolutionAliasesCount: 3 },
    });

    expect(reportEvent).toHaveBeenCalledWith(
      RISK_SCORE_MAINTAINER_STAGE_SUMMARY_EVENT.eventType,
      expect.objectContaining({
        calculationRunId: 'run-1',
        stage: 'phase2_resolution_scoring',
        durationMs: 50,
      })
    );
    expect(reportEvent).toHaveBeenCalledWith(
      RISK_SCORE_MAINTAINER_RUN_SUMMARY_EVENT.eventType,
      expect.objectContaining({
        calculationRunId: 'run-1',
        durationMs: 50,
        phase0DurationMs: 40,
        totalWallTimeMs: 100,
        resolutionTargetsCount: 2,
        resolutionAliasesCount: 3,
      })
    );
  });

  it('correlates error summaries and allows a run without Phase 0', () => {
    const now = jest.spyOn(Date, 'now').mockReturnValue(150);
    const reporter = createRiskScoreMaintainerTelemetryReporter({
      telemetry: { reportEvent } as unknown as AnalyticsServiceSetup,
    });
    const run = reporter.forRun(runContext);

    now.mockReturnValue(160);
    run.errorSummary({ errorKind: 'unexpected' });

    expect(reportEvent).toHaveBeenCalledWith(
      RISK_SCORE_MAINTAINER_RUN_SUMMARY_EVENT.eventType,
      expect.objectContaining({
        calculationRunId: 'run-1',
        status: 'error',
        durationMs: 10,
        totalWallTimeMs: 60,
      })
    );
    expect(reportEvent.mock.calls[0][1]).not.toHaveProperty('phase0DurationMs');
    expect(reportEvent.mock.calls[0][1]).not.toHaveProperty('resolutionTargetsCount');
  });

  it('adds base and resolution risk score distributions to the completion summary', () => {
    const reporter = createRiskScoreMaintainerTelemetryReporter({
      telemetry: { reportEvent } as unknown as AnalyticsServiceSetup,
    });

    reporter.forRun(runContext).completionSummary({
      runStatus: 'success',
      scoresWrittenBase: 1,
      scoresWrittenResolution: 0,
      scoresWrittenResetToZero: 0,
      pagesProcessed: 1,
      lookupPrunedDocs: 0,
      baseScoreDistribution: {
        Critical: 1,
        High: 2,
        Moderate: 3,
        Low: 4,
        Unknown: 5,
        normP50: 40,
        normP90: 90,
      },
      resolutionScoreDistribution: {
        Critical: 6,
        High: 0,
        Moderate: 1,
        Low: 0,
        Unknown: 0,
        normP50: 12,
        normP90: 70,
      },
    });

    expect(reportEvent).toHaveBeenCalledWith(
      RISK_SCORE_MAINTAINER_RUN_SUMMARY_EVENT.eventType,
      expect.objectContaining({
        baseScoreDistribution: {
          critical: 1,
          high: 2,
          moderate: 3,
          low: 4,
          unknown: 5,
          normP50: 40,
          normP90: 90,
        },
        resolutionScoreDistribution: {
          critical: 6,
          high: 0,
          moderate: 1,
          low: 0,
          unknown: 0,
          normP50: 12,
          normP90: 70,
        },
      })
    );
  });

  it('deduplicates repeated global skip reports for the same reason', () => {
    const reporter = createRiskScoreMaintainerTelemetryReporter({
      telemetry: { reportEvent } as unknown as AnalyticsServiceSetup,
    });

    reporter.reportGlobalSkipIfChanged({
      namespace: 'default',
      skipReason: 'feature_disabled',
      idBasedRiskScoringEnabled: false,
    });
    reporter.reportGlobalSkipIfChanged({
      namespace: 'default',
      skipReason: 'feature_disabled',
      idBasedRiskScoringEnabled: false,
    });

    expect(reportEvent).toHaveBeenCalledTimes(1);
    expect(reportEvent).toHaveBeenCalledWith(
      RISK_SCORE_MAINTAINER_RUN_SUMMARY_EVENT.eventType,
      expect.objectContaining({
        status: 'skipped',
        skipReason: 'feature_disabled',
        scoresWrittenResolution: 0,
        lookupPrunedDocs: 0,
      })
    );
    expect(reportEvent.mock.calls[0][1]).not.toHaveProperty('baseScoreDistribution');
    expect(reportEvent.mock.calls[0][1]).not.toHaveProperty('resolutionScoreDistribution');
  });
});
