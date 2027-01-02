/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import dateMath from '@kbn/datemath';
import { mlExecutor } from './ml';
import { getCompleteRuleMock, getMlRuleParams } from '../../rule_schema/mocks';
import { findMlSignals } from './find_ml_signals';
import { bulkCreateMlSignals } from './bulk_create_ml_signals';
import { mlPluginServerMock } from '@kbn/ml-plugin/server/mocks';
import type { MachineLearningRuleParams } from '../../rule_schema';
import { ruleExecutionLogMock } from '../../rule_monitoring/mocks';
import { getSharedParamsMock } from '../__mocks__/shared_params';
import type { PersistenceExecutorOptionsMock } from '@kbn/rule-registry-plugin/server/utils/create_persistence_rule_type_wrapper.mock';
import { createPersistenceExecutorOptionsMock } from '@kbn/rule-registry-plugin/server/utils/create_persistence_rule_type_wrapper.mock';
import { docLinksServiceMock } from '@kbn/core/server/mocks';
import { licensingMock } from '@kbn/licensing-plugin/server/mocks';
import { allowedExperimentalValues } from '../../../../../common/experimental_features';
import { createSecurityRuleTypeWrapper } from '../create_security_rule_type_wrapper';
import { createRuleTypeMocks } from '../__mocks__/rule_type';
import { createMockConfig } from '../../routes/__mocks__';
import { createMockTelemetryEventsSender } from '../../../telemetry/__mocks__';
import { createMockEndpointAppContextService } from '../../../../endpoint/mocks';
import { createMlAlertType } from './create_ml_alert_type';

jest.mock('./find_ml_signals');
jest.mock('./bulk_create_ml_signals');

// The gap notice is logged by the rule type wrapper, so the rule type is driven through the real
// wrapper below; these mocks let the wrapper reach the executor without a real cluster.
jest.mock('@kbn/data-views-plugin/server', () => ({
  ...jest.requireActual('@kbn/data-views-plugin/server'),
  IndexPatternsFetcher: jest.fn().mockImplementation(() => ({
    getIndexPatternMatches: jest.fn().mockResolvedValue({ matchedIndexPatterns: ['some-index'] }),
  })),
}));
jest.mock('../utils/utils', () => ({
  ...jest.requireActual('../utils/utils'),
  getExceptions: () => [],
  hasTimestampFields: jest.fn(async () => ({ foundNoIndices: false, warningMessage: undefined })),
  checkForFrozenIndices: jest.fn(async () => []),
}));
jest.mock('@kbn/alerting-plugin/server', () => ({
  ...jest.requireActual('@kbn/alerting-plugin/server'),
  shouldCreateAlertsInAllSpaces: jest.fn().mockReturnValue(false),
}));
jest.mock('../utils/get_list_client', () => ({
  getListClient: jest.fn().mockReturnValue({ listClient: jest.fn(), exceptionsClient: jest.fn() }),
}));

