/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { docLinksServiceMock } from '@kbn/core/server/mocks';
import { licensingMock } from '@kbn/licensing-plugin/server/mocks';
import { allowedExperimentalValues } from '../../../../../common/experimental_features';
import { createSecurityRuleTypeWrapper } from '../create_security_rule_type_wrapper';
import { createRuleTypeMocks } from '../__mocks__/rule_type';
import { createMockConfig } from '../../routes/__mocks__';
import { createMockTelemetryEventsSender } from '../../../telemetry/__mocks__';
import { ruleExecutionLogMock } from '../../rule_monitoring/mocks';
import { createMockEndpointAppContextService } from '../../../../endpoint/mocks';
import { getNewTermsRuleParams } from '../../rule_schema/mocks';
import { createNewTermsAlertType } from './create_new_terms_alert_type';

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

describe('new terms rule type gap notice', () => {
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
    alerting.registerType(securityRuleTypeWrapper(createNewTermsAlertType()));
    services.scopedClusterClient.asCurrentUser.search.mockResolvedValue({
      hits: { hits: [], total: { relation: 'eq', value: 0 } },
      took: 0,
      timed_out: false,
      _shards: { failed: 0, skipped: 0, successful: 1, total: 1 },
      aggregations: { new_terms: { buckets: [] } },
    });
  });

  it('logs the gap notice as a warning so the run is a partial failure, not a failed execution', async () => {
    await executor({
      params: getNewTermsRuleParams(),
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
