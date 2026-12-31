/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { elasticsearchServiceMock, loggingSystemMock } from '@kbn/core/server/mocks';
import type { AnalyticsServiceSetup } from '@kbn/core/server';
import { createRiskScoreMaintainer, type RiskScoreMaintainerDeps } from './risk_score_maintainer';
import { RiskScoreDataClient } from '../risk_score_data_client';
import { getConfiguration } from '../configuration/saved_object_configuration';
import { scoreBaseEntities } from './steps/score_base_entities';
import { runResolutionScoringStep } from './steps/run_resolution_scoring_step';
import { resetToZero } from './steps/reset_to_zero';
import { fetchWatchlistConfigs } from './utils/fetch_watchlist_configs';
import {
  RISK_SCORE_MAINTAINER_RUN_SUMMARY_EVENT,
  RISK_SCORE_MAINTAINER_STAGE_SUMMARY_EVENT,
} from '../../../telemetry/event_based/events';

jest.mock('../risk_score_data_client');
jest.mock('../configuration/saved_object_configuration');
jest.mock('../../utils/internal_saved_objects_client');
jest.mock('./steps/score_base_entities');
jest.mock('./steps/run_resolution_scoring_step');
jest.mock('./steps/reset_to_zero');
jest.mock('./steps/build_alert_filters', () => ({ buildAlertFilters: jest.fn(() => []) }));
jest.mock('./utils/fetch_watchlist_configs');
jest.mock('./risk_score_distribution', () => ({
  getRiskScoreBaseDistribution: jest.fn().mockResolvedValue(undefined),
  getRiskScoreResolutionDistribution: jest.fn().mockResolvedValue(undefined),
}));

const entityStoreIndex = '.entities.v2.latest.security_default';

