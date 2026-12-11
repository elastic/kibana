/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import dateMath from '@kbn/datemath';
import { getExceptionListItemSchemaMock } from '@kbn/lists-plugin/common/schemas/response/exception_list_item_schema.mock';
import { licensingMock } from '@kbn/licensing-plugin/server/mocks';
import { thresholdExecutor } from './threshold';
import { getThresholdRuleParams } from '../../rule_schema/mocks';
import { sampleEmptyAggsSearchResults } from '../__mocks__/es_results';
import { getThresholdTermsHash } from './utils';
import { ruleExecutionLogMock } from '../../rule_monitoring/mocks';
import { getSharedParamsMock } from '../__mocks__/shared_params';
import { getNoReadableShardsWarning } from '../utils/no_readable_shards';
import type { PersistenceExecutorOptionsMock } from '@kbn/rule-registry-plugin/server/utils/create_persistence_rule_type_wrapper.mock';
import { createPersistenceExecutorOptionsMock } from '@kbn/rule-registry-plugin/server/utils/create_persistence_rule_type_wrapper.mock';
import { docLinksServiceMock } from '@kbn/core/server/mocks';
import { allowedExperimentalValues } from '../../../../../common/experimental_features';
import { createSecurityRuleTypeWrapper } from '../create_security_rule_type_wrapper';
import { createRuleTypeMocks } from '../__mocks__/rule_type';
import { createMockConfig } from '../../routes/__mocks__';
import { createMockTelemetryEventsSender } from '../../../telemetry/__mocks__';
import { createMockEndpointAppContextService } from '../../../../endpoint/mocks';
import { createThresholdAlertType } from './create_threshold_alert_type';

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

jest.mock('../utils/get_filter', () => ({ getFilter: jest.fn() }));