describe('ml_executor', () => {
  let mockScheduledNotificationResponseAction: jest.Mock;
  let jobsSummaryMock: jest.Mock;
  let forceStartDatafeedsMock: jest.Mock;
  let stopDatafeedsMock: jest.Mock;
  let mlMock: ReturnType<typeof mlPluginServerMock.createSetupContract>;
  let ruleServices: PersistenceExecutorOptionsMock;

  const params = getMlRuleParams();
  const mlCompleteRule = getCompleteRuleMock<MachineLearningRuleParams>(params);
  const tuple = {
    from: dateMath.parse(params.from)!,
    to: dateMath.parse(params.to)!,
    maxSignals: params.maxSignals,
  };
  const sharedParams = getSharedParamsMock({ ruleParams: params, rewrites: { tuple } });
  const ruleExecutionLogger: ReturnType<typeof ruleExecutionLogMock.forExecutors.create> =
    ruleExecutionLogMock.forExecutors.create({
      ruleId: sharedParams.completeRule.alertId,
      ruleUuid: sharedParams.completeRule.ruleParams.ruleId,
      ruleName: sharedParams.completeRule.ruleConfig.name,
      ruleType: sharedParams.completeRule.ruleConfig.ruleTypeId,
    });
  sharedParams.ruleExecutionLogger = ruleExecutionLogger;

  beforeEach(() => {
    mockScheduledNotificationResponseAction = jest.fn();
    jobsSummaryMock = jest.fn();
    mlMock = mlPluginServerMock.createSetupContract();
    mlMock.jobServiceProvider.mockReturnValue({
      jobsSummary: jobsSummaryMock,
      // @ts-expect-error upgrade typescript v5.9.3
      forceStartDatafeeds: forceStartDatafeedsMock,
      // @ts-expect-error upgrade typescript v5.9.3
      stopDatafeeds: stopDatafeedsMock,
    });
    ruleServices = createPersistenceExecutorOptionsMock();
    (findMlSignals as jest.Mock).mockResolvedValue({
      anomalyResults: {
        _shards: {},
        hits: {
          hits: [],
        },
      },
    });
    (bulkCreateMlSignals as jest.Mock).mockResolvedValue({
      success: true,
      bulkCreateDuration: 21,
      createdItemsCount: 0,
      errors: [],
      createdItems: [],
    });
    jobsSummaryMock.mockResolvedValue([]);
  });

  it('should throw an error if ML plugin was not available', async () => {
    await expect(
      mlExecutor({
        sharedParams,
        ml: undefined,
        services: ruleServices,
        wrapSuppressedHits: jest.fn(),
        isAlertSuppressionActive: true,
        scheduleNotificationResponseActionsService: mockScheduledNotificationResponseAction,
      })
    ).rejects.toThrow('ML plugin unavailable during rule execution');
  });

  it('should record a partial failure if Machine learning job summary was null', async () => {
    jobsSummaryMock.mockResolvedValue([]);
    const { result } = await mlExecutor({
      sharedParams,
      ml: mlMock,
      services: ruleServices,
      wrapSuppressedHits: jest.fn(),
      isAlertSuppressionActive: true,
      scheduleNotificationResponseActionsService: mockScheduledNotificationResponseAction,
    });
    expect(ruleExecutionLogger.debug).toHaveBeenCalled();
    expect(ruleExecutionLogger.debug.mock.calls[0][0]).toContain('ML jobs are not started');
    expect(result.warningMessages.length).toEqual(1);
  });

  it('should record a partial failure if Machine learning job was not started', async () => {
    jobsSummaryMock.mockResolvedValue([
      {
        id: 'some_job_id',
        jobState: 'starting',
        datafeedState: 'started',
      },
    ]);

    const { result } = await mlExecutor({
      sharedParams,
      ml: mlMock,
      services: ruleServices,
      wrapSuppressedHits: jest.fn(),
      isAlertSuppressionActive: true,
      scheduleNotificationResponseActionsService: mockScheduledNotificationResponseAction,
    });
    expect(ruleExecutionLogger.debug).toHaveBeenCalled();
    expect(ruleExecutionLogger.debug.mock.calls[0][0]).toContain('ML jobs are not started');
    expect(result.warningMessages.length).toEqual(1);
  });

  it('should report job missing errors as user errors', async () => {
    (findMlSignals as jest.Mock).mockRejectedValue({
      message: 'my_test_job_name missing',
    });

    const { result } = await mlExecutor({
      sharedParams,
      ml: mlMock,
      services: ruleServices,
      wrapSuppressedHits: jest.fn(),
      isAlertSuppressionActive: true,
      scheduleNotificationResponseActionsService: mockScheduledNotificationResponseAction,
    });
    // eventually tagged as a user error in the rule wrapper
    expect(result.userError).toBeFalsy();
    expect(result.success).toEqual(false);
    expect(result.errors).toEqual(['my_test_job_name missing']);
  });

  it('returns some timing information as part of the result', async () => {
    // ensure our mock corresponds to the job that the rule uses
    jobsSummaryMock.mockResolvedValue(
      mlCompleteRule.ruleParams.machineLearningJobId.map((jobId) => ({
        id: jobId,
        jobState: 'opened',
        datafeedState: 'started',
      }))
    );

    const { result } = await mlExecutor({
      sharedParams,
      ml: mlMock,
      services: ruleServices,
      wrapSuppressedHits: jest.fn(),
      isAlertSuppressionActive: true,
      scheduleNotificationResponseActionsService: mockScheduledNotificationResponseAction,
    });

    expect(result).toEqual(
      expect.objectContaining({
        bulkCreateTimes: expect.arrayContaining([expect.any(Number)]),
      })
    );
  });
  it('should call scheduleNotificationResponseActionsService', async () => {
    const { result } = await mlExecutor({
      sharedParams,
      ml: mlMock,
      services: ruleServices,
      wrapSuppressedHits: jest.fn(),
      isAlertSuppressionActive: true,
      scheduleNotificationResponseActionsService: mockScheduledNotificationResponseAction,
    });
    expect(mockScheduledNotificationResponseAction).toHaveBeenCalledWith({
      signals: result.createdSignals,
      signalsCount: result.createdSignalsCount,
      responseActions: mlCompleteRule.ruleParams.responseActions,
    });
  });
});

