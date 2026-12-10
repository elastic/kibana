/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { licensingMock } from '@kbn/licensing-plugin/server/mocks';
import { docLinksServiceMock } from '@kbn/core/server/mocks';
import { QUERY_RULE_TYPE_ID, SAVED_QUERY_RULE_TYPE_ID } from '@kbn/securitysolution-rules';

import { allowedExperimentalValues } from '../../../../common/experimental_features';
import { createSecurityRuleTypeWrapper } from './create_security_rule_type_wrapper';
import { createEqlAlertType } from './eql/create_eql_alert_type';
import { createEsqlAlertType } from './esql/create_esql_alert_type';
import { createIndicatorMatchAlertType } from './indicator_match/create_indicator_match_alert_type';
import { createMlAlertType } from './ml/create_ml_alert_type';
import { createNewTermsAlertType } from './new_terms/create_new_terms_alert_type';
import { createQueryAlertType } from './query/create_query_alert_type';
import { createThresholdAlertType } from './threshold/create_threshold_alert_type';
import { createRuleTypeMocks } from './__mocks__/rule_type';
import { createMockConfig } from '../routes/__mocks__';
import { createMockTelemetryEventsSender } from '../../telemetry/__mocks__';
import { ruleExecutionLogMock } from '../rule_monitoring/mocks';
import {
  getEqlRuleParams,
  getEsqlRuleParams,
  getMlRuleParams,
  getNewTermsRuleParams,
  getQueryRuleParams,
  getSavedQueryRuleParams,
  getThreatRuleParams,
  getThresholdRuleParams,
} from '../rule_schema/mocks';
import type { RuleParams } from '../rule_schema';
import { createMockEndpointAppContextService } from '../../../endpoint/mocks';
import type { SecurityAlertType } from './types';

jest.mock('@kbn/data-views-plugin/server', () => ({
  ...jest.requireActual('@kbn/data-views-plugin/server'),
  IndexPatternsFetcher: jest.fn().mockImplementation(() => ({
    getIndexPatternMatches: jest.fn().mockResolvedValue({ matchedIndexPatterns: ['some-index'] }),
  })),
}));

jest.mock('./utils/utils', () => ({
  ...jest.requireActual('./utils/utils'),
  getExceptions: () => [],
  hasTimestampFields: jest.fn(async () => ({ foundNoIndices: false, warningMessage: undefined })),
  checkForFrozenIndices: jest.fn(async () => []),
}));

jest.mock('@kbn/alerting-plugin/server', () => ({
  ...jest.requireActual('@kbn/alerting-plugin/server'),
  shouldCreateAlertsInAllSpaces: jest.fn().mockReturnValue(false),
}));

jest.mock('./utils/get_list_client', () => ({
  getListClient: jest.fn().mockReturnValue({ listClient: jest.fn(), exceptionsClient: jest.fn() }),
}));

// An empty response that satisfies every rule type that searches through the ES client: the
// composite aggregations are what the threshold and new terms executors page over.
const emptySearchResponse = {
  hits: { hits: [], total: { relation: 'eq', value: 0 } },
  took: 0,
  timed_out: false,
  _shards: { failed: 0, skipped: 0, successful: 1, total: 1 },
  aggregations: {
    thresholdTerms: { buckets: [] },
    new_terms: { buckets: [] },
  },
};

/**
 * The gap notice is logged by the wrapper before any rule type executor runs, so it behaves the
 * same for every rule type. Each registered rule type is driven through the real wrapper and its
 * real executor here, so a rule type that starts logging the notice differently is caught.
 */
describe('createSecurityRuleTypeWrapper', () => {
  const mocks = createRuleTypeMocks();
  const { dependencies, executor, services } = mocks;
  const { actions, alerting, lists, logger, ml, ruleDataClient } = dependencies;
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

  // Every rule type registered by the plugin, with params that let its executor run against an
  // empty search response.
  const ruleTypes: Array<{
    name: string;
    create: () => SecurityAlertType<RuleParams, {}>;
    params: () => RuleParams;
  }> = [
    {
      name: 'query',
      create: () => createQueryAlertType({ id: QUERY_RULE_TYPE_ID, name: 'Custom Query Rule' }),
      params: getQueryRuleParams,
    },
    {
      name: 'saved_query',
      create: () =>
        createQueryAlertType({ id: SAVED_QUERY_RULE_TYPE_ID, name: 'Saved Query Rule' }),
      params: getSavedQueryRuleParams,
    },
    { name: 'eql', create: createEqlAlertType, params: getEqlRuleParams },
    { name: 'esql', create: createEsqlAlertType, params: getEsqlRuleParams },
    { name: 'threshold', create: createThresholdAlertType, params: getThresholdRuleParams },
    { name: 'new_terms', create: createNewTermsAlertType, params: getNewTermsRuleParams },
    { name: 'threat_match', create: createIndicatorMatchAlertType, params: getThreatRuleParams },
    { name: 'machine_learning', create: () => createMlAlertType(ml), params: getMlRuleParams },
  ] as unknown as Array<{
    name: string;
    create: () => SecurityAlertType<RuleParams, {}>;
    params: () => RuleParams;
  }>;

  const gapNoticeMatcher = expect.stringContaining(
    'were not queried between this rule execution and the last execution'
  );

  beforeEach(() => {
    jest.clearAllMocks();
    services.scopedClusterClient.asCurrentUser.search.mockResolvedValue(emptySearchResponse);
    services.scopedClusterClient.asCurrentUser.eql.search.mockResolvedValue({
      hits: { events: [], total: { relation: 'eq', value: 0 } },
      took: 0,
      timed_out: false,
      is_partial: false,
      is_running: false,
    });
    services.scopedClusterClient.asCurrentUser.esql.asyncQuery.mockResolvedValue({
      id: 'esql-query-id',
      is_running: false,
      columns: [],
      values: [],
    });
    (ml.jobServiceProvider as jest.Mock).mockReturnValue({
      jobsSummary: jest
        .fn()
        .mockResolvedValue([{ id: 'my-job', jobState: 'opened', datafeedState: 'started' }]),
    });
    (ml.mlSystemProvider as jest.Mock).mockReturnValue({
      mlAnomalySearch: jest.fn().mockResolvedValue({
        hits: { hits: [], total: { relation: 'eq', value: 0 } },
        took: 0,
        _shards: { failed: 0, skipped: 0, successful: 1, total: 1 },
      }),
    });
  });

  describe.each(ruleTypes)('$name rule type', ({ create, params }) => {
    it('logs the gap notice as a warning when the previous run left time uncovered', async () => {
      alerting.registerType(securityRuleTypeWrapper(create()));

      await executor({
        params: params(),
        previousStartedAt: new Date(Date.now() - 60 * 60 * 1000),
      });

      expect(mockedStatusLogger.warn).toHaveBeenCalledWith(gapNoticeMatcher);
      // Not just "the notice is not an error": the run completed without any error, so the
      // execution status the framework sees is a partial failure and not a failed execution.
      expect(mockedStatusLogger.error).not.toHaveBeenCalled();
    });

    it('does not log the gap notice when the previous run left no time uncovered', async () => {
      alerting.registerType(securityRuleTypeWrapper(create()));

      await executor({ params: params() });

      expect(mockedStatusLogger.warn).not.toHaveBeenCalledWith(gapNoticeMatcher);
      expect(mockedStatusLogger.error).not.toHaveBeenCalled();
    });
  });
});
