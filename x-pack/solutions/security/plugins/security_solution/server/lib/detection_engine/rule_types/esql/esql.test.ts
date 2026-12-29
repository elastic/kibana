/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import { errors } from '@elastic/elasticsearch';
import { KbnServerError } from '@kbn/kibana-utils-server';
import moment from 'moment';

import type { CommonAlertFieldsLatest } from '@kbn/rule-registry-plugin/common/schemas';
import {
  ALERT_RULE_CATEGORY,
  ALERT_RULE_CONSUMER,
  ALERT_RULE_EXECUTION_UUID,
  ALERT_RULE_NAME,
  ALERT_RULE_PARAMETERS,
  ALERT_RULE_PRODUCER,
  ALERT_RULE_REVISION,
  ALERT_RULE_TAGS,
  ALERT_RULE_TYPE_ID,
  ALERT_RULE_UUID,
  SPACE_IDS,
  TIMESTAMP,
} from '@kbn/rule-data-utils';
import { licensingMock } from '@kbn/licensing-plugin/server/mocks';
import { getIndexVersion } from '../../routes/index/get_index_version';
import { SIGNALS_TEMPLATE_VERSION } from '../../routes/index/get_signals_template';
import { getEsqlRuleParams } from '../../rule_schema/mocks';
import { esqlExecutor } from './esql';
import { getDataTierFilter } from '../utils/get_data_tier_filter';
import { getIsAlertSuppressionActive } from '../utils/get_is_alert_suppression_active';
import { getSharedParamsMock } from '../__mocks__/shared_params';
import type { PersistenceExecutorOptionsMock } from '@kbn/rule-registry-plugin/server/utils/create_persistence_rule_type_wrapper.mock';
import { createPersistenceExecutorOptionsMock } from '@kbn/rule-registry-plugin/server/utils/create_persistence_rule_type_wrapper.mock';
import { getMvExpandFields } from '@kbn/securitysolution-utils';
import { SERVER_APP_ID } from '../../../../../common/constants';
import { docLinksServiceMock } from '@kbn/core/server/mocks';
import { allowedExperimentalValues } from '../../../../../common/experimental_features';
import { createSecurityRuleTypeWrapper } from '../create_security_rule_type_wrapper';
import { createRuleTypeMocks } from '../__mocks__/rule_type';
import { createMockConfig } from '../../routes/__mocks__';
import { createMockTelemetryEventsSender } from '../../../telemetry/__mocks__';
import { ruleExecutionLogMock } from '../../rule_monitoring/mocks';
import { createMockEndpointAppContextService } from '../../../../endpoint/mocks';
import { createEsqlAlertType } from './create_esql_alert_type';

jest.mock('../../routes/index/get_index_version');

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
jest.mock('../utils/get_data_tier_filter', () => ({ getDataTierFilter: jest.fn() }));
jest.mock('../utils/get_is_alert_suppression_active', () => ({
  ...jest.requireActual('../utils/get_is_alert_suppression_active'),
  getIsAlertSuppressionActive: jest.fn(),
}));
jest.mock('./utils/validate_esql_query', () => ({
  validateEsqlQuery: jest.fn().mockResolvedValue(true),
}));
jest.mock('@kbn/securitysolution-utils', () => ({
  ...jest.requireActual('@kbn/securitysolution-utils'),
  getMvExpandFields: jest.fn().mockReturnValue([]),
}));

const getDataTierFilterMock = getDataTierFilter as jest.Mock;
const getIsAlertSuppressionActiveMock = getIsAlertSuppressionActive as jest.Mock;