describe('createRiskScoreMaintainer run', () => {
  const esClient = elasticsearchServiceMock.createElasticsearchClient();
  const logger = loggingSystemMock.createLogger();
  const callOrder: string[] = [];
  const reportEvent = jest.fn();
  const reportRunFailure = jest.fn();
  let crudClient: { latestIndexName: jest.Mock };
  let abortController: AbortController;

  const summary = {
    pagesProcessed: 2,
    scoresWrittenRiskIndex: 2,
    scoresWrittenEntityStore: 2,
    scoresCalculated: 2,
    scoresDroppedNotInStore: 0,
    scoresMissingFromStore: 0,
    scoresFailed: 0,
    scores: {},
    entitiesCreated: 0,
    entityCreationsSkipped: 0,
    entityCreationsFailed: 0,
    alertSources: {},
  };

  const runMaintainer = async () => {
    const getStartServices = jest.fn().mockResolvedValue([
      {
        elasticsearch: { client: { asInternalUser: esClient } },
        uiSettings: { asScopedToClient: jest.fn() },
      },
      {
        licensing: { getLicense: jest.fn().mockResolvedValue({ hasAtLeast: () => true }) },
      },
    ]);
    const deps = {
      getStartServices,
      entityAnalyticsConfig: {},
      experimentalFeatures: {},
      kibanaVersion: '9.6.0',
      logger,
      auditLogger: undefined,
      productFeaturesService: { isEnabled: jest.fn().mockReturnValue(true) },
      telemetry: { reportEvent } as unknown as AnalyticsServiceSetup,
    } as unknown as RiskScoreMaintainerDeps;

    const maintainer = createRiskScoreMaintainer(deps);
    await maintainer.run({
      status: { metadata: { namespace: 'default' }, state: {} },
      crudClient,
      signal: abortController.signal,
      telemetry: { report: jest.fn() },
      setCustomTaskRunEventFields: jest.fn(),
      reportRunFailure,
    } as unknown as Parameters<typeof maintainer.run>[0]);
  };

  beforeEach(() => {
    jest.clearAllMocks();
    callOrder.length = 0;
    abortController = new AbortController();
    crudClient = { latestIndexName: jest.fn().mockResolvedValue(entityStoreIndex) };

    jest.mocked(RiskScoreDataClient).mockImplementation(
      () =>
        ({
          init: jest.fn(),
          getRiskInputsIndex: jest.fn().mockResolvedValue({ index: '.alerts-default' }),
          getWriter: jest.fn().mockResolvedValue({}),
        }) as unknown as RiskScoreDataClient
    );
    jest.mocked(getConfiguration).mockResolvedValue({
      identifierType: 'host',
      dataViewId: 'security-solution-default',
    } as Awaited<ReturnType<typeof getConfiguration>>);
    jest.mocked(fetchWatchlistConfigs).mockResolvedValue(new Map());
    jest.mocked(scoreBaseEntities).mockResolvedValue(summary);
    jest.mocked(runResolutionScoringStep).mockResolvedValue({
      ...summary,
      skippedReason: undefined,
      resolutionCounts: {
        resolutionTargetsCount: 5,
        resolutionAliasesCount: 14,
      },
    } as Awaited<ReturnType<typeof runResolutionScoringStep>>);
    jest.mocked(resetToZero).mockImplementation(async () => {
      callOrder.push('resetToZero');
      return {
        scoresWrittenRiskIndex: 0,
        scoresWrittenEntityStore: 0,
        scoresFailed: 0,
        pagesProcessed: 0,
        resetBatchLimitHit: false,
      } as Awaited<ReturnType<typeof resetToZero>>;
    });
    esClient.indices.exists.mockResolvedValue(true);
    esClient.indices.refresh.mockImplementation((async ({ index }: { index: string }) => {
      callOrder.push(`refresh:${index}`);
      return {};
    }) as unknown as typeof esClient.indices.refresh);
  });

  it('does not wait for entity store refreshes on base and resolution writes', async () => {
    await runMaintainer();

    expect(scoreBaseEntities).toHaveBeenCalledWith(
      expect.objectContaining({ entityStoreRefresh: false })
    );
    expect(runResolutionScoringStep).toHaveBeenCalledWith(
      expect.objectContaining({ entityStoreRefresh: false })
    );
  });

  it('refreshes the entity store once, before reset-to-zero', async () => {
    await runMaintainer();

    const entityStoreRefreshes = callOrder.filter((call) => call === `refresh:${entityStoreIndex}`);
    expect(entityStoreRefreshes).toHaveLength(1);
    expect(callOrder.indexOf(`refresh:${entityStoreIndex}`)).toBeLessThan(
      callOrder.indexOf('resetToZero')
    );
  });

  it('does not wait for a refresh on reset-to-zero writes', async () => {
    await runMaintainer();

    expect(jest.mocked(resetToZero).mock.calls[0][0]).not.toHaveProperty('entityStoreRefresh');
  });

  it('still reaches reset-to-zero when the entity store refresh fails', async () => {
    esClient.indices.refresh.mockImplementation((async ({ index }: { index: string }) => {
      if (index === entityStoreIndex) throw new Error('refresh failed');
      return {};
    }) as unknown as typeof esClient.indices.refresh);

    await runMaintainer();

    expect(resetToZero).toHaveBeenCalledTimes(1);
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('Failed to refresh the entity store after scoring'),
      expect.anything()
    );
  });

  it('reports a failed resolution stage as a partial failure and resets only the base scores', async () => {
    jest
      .mocked(runResolutionScoringStep)
      .mockRejectedValue(new Error('verification_exception: Unknown index'));

    await runMaintainer();

    // Base scoring already wrote this type's scores, so the run did not fail completely.
    expect(reportRunFailure).toHaveBeenCalledWith({ kind: 'partial', failures: ['host'] });
    expect(reportEvent).toHaveBeenCalledWith(
      RISK_SCORE_MAINTAINER_STAGE_SUMMARY_EVENT.eventType,
      expect.objectContaining({
        stage: 'phase2_resolution_scoring',
        status: 'error',
        errorKind: 'unexpected',
      })
    );
    expect(resetToZero).toHaveBeenCalledWith(expect.objectContaining({ skipResolution: true }));
  });

  it('reports a total failure, without failing the run, when scoring fails for every entity type', async () => {
    jest.mocked(scoreBaseEntities).mockRejectedValue(new Error('alerts index is blocked'));

    await expect(runMaintainer()).resolves.toBeUndefined();

    expect(reportRunFailure).toHaveBeenCalledWith({ kind: 'total', failures: ['host'] });
  });

  it('reports a partial failure naming the entity type when only one of them fails', async () => {
    jest.mocked(getConfiguration).mockResolvedValue({
      dataViewId: 'security-solution-default',
    } as Awaited<ReturnType<typeof getConfiguration>>);
    jest.mocked(scoreBaseEntities).mockRejectedValueOnce(new Error('alerts index is blocked'));

    await runMaintainer();

    expect(reportRunFailure).toHaveBeenCalledTimes(1);
    expect(reportRunFailure).toHaveBeenCalledWith({
      kind: 'partial',
      failures: [expect.any(String)],
    });
  });

  it('reports a partial failure when some scores are rejected without an error being thrown', async () => {
    jest.mocked(scoreBaseEntities).mockResolvedValue({ ...summary, scoresFailed: 2 });

    await runMaintainer();

    expect(reportRunFailure).toHaveBeenCalledWith({ kind: 'partial', failures: ['host'] });
  });

  it('reports nothing when every entity type is scored', async () => {
    await runMaintainer();

    expect(reportRunFailure).not.toHaveBeenCalled();
  });

  it('reports nothing when the run is aborted', async () => {
    jest.mocked(scoreBaseEntities).mockImplementation(async () => {
      abortController.abort();
      throw new Error('aborted mid-scoring');
    });

    await runMaintainer();

    expect(reportRunFailure).not.toHaveBeenCalled();
  });

  it('correlates run, stage, and performance telemetry and forwards resolution counts', async () => {
    await runMaintainer();

    const { calculationRunId } = jest.mocked(scoreBaseEntities).mock.calls[0][0];
    expect(reportEvent).toHaveBeenCalledWith(
      RISK_SCORE_MAINTAINER_STAGE_SUMMARY_EVENT.eventType,
      expect.objectContaining({
        calculationRunId,
        entityType: 'host',
        stage: 'phase1_base_scoring',
      })
    );
    expect(reportEvent).toHaveBeenCalledWith(
      RISK_SCORE_MAINTAINER_RUN_SUMMARY_EVENT.eventType,
      expect.objectContaining({
        calculationRunId,
        entityType: 'host',
        totalWallTimeMs: expect.any(Number),
        resolutionTargetsCount: 5,
        resolutionAliasesCount: 14,
      })
    );
    expect(reportEvent).toHaveBeenCalledWith(
      'risk_score_maintainer_performance',
      expect.objectContaining({ calculationRunId, entityType: 'host' })
    );
  });

  it('includes pre-scoring initialization and config loading in totalWallTimeMs', async () => {
    let now = 10_000;
    const nowSpy = jest.spyOn(Date, 'now').mockImplementation(() => now);
    jest.mocked(getConfiguration).mockImplementation(async () => {
      now += 400;
      return {
        identifierType: 'host',
        dataViewId: 'security-solution-default',
      } as Awaited<ReturnType<typeof getConfiguration>>;
    });
    jest.mocked(scoreBaseEntities).mockImplementation(async () => {
      now += 100;
      return summary;
    });

    try {
      await runMaintainer();
    } finally {
      nowSpy.mockRestore();
    }

    expect(reportEvent).toHaveBeenCalledWith(
      RISK_SCORE_MAINTAINER_RUN_SUMMARY_EVENT.eventType,
      expect.objectContaining({
        entityType: 'host',
        durationMs: 100,
        totalWallTimeMs: 500,
      })
    );
  });

  it('skips the entity store refresh when the run is aborted after the base stage', async () => {
    jest.mocked(scoreBaseEntities).mockImplementation(async () => {
      abortController.abort();
      return summary;
    });

    await runMaintainer();

    expect(esClient.indices.refresh).not.toHaveBeenCalledWith({ index: entityStoreIndex });
    expect(resetToZero).not.toHaveBeenCalled();
  });
});