describe('machine learning rule type gap notice', () => {
  const mocks = createRuleTypeMocks();
  const { dependencies, executor, services } = mocks;
  const { actions, alerting, lists, logger, ruleDataClient } = dependencies;
  const mockedStatusLogger = ruleExecutionLogMock.forExecutors.create();

  const securityRuleTypeWrapper = createSecurityRuleTypeWrapper({
    actions,
    docLinks: docLinksServiceMock.createSetupContract(),
    lists,
    logger,
    config: createMockConfig(),
    ruleDataClient,
    ruleExecutionLoggerFactory: () => Promise.resolve(mockedStatusLogger),
    version: '8.3',
    experimentalFeatures: allowedExperimentalValues,
    publicBaseUrl: 'http://somekibanabaseurl.com',
    alerting,
    eventsTelemetry: createMockTelemetryEventsSender(true),
    licensing: licensingMock.createSetup(),
    scheduleNotificationResponseActionsService: () => null,
    endpointAppContextService: createMockEndpointAppContextService(),
    getEntityStore: jest.fn().mockResolvedValue({
      createCRUDClient: jest.fn().mockReturnValue({ listEntities: jest.fn() }),
    }),
    getRulesAuthz: jest.fn().mockResolvedValue({}),
  });

  beforeEach(() => {
    jest.clearAllMocks();
    alerting.registerType(securityRuleTypeWrapper(createMlAlertType(dependencies.ml)));
    services.scopedClusterClient.asCurrentUser.search.mockResolvedValue({
      hits: { hits: [], total: { relation: 'eq', value: 0 } },
      took: 0,
      timed_out: false,
      _shards: { failed: 0, skipped: 0, successful: 1, total: 1 },
    });
    (dependencies.ml.jobServiceProvider as jest.Mock).mockReturnValue({
      jobsSummary: jest
        .fn()
        .mockResolvedValue([{ id: 'my-job', jobState: 'opened', datafeedState: 'started' }]),
    });
  });

  it('logs the gap notice as a warning so the run is a partial failure, not a failed execution', async () => {
    await executor({
      params: getMlRuleParams(),
      previousStartedAt: new Date(Date.now() - 60 * 60 * 1000),
    });

    const gapNoticeMatcher = expect.stringContaining(
      'were not queried between this rule execution and the last execution'
    );
    expect(mockedStatusLogger.warn).toHaveBeenCalledWith(gapNoticeMatcher);
    // The run must complete without any error, or the execution would be failed regardless of
    // how the notice is logged.
    expect(mockedStatusLogger.error).not.toHaveBeenCalled();
  });
});