describe('esqlExecutor', () => {
  let ruleServices: PersistenceExecutorOptionsMock;
  (getIndexVersion as jest.Mock).mockReturnValue(SIGNALS_TEMPLATE_VERSION);
  const params = getEsqlRuleParams();
  const mockScheduleNotificationResponseActionsService = jest.fn();
  let licensing: ReturnType<typeof licensingMock.createSetup>;

  let mockedArguments: Parameters<typeof esqlExecutor>[0];

  const sharedParams = getSharedParamsMock({ ruleParams: params });

  beforeEach(() => {
    jest.clearAllMocks();
    licensing = licensingMock.createSetup();
    ruleServices = createPersistenceExecutorOptionsMock();
    ruleServices.scopedClusterClient.asCurrentUser.indices.getMapping.mockResponse({});
    getDataTierFilterMock.mockResolvedValue([]);
    (getMvExpandFields as jest.Mock).mockReturnValue([]);

    mockedArguments = {
      sharedParams,
      services: ruleServices,
      licensing,
      scheduleNotificationResponseActionsService: mockScheduleNotificationResponseActionsService,
      state: {},
    };
  });

  afterEach(() => {
    jest.clearAllMocks();
    jest.restoreAllMocks();
  });

  describe('errors', () => {
    it('should return result with user error equal true when request fails with data verification exception', async () => {
      (
        ruleServices.scopedClusterClient.asCurrentUser.esql.asyncQuery as unknown as jest.Mock
      ).mockRejectedValue(
        new KbnServerError(
          'verification_exception: Found 1 problem\nline 1:45: invalid [test_not_lookup] resolution in lookup mode to an index in [standard] mode',
          400,
          {
            error: {
              root_cause: [
                {
                  type: 'verification_exception',
                  reason:
                    'Found 1 problem\nline 1:45: invalid [test_not_lookup] resolution in lookup mode to an index in [standard] mode',
                },
              ],
              type: 'verification_exception',
              reason:
                'Found 1 problem\nline 1:45: invalid [test_not_lookup] resolution in lookup mode to an index in [standard] mode',
            },
          }
        )
      );

      const result = await esqlExecutor(mockedArguments);

      expect(result).toHaveProperty('userError', true);
      expect(result).toHaveProperty('errors', [
        'verification_exception: Found 1 problem\nline 1:45: invalid [test_not_lookup] resolution in lookup mode to an index in [standard] mode',
      ]);
    });

    it('should return result without user error when request fails with non-categorized error', async () => {
      (
        ruleServices.scopedClusterClient.asCurrentUser.esql.asyncQuery as unknown as jest.Mock
      ).mockRejectedValue(
        new KbnServerError('Unknown Error', 500, {
          error: {
            root_cause: [
              {
                type: 'unknown',
                reason: 'Unknown Error',
              },
            ],
            type: 'unknown',
            reason: 'Unknown Error',
          },
        })
      );

      const result = await esqlExecutor(mockedArguments);

      expect(result).not.toHaveProperty('userError');
      expect(result).toHaveProperty('errors', ['Unknown Error']);
    });

    it.each([
      // Thrown by the Alerting Framework's scoped cluster client when Task Manager cancels the run
      'ES|QL search has been aborted due to cancelled execution',
      // Thrown by performEsqlRequest when it notices the cancellation between two poll requests
      'Rule execution cancelled due to timeout',
      // ES client TimeoutError when the search outlives the rule timeout
      'Request timed out',
    ])(
      'should return result with user error equal true when the search fails with "%s"',
      async (message) => {
        (
          ruleServices.scopedClusterClient.asCurrentUser.esql.asyncQuery as unknown as jest.Mock
        ).mockRejectedValue(new Error(message));

        const result = await esqlExecutor(mockedArguments);

        expect(result).toHaveProperty('userError', true);
        expect(result).toHaveProperty('success', false);
        expect(result).toHaveProperty('errors', [message]);
        expect(sharedParams.ruleExecutionLogger.error).toHaveBeenCalledWith(
          `Error while performing ES|QL search: ${message}`
        );
      }
    );

    it('should return an actionable user error when the response is too large', async () => {
      (
        ruleServices.scopedClusterClient.asCurrentUser.esql.asyncQuery as unknown as jest.Mock
      ).mockRejectedValue(
        new errors.RequestAbortedError(
          'The content length (104864532) is bigger than the maximum allowed string (104857600)'
        )
      );

      const result = await esqlExecutor(mockedArguments);

      expect(result).toHaveProperty('userError', true);
      expect(result.errors).toEqual([
        expect.stringContaining('The ES|QL query returned a response that is too large to process'),
      ]);
    });
  });

  describe('rule state', () => {
    it('should add a warning message when excluded documents exceed 100,000', async () => {
      mockedArguments.state = {
        excludedDocuments: {
          test_index_1: Array.from({ length: 50000 }, (_, i) => ({
            id: `doc${i + 1}`,
            timestamp: `2025-04-28T10:00:00Z`,
          })),
          test_index_2: Array.from({ length: 50001 }, (_, i) => ({
            id: `doc${i + 1}`,
            timestamp: `2025-04-28T10:00:00Z`,
          })),
        },
      };
      mockedArguments.sharedParams.tuple = {
        from: moment('2025-04-28T09:00:00Z'),
        to: moment('2025-04-28T12:00:00Z'),
        maxSignals: 100,
      };

      const result = await esqlExecutor(mockedArguments);

      expect(result.warningMessages).toContain(
        'Excluded documents exceeded the limit of 100000, some alerts might not have been created. Consider reducing the lookback time for the rule.'
      );
      expect(ruleServices.scopedClusterClient.asCurrentUser.esql.asyncQuery).not.toHaveBeenCalled();
    });

    it('should include documents ids from state in ES|QL request', async () => {
      mockedArguments.state = {
        excludedDocuments: {
          test_index_1: [
            { id: 'doc1', timestamp: '2025-04-28T10:00:00Z' },
            { id: 'doc2', timestamp: '2025-04-28T11:00:00Z' },
          ],
        },
      };
      mockedArguments.sharedParams.tuple = {
        from: moment('2025-04-28T09:00:00Z'),
        to: moment('2025-04-28T12:00:00Z'),
        maxSignals: 100,
      };

      await esqlExecutor(mockedArguments);
      const asyncQueryMock = ruleServices.scopedClusterClient.asCurrentUser.esql
        .asyncQuery as unknown as jest.Mock;
      const asyncQueryArgs = asyncQueryMock.mock.calls[0][0];

      expect(asyncQueryArgs).toHaveProperty('filter.bool.must_not.0.bool.filter.0.ids.values', [
        'doc1',
        'doc2',
      ]);
      expect(asyncQueryArgs).toHaveProperty(
        'filter.bool.must_not.0.bool.filter.1.term._index',
        'test_index_1'
      );
    });

    it('should include documents ids from state in ES|QL request when query has mv_expand', async () => {
      mockedArguments.state = {
        excludedDocuments: {
          test_index_1: [
            { id: 'doc1', timestamp: '2025-04-28T10:00:00Z' },
            { id: 'doc2', timestamp: '2025-04-28T11:00:00Z' },
          ],
        },
        lastQuery: params.query,
      };
      (getMvExpandFields as jest.Mock).mockReturnValue(['agent.name']);
      mockedArguments.sharedParams.tuple = {
        from: moment('2025-04-28T09:00:00Z'),
        to: moment('2025-04-28T12:00:00Z'),
        maxSignals: 100,
      };

      await esqlExecutor(mockedArguments);
      const asyncQueryMock = ruleServices.scopedClusterClient.asCurrentUser.esql
        .asyncQuery as unknown as jest.Mock;
      const asyncQueryArgs = asyncQueryMock.mock.calls[0][0];

      expect(asyncQueryArgs).toHaveProperty('filter.bool.must_not.0.bool.filter.0.ids.values', [
        'doc1',
        'doc2',
      ]);
    });

    it('should store lastQuery in returned state when query has mv_expand', async () => {
      (getMvExpandFields as jest.Mock).mockReturnValue(['agent.name']);

      const result = await esqlExecutor(mockedArguments);

      expect(result.state).toHaveProperty('lastQuery', params.query);
    });

    it('should not store lastQuery in returned state when query has no mv_expand', async () => {
      const result = await esqlExecutor(mockedArguments);

      expect(result.state.lastQuery).toBeUndefined();
    });
  });

  const commonAlertFields: CommonAlertFieldsLatest = {
    [ALERT_RULE_PARAMETERS]: {},
    [ALERT_RULE_CATEGORY]: 'ES|QL Rule',
    [ALERT_RULE_CONSUMER]: SERVER_APP_ID,
    [ALERT_RULE_EXECUTION_UUID]: '97e8f53a-4971-4935-bb54-9b8f86930cc7',
    [ALERT_RULE_NAME]: 'rule-name',
    [ALERT_RULE_PRODUCER]: 'siem',
    [ALERT_RULE_REVISION]: 0,
    [ALERT_RULE_TYPE_ID]: 'siem.esqlRule',
    [ALERT_RULE_UUID]: '2e051244-b3c6-4779-a241-e1b4f0beceb9',
    [SPACE_IDS]: ['default'],
    [ALERT_RULE_TAGS]: [],
    [TIMESTAMP]: '2020-04-20T21:27:45+0000',
  };
  const emptySearchResponse: estypes.SearchResponse = {
    took: 0,
    timed_out: false,
    _shards: { total: 1, successful: 1, failed: 0 },
    hits: { hits: [] },
  };

  describe('shard failures', () => {
    it('should add a warning and still create alerts when a non-aggregating query returns partial results', async () => {
      const shardFailure: estypes.EsqlEsqlShardFailure = {
        shard: 0,
        index: 'packetbeat-000001',
        reason: { type: 'script_exception', reason: 'runtime error' },
      };
      const asyncQueryMock = ruleServices.scopedClusterClient.asCurrentUser.esql
        .asyncQuery as unknown as jest.Mock;
      asyncQueryMock.mockResolvedValue({
        id: 'QUERY-ID',
        is_running: false,
        is_partial: true,
        columns: [
          { name: '_id', type: 'keyword' },
          { name: '_source', type: '_source' },
        ],
        values: [['doc-1', { host: { name: 'host-1' } }]],
        _clusters: { details: { '(local)': { failures: [shardFailure] } } },
      });
      ruleServices.scopedClusterClient.asCurrentUser.search.mockResponse(emptySearchResponse);
      ruleServices.alertWithPersistence.mockResolvedValue({
        createdAlerts: [
          {
            _id: 'alert-1',
            _index: '.internal.alerts-security.alerts-default-000001',
            ...commonAlertFields,
          },
        ],
        errors: {},
        alertsWereTruncated: false,
      });

      const result = await esqlExecutor(mockedArguments);

      expect(asyncQueryMock.mock.calls[0][0]).toHaveProperty('allow_partial_results', true);
      expect(result.warningMessages).toEqual([
        `The ES|QL event query was only executed on the available shards. The query failed to run successfully on the following shards: ${JSON.stringify(
          [shardFailure]
        )}`,
      ]);
      expect(result.errors).toEqual([]);
      expect(result.success).toBe(true);
      expect(ruleServices.alertWithPersistence).toHaveBeenCalledTimes(1);
      expect(ruleServices.alertWithPersistence.mock.calls[0][0]).toHaveLength(1);
      expect(result.createdSignalsCount).toBe(1);
    });

    it('should disallow partial results and fail the run for an aggregating query when ES rejects it', async () => {
      mockedArguments.sharedParams = getSharedParamsMock({
        ruleParams: getEsqlRuleParams({ query: 'from auditbeat* | stats count() by host.name' }),
      });
      const asyncQueryMock = ruleServices.scopedClusterClient.asCurrentUser.esql
        .asyncQuery as unknown as jest.Mock;
      asyncQueryMock.mockRejectedValue(
        new Error('Error while performing ES|QL search: script_exception')
      );

      const result = await esqlExecutor(mockedArguments);

      expect(asyncQueryMock.mock.calls[0][0]).toHaveProperty('allow_partial_results', false);
      expect(result.success).toBe(false);
      expect(result.errors).toEqual([expect.stringContaining('script_exception')]);
      expect(result.warningMessages).toEqual([]);
      expect(ruleServices.alertWithPersistence).not.toHaveBeenCalled();
    });
  });

  describe('reserved metadata columns', () => {
    const mockEsqlResult = (
      columns: Array<{ name: string; type: string }>,
      values: Array<Array<string | Record<string, unknown>>>
    ) => {
      (
        ruleServices.scopedClusterClient.asCurrentUser.esql.asyncQuery as unknown as jest.Mock
      ).mockResolvedValue({ id: 'QUERY-ID', is_running: false, columns, values });
      ruleServices.scopedClusterClient.asCurrentUser.search.mockResponse(emptySearchResponse);
      ruleServices.alertWithPersistence.mockResolvedValue({
        createdAlerts: [
          {
            _id: 'alert-1',
            _index: '.internal.alerts-security.alerts-default-000001',
            ...commonAlertFields,
          },
        ],
        errors: {},
        alertsWereTruncated: false,
      });
    };

    it('should not copy reserved metadata columns into the alerts and should add a warning', async () => {
      mockEsqlResult(
        [
          { name: '_id', type: 'keyword' },
          { name: '_source', type: '_source' },
          { name: '_ignored', type: 'keyword' },
          { name: 'host.name', type: 'keyword' },
        ],
        [['doc-1', { host: { name: 'host-1' }, agent: { name: 'agent-1' } }, 'host.name', 'host-1']]
      );

      const result = await esqlExecutor(mockedArguments);

      const [alertDocument] = ruleServices.alertWithPersistence.mock.calls[0][0];
      expect(alertDocument._source).not.toHaveProperty('_source');
      expect(alertDocument._source).not.toHaveProperty('_ignored');
      expect(alertDocument._source).toMatchObject({
        'host.name': 'host-1',
        agent: { name: 'agent-1' },
      });
      expect(result.success).toBe(true);
      expect(result.errors).toEqual([]);
      expect(result.createdSignalsCount).toBe(1);
      expect(result.warningMessages).toEqual([
        expect.stringContaining('metadata column(s) _ignored'),
      ]);
    });

    it('should warn about _source only for an aggregating query, where it is a plain column', async () => {
      mockedArguments.sharedParams = getSharedParamsMock({
        ruleParams: getEsqlRuleParams({
          query: 'from auditbeat* metadata _source | stats count = count(*) by _source',
        }),
      });
      mockEsqlResult(
        [
          { name: 'count', type: 'long' },
          { name: '_source', type: '_source' },
        ],
        [['1', { host: { name: 'host-1' } }]]
      );

      const result = await esqlExecutor(mockedArguments);

      const [alertDocument] = ruleServices.alertWithPersistence.mock.calls[0][0];
      expect(alertDocument._source).not.toHaveProperty('_source');
      expect(result.warningMessages).toEqual([
        expect.stringContaining('metadata column(s) _source'),
      ]);
    });

    it('should not add a warning when the query does not return reserved metadata columns', async () => {
      mockEsqlResult(
        [
          { name: '_id', type: 'keyword' },
          { name: '_source', type: '_source' },
          { name: 'host.name', type: 'keyword' },
        ],
        [['doc-1', { host: { name: 'host-1' } }, 'host-1']]
      );

      const result = await esqlExecutor(mockedArguments);

      expect(result.warningMessages).toEqual([]);
      expect(result.success).toBe(true);
    });

    it('should create one alert per row when the expanded field is a reserved metadata column', async () => {
      mockedArguments.sharedParams = getSharedParamsMock({
        ruleParams: getEsqlRuleParams({
          query: 'from auditbeat* metadata _id, _ignored | mv_expand _ignored',
        }),
      });
      (getMvExpandFields as jest.Mock).mockReturnValue(['_ignored']);
      mockEsqlResult(
        [
          { name: '_id', type: 'keyword' },
          { name: '_ignored', type: 'keyword' },
        ],
        [
          ['doc-1', 'host.name'],
          ['doc-1', 'agent.name'],
        ]
      );

      await esqlExecutor(mockedArguments);

      const alertDocuments = ruleServices.alertWithPersistence.mock.calls[0][0];
      expect(alertDocuments).toHaveLength(2);
      alertDocuments.forEach((alertDocument) =>
        expect(alertDocument._source).not.toHaveProperty('_ignored')
      );
    });

    it('should not store reserved metadata columns in alerts created without suppression for events missing a suppression field', async () => {
      getIsAlertSuppressionActiveMock.mockResolvedValueOnce(true);
      mockedArguments.sharedParams = getSharedParamsMock({
        ruleParams: getEsqlRuleParams({
          alertSuppression: { groupBy: ['host.name'], missingFieldsStrategy: 'doNotSuppress' },
        }),
      });
      mockEsqlResult(
        [
          { name: '_id', type: 'keyword' },
          { name: '_source', type: '_source' },
          { name: '_ignored', type: 'keyword' },
          { name: 'agent.name', type: 'keyword' },
        ],
        [['doc-1', { agent: { name: 'test-1' } }, 'host.name', 'test-1']]
      );

      const result = await esqlExecutor(mockedArguments);

      // only the suppression branch of the executor logs the number of suppressed alerts
      expect(mockedArguments.sharedParams.ruleExecutionLogger.debug).toHaveBeenCalledWith(
        expect.stringContaining('Alerts suppressed')
      );
      const [alertDocument] = ruleServices.alertWithPersistence.mock.calls[0][0];
      expect(alertDocument._source).not.toHaveProperty('_source');
      expect(alertDocument._source).not.toHaveProperty('_ignored');
      expect(alertDocument._source).toMatchObject({ 'agent.name': 'test-1' });
      expect(result.warningMessages).toEqual([
        expect.stringContaining('metadata column(s) _ignored'),
      ]);
    });

    describe('when the search needs more than one iteration', () => {
      const firstPage = {
        id: 'QUERY-ID',
        is_running: false,
        columns: [
          { name: '_id', type: 'keyword' },
          { name: '_source', type: '_source' },
          { name: '_tier', type: 'keyword' },
        ],
        values: [
          ['doc-1', { a: 1 }, 'data_hot'],
          ['doc-2', { a: 2 }, 'data_hot'],
        ],
      };

      beforeEach(() => {
        // a page with maxSignals + 1 rows makes the executor request another one
        mockedArguments.sharedParams = getSharedParamsMock({
          ruleParams: getEsqlRuleParams({ maxSignals: 1 }),
        });
        ruleServices.scopedClusterClient.asCurrentUser.search.mockResponse(emptySearchResponse);
        ruleServices.alertWithPersistence.mockResolvedValue({
          createdAlerts: [],
          errors: {},
          alertsWereTruncated: false,
        });
      });

      it('should add a single warning with the columns removed in all iterations', async () => {
        (ruleServices.scopedClusterClient.asCurrentUser.esql.asyncQuery as unknown as jest.Mock)
          .mockResolvedValueOnce(firstPage)
          .mockResolvedValueOnce({
            id: 'QUERY-ID-2',
            is_running: false,
            columns: [
              { name: '_id', type: 'keyword' },
              { name: '_source', type: '_source' },
              { name: '_ignored', type: 'keyword' },
            ],
            values: [['doc-3', { a: 3 }, 'host.name']],
          });

        const result = await esqlExecutor(mockedArguments);

        expect(result.warningMessages).toEqual([
          expect.stringContaining('metadata column(s) _tier, _ignored'),
        ]);
      });

      it('should keep the warning when a later iteration fails', async () => {
        (ruleServices.scopedClusterClient.asCurrentUser.esql.asyncQuery as unknown as jest.Mock)
          .mockResolvedValueOnce(firstPage)
          .mockRejectedValueOnce(new Error('Error while performing ES|QL search: boom'));

        const result = await esqlExecutor(mockedArguments);

        expect(result.success).toBe(false);
        expect(result.errors).toEqual([expect.stringContaining('boom')]);
        expect(result.warningMessages).toEqual([
          expect.stringContaining('metadata column(s) _tier'),
        ]);
      });
    });
  });

  describe('one-request source documents', () => {
    const mockEsqlResult = (
      columns: Array<{ name: string; type: string }>,
      values: Array<Array<string | number | Record<string, unknown> | null>>
    ) => {
      (
        ruleServices.scopedClusterClient.asCurrentUser.esql.asyncQuery as unknown as jest.Mock
      ).mockResolvedValue({ id: 'QUERY-ID', is_running: false, columns, values });
      ruleServices.alertWithPersistence.mockResolvedValue({
        createdAlerts: [
          {
            _id: 'alert-1',
            _index: '.internal.alerts-security.alerts-default-000001',
            ...commonAlertFields,
          },
        ],
        errors: {},
        alertsWereTruncated: false,
      });
    };
    const sourceColumns = [
      { name: '_id', type: 'keyword' },
      { name: '_index', type: 'keyword' },
      { name: '_version', type: 'long' },
      { name: '_source', type: '_source' },
      { name: 'host.name', type: 'keyword' },
    ];

    it('should build the alert from the _source cell and never search the source documents by id', async () => {
      mockEsqlResult(sourceColumns, [
        [
          'doc-1',
          'logs-1',
          3,
          { host: { name: 'host-1' }, threat: { enrichments: [{ indicator: { type: 'ip' } }] } },
          'host-1',
        ],
      ]);

      const result = await esqlExecutor(mockedArguments);

      expect(ruleServices.scopedClusterClient.asCurrentUser.search).not.toHaveBeenCalled();
      expect(ruleServices.scopedClusterClient.asCurrentUser.esql.asyncQuery).toHaveBeenCalledTimes(
        1
      );
      const [alertDocument] = ruleServices.alertWithPersistence.mock.calls[0][0];
      expect(alertDocument._source).toMatchObject({
        'host.name': 'host-1',
        threat: { enrichments: [{ indicator: { type: 'ip' } }] },
      });
      expect(alertDocument._source).not.toHaveProperty('_source');
      expect(alertDocument._source).toHaveProperty(
        ['kibana.alert.ancestors'],
        [expect.objectContaining({ id: 'doc-1', index: 'logs-1', type: 'event', depth: 0 })]
      );
      expect(result.warningMessages).toEqual([]);
    });

    it('should request METADATA _id, _index, _version, _source and widen KEEP with the runtime and alias fields', async () => {
      ruleServices.scopedClusterClient.asCurrentUser.indices.getMapping.mockResponse({
        'logs-1': {
          mappings: {
            runtime: { 'host.hostname_upper': { type: 'keyword' } },
            properties: { user: { properties: { account: { type: 'alias', path: 'user.name' } } } },
          },
        },
      });
      mockedArguments.sharedParams = getSharedParamsMock({
        ruleParams: getEsqlRuleParams({ query: 'from logs-1 | keep host.name', maxSignals: 100 }),
      });
      mockEsqlResult(
        [
          ...sourceColumns,
          { name: 'host.hostname_upper', type: 'keyword' },
          { name: 'user.account', type: 'keyword' },
        ],
        [
          [
            'doc-1',
            'logs-1',
            1,
            { host: { name: 'host-1' }, user: { name: 'u' } },
            'host-1',
            'HOST-1',
            'u',
          ],
        ]
      );

      await esqlExecutor(mockedArguments);

      expect(
        ruleServices.scopedClusterClient.asCurrentUser.indices.getMapping
      ).toHaveBeenCalledWith(
        expect.objectContaining({
          index: ['logs-1'],
          filter_path: ['*.mappings.runtime', '**.path'],
        })
      );
      const asyncQueryMock = ruleServices.scopedClusterClient.asCurrentUser.esql
        .asyncQuery as unknown as jest.Mock;
      expect(asyncQueryMock.mock.calls[0][0].query).toBe(
        'FROM logs-1 METADATA _id, _index, _version, _source | KEEP host.name, _id, _index, _version, _source, `host.hostname_upper`, `user.account` | limit 101'
      );
      // runtime and alias values merge into the alert as nested objects, like the fields API did
      const [alertDocument] = ruleServices.alertWithPersistence.mock.calls[0][0];
      expect(alertDocument._source).toMatchObject({
        'host.name': 'host-1',
        host: { hostname_upper: 'HOST-1' },
        user: { name: 'u', account: 'u' },
      });
    });

    it('should warn once, naming the index, when rows come without _id or _source', async () => {
      mockEsqlResult(sourceColumns, [
        ['doc-1', 'logs-nosource', 1, null, 'host-1'],
        [null, 'logs-noid', 1, { host: { name: 'host-2' } }, 'host-2'],
        ['doc-3', 'logs-ok', 1, { host: { name: 'host-3' } }, 'host-3'],
      ]);

      const result = await esqlExecutor(mockedArguments);

      expect(result.success).toBe(true);
      expect(result.warningMessages).toEqual([
        expect.stringContaining(
          'without the _id or _source metadata value from: logs-nosource, logs-noid'
        ),
      ]);
      const alertDocuments = ruleServices.alertWithPersistence.mock.calls[0][0];
      expect(alertDocuments).toHaveLength(3);
      expect(alertDocuments[0]._source).toMatchObject({ 'host.name': 'host-1' });
    });

    it('should warn and still create alerts when the mapping cannot be read', async () => {
      ruleServices.scopedClusterClient.asCurrentUser.indices.getMapping.mockRejectedValue(
        new Error('no such index [logs-1]')
      );
      mockEsqlResult(sourceColumns, [
        ['doc-1', 'logs-1', 1, { host: { name: 'host-1' } }, 'host-1'],
      ]);

      const result = await esqlExecutor(mockedArguments);

      expect(result.success).toBe(true);
      expect(result.createdSignalsCount).toBe(1);
      expect(result.warningMessages).toEqual([
        expect.stringContaining(
          'Failed to read the runtime and alias fields of auditbeat*: no such index [logs-1]'
        ),
      ]);
    });

    it('should not read the mapping for an aggregating query', async () => {
      mockedArguments.sharedParams = getSharedParamsMock({
        ruleParams: getEsqlRuleParams({ query: 'from auditbeat* | stats count() by host.name' }),
      });
      mockEsqlResult(
        [
          { name: 'count()', type: 'long' },
          { name: 'host.name', type: 'keyword' },
        ],
        [[1, 'host-1']]
      );

      await esqlExecutor(mockedArguments);

      expect(
        ruleServices.scopedClusterClient.asCurrentUser.indices.getMapping
      ).not.toHaveBeenCalled();
    });

    it('should exclude the documents of a page from the next request using the row metadata', async () => {
      mockedArguments.sharedParams = getSharedParamsMock({
        ruleParams: getEsqlRuleParams({ maxSignals: 1 }),
      });
      (ruleServices.scopedClusterClient.asCurrentUser.esql.asyncQuery as unknown as jest.Mock)
        .mockResolvedValueOnce({
          id: 'QUERY-ID',
          is_running: false,
          columns: [...sourceColumns, { name: '@timestamp', type: 'date' }],
          values: [
            [
              'doc-1',
              'logs-1',
              1,
              { host: { name: 'host-1' } },
              'host-1',
              '2025-04-28T10:00:00.000Z',
            ],
            [
              'doc-2',
              'logs-1',
              1,
              { host: { name: 'host-2' } },
              'host-2',
              '2025-04-28T10:01:00.000Z',
            ],
          ],
        })
        .mockResolvedValueOnce({ id: 'QUERY-ID-2', is_running: false, columns: [], values: [] });
      ruleServices.alertWithPersistence.mockResolvedValue({
        createdAlerts: [],
        errors: {},
        alertsWereTruncated: false,
      });

      const result = await esqlExecutor(mockedArguments);

      const asyncQueryMock = ruleServices.scopedClusterClient.asCurrentUser.esql
        .asyncQuery as unknown as jest.Mock;
      expect(asyncQueryMock).toHaveBeenCalledTimes(2);
      expect(asyncQueryMock.mock.calls[1][0]).toHaveProperty(
        'filter.bool.must_not.0.bool.filter.0.ids.values',
        ['doc-1']
      );
      expect(result.state.excludedDocuments).toEqual({
        'logs-1': [{ id: 'doc-1', timestamp: '2025-04-28T10:00:00.000Z' }],
      });
      expect(ruleServices.scopedClusterClient.asCurrentUser.search).not.toHaveBeenCalled();
    });
  });

  it('should handle scheduleNotificationResponseActionsService call', async () => {
    (
      ruleServices.scopedClusterClient.asCurrentUser.esql.asyncQuery as unknown as jest.Mock
    ).mockResolvedValue({
      id: 'QUERY-ID',
      is_running: false,
      columns: [],
      values: [],
    });

    const result = await esqlExecutor(mockedArguments);

    expect(mockScheduleNotificationResponseActionsService).toHaveBeenCalledWith({
      signals: result.createdSignals,
      signalsCount: result.createdSignalsCount,
      responseActions: params.responseActions,
    });
  });
});

describe('esql rule type gap notice', () => {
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
    alerting.registerType(securityRuleTypeWrapper(createEsqlAlertType()));
    services.scopedClusterClient.asCurrentUser.search.mockResolvedValue({
      hits: { hits: [], total: { relation: 'eq', value: 0 } },
      took: 0,
      timed_out: false,
      _shards: { failed: 0, skipped: 0, successful: 1, total: 1 },
    });
    services.scopedClusterClient.asCurrentUser.esql.asyncQuery.mockResolvedValue({
      id: 'esql-query-id',
      is_running: false,
      columns: [],
      values: [],
    });
  });

  it('logs the gap notice as a warning so the run is a partial failure, not a failed execution', async () => {
    await executor({
      params: getEsqlRuleParams(),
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