describe('threshold_executor', () => {
  let ruleServices: PersistenceExecutorOptionsMock;

  let mockScheduledNotificationResponseAction: jest.Mock;
  const params = getThresholdRuleParams();
  const tuple = {
    from: dateMath.parse(params.from)!,
    to: dateMath.parse(params.to)!,
    maxSignals: params.maxSignals,
  };
  const licensing = licensingMock.createSetup();

  const sharedParams = getSharedParamsMock({
    ruleParams: params,
    rewrites: {
      tuple,
    },
  });
  const ruleExecutionLogger: ReturnType<typeof ruleExecutionLogMock.forExecutors.create> =
    ruleExecutionLogMock.forExecutors.create({
      ruleId: sharedParams.completeRule.alertId,
      ruleUuid: sharedParams.completeRule.ruleParams.ruleId,
      ruleName: sharedParams.completeRule.ruleConfig.name,
      ruleType: sharedParams.completeRule.ruleConfig.ruleTypeId,
    });
  sharedParams.ruleExecutionLogger = ruleExecutionLogger;
  beforeEach(() => {
    ruleServices = createPersistenceExecutorOptionsMock();
    ruleServices.scopedClusterClient.asCurrentUser.search.mockResolvedValue({
      ...sampleEmptyAggsSearchResults(),
      aggregations: {
        thresholdTerms: { buckets: [] },
      },
    });
    mockScheduledNotificationResponseAction = jest.fn();
  });

  describe('thresholdExecutor', () => {
    it('should clean up any signal history that has fallen outside the window when state is initialized', async () => {
      const terms1 = [
        {
          field: 'host.name',
          value: 'elastic-pc-1',
        },
      ];
      const signalHistoryRecord1 = {
        terms: terms1,
        lastSignalTimestamp: tuple.from.valueOf() - 60 * 1000,
      };
      const terms2 = [
        {
          field: 'host.name',
          value: 'elastic-pc-2',
        },
      ];
      const signalHistoryRecord2 = {
        terms: terms2,
        lastSignalTimestamp: tuple.from.valueOf() + 60 * 1000,
      };
      const state = {
        initialized: true,
        signalHistory: {
          [`${getThresholdTermsHash(terms1)}`]: signalHistoryRecord1,
          [`${getThresholdTermsHash(terms2)}`]: signalHistoryRecord2,
        },
      };
      const response = await thresholdExecutor({
        sharedParams,
        services: ruleServices,
        state,
        startedAt: new Date(),
        licensing,
        scheduleNotificationResponseActionsService: mockScheduledNotificationResponseAction,
      });
      expect(response.state).toEqual({
        initialized: true,
        signalHistory: {
          [`${getThresholdTermsHash(terms2)}`]: signalHistoryRecord2,
        },
      });
    });

    it('should log a warning if unprocessedExceptions is not empty', async () => {
      const terms1 = [
        {
          field: 'host.name',
          value: 'elastic-pc-1',
        },
      ];
      const signalHistoryRecord1 = {
        terms: terms1,
        lastSignalTimestamp: tuple.from.valueOf() - 60 * 1000,
      };
      const terms2 = [
        {
          field: 'host.name',
          value: 'elastic-pc-2',
        },
      ];
      const signalHistoryRecord2 = {
        terms: terms2,
        lastSignalTimestamp: tuple.from.valueOf() + 60 * 1000,
      };
      const state = {
        initialized: true,
        signalHistory: {
          [`${getThresholdTermsHash(terms1)}`]: signalHistoryRecord1,
          [`${getThresholdTermsHash(terms2)}`]: signalHistoryRecord2,
        },
      };
      const result = await thresholdExecutor({
        sharedParams: {
          ...sharedParams,
          unprocessedExceptions: [getExceptionListItemSchemaMock()],
        },
        services: ruleServices,
        state,
        startedAt: new Date(),
        licensing,
        scheduleNotificationResponseActionsService: mockScheduledNotificationResponseAction,
      });
      expect(result.warningMessages).toEqual([
        `The following exceptions won't be applied to rule execution: ${
          getExceptionListItemSchemaMock().name
        }`,
      ]);
    });
    it('should warn instead of failing when the search resolved to no shards', async () => {
      ruleServices.scopedClusterClient.asCurrentUser.search.mockResolvedValue({
        ...sampleEmptyAggsSearchResults(),
        _shards: { total: 0, successful: 0, failed: 0, skipped: 0 },
        aggregations: undefined,
      });

      const result = await thresholdExecutor({
        sharedParams,
        services: ruleServices,
        state: { initialized: true, signalHistory: {} },
        startedAt: new Date(),
        licensing,
        scheduleNotificationResponseActionsService: mockScheduledNotificationResponseAction,
      });

      expect(result.success).toBe(true);
      expect(result.errors).toEqual([]);
      expect(result.warningMessages).toEqual([
        getNoReadableShardsWarning({ inputIndex: sharedParams.inputIndex }),
      ]);
    });

    it('should call scheduleNotificationResponseActionsService', async () => {
      const state = {
        initialized: true,
        signalHistory: {},
      };
      const result = await thresholdExecutor({
        sharedParams,
        services: ruleServices,
        state,
        startedAt: new Date(),
        licensing,
        scheduleNotificationResponseActionsService: mockScheduledNotificationResponseAction,
      });
      expect(mockScheduledNotificationResponseAction).toHaveBeenCalledWith({
        signals: result.createdSignals,
        signalsCount: result.createdSignalsCount,
        responseActions: sharedParams.completeRule.ruleParams.responseActions,
      });
    });
  });
});

describe('threshold rule type gap notice', () => {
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
    alerting.registerType(securityRuleTypeWrapper(createThresholdAlertType()));
    services.scopedClusterClient.asCurrentUser.search.mockResolvedValue({
      hits: { hits: [], total: { relation: 'eq', value: 0 } },
      took: 0,
      timed_out: false,
      _shards: { failed: 0, skipped: 0, successful: 1, total: 1 },
      aggregations: { thresholdTerms: { buckets: [] } },
    });
  });

  it('logs the gap notice as a warning so the run is a partial failure, not a failed execution', async () => {
    await executor({
      params: getThresholdRuleParams(),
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
