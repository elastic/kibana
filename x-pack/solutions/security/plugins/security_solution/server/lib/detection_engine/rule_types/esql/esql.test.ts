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
import { of } from 'rxjs';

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
import { licenseMock } from '@kbn/licensing-plugin/common/licensing.mock';
import { getIndexVersion } from '../../routes/index/get_index_version';
import { SIGNALS_TEMPLATE_VERSION } from '../../routes/index/get_signals_template';
import { getEsqlRuleParams } from '../../rule_schema/mocks';
import { esqlExecutor } from './esql';
import { getDataTierFilter } from '../utils/get_data_tier_filter';
import { getIsAlertSuppressionActive } from '../utils/get_is_alert_suppression_active';
import { bulkCreateSuppressedAlertsInMemory } from '../utils/bulk_create_suppressed_alerts_in_memory';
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
import type { EntriesArray } from '@kbn/securitysolution-io-ts-list-types';
import { getExceptionListItemSchemaMock } from '@kbn/lists-plugin/common/schemas/response/exception_list_item_schema.mock';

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
jest.mock('../utils/bulk_create_suppressed_alerts_in_memory', () => ({
  bulkCreateSuppressedAlertsInMemory: jest.fn(),
}));
jest.mock('./fetch_source_documents', () => ({ fetchSourceDocuments: jest.fn() }));
// the mocks run the real implementations, except in the tests that set their results
const actualBulkCreateSuppressedAlertsInMemory = jest.requireActual(
  '../utils/bulk_create_suppressed_alerts_in_memory'
).bulkCreateSuppressedAlertsInMemory;
const actualFetchSourceDocuments = jest.requireActual(
  './fetch_source_documents'
).fetchSourceDocuments;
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
    (bulkCreateSuppressedAlertsInMemory as jest.Mock).mockImplementation(
      actualBulkCreateSuppressedAlertsInMemory
    );
    jest
      .requireMock('./fetch_source_documents')
      .fetchSourceDocuments.mockImplementation(actualFetchSourceDocuments);
    licensing = licensingMock.createSetup();
    ruleServices = createPersistenceExecutorOptionsMock();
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
        columns: [{ name: '_id', type: 'keyword' }],
        values: [['doc-1']],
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
    const mockEsqlResult = (columns: Array<{ name: string; type: string }>, values: string[][]) => {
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
        [['doc-1', '{"host":{"name":"host-1"}}', 'host.name', 'host-1']]
      );

      const result = await esqlExecutor(mockedArguments);

      const [alertDocument] = ruleServices.alertWithPersistence.mock.calls[0][0];
      expect(alertDocument._source).not.toHaveProperty('_source');
      expect(alertDocument._source).not.toHaveProperty('_ignored');
      expect(alertDocument._source).toMatchObject({ 'host.name': 'host-1' });
      expect(result.success).toBe(true);
      expect(result.errors).toEqual([]);
      expect(result.createdSignalsCount).toBe(1);
      expect(result.warningMessages).toEqual([
        expect.stringContaining('metadata column(s) _source, _ignored'),
      ]);
    });

    it('should not add a warning when the query does not return reserved metadata columns', async () => {
      mockEsqlResult(
        [
          { name: '_id', type: 'keyword' },
          { name: 'host.name', type: 'keyword' },
        ],
        [['doc-1', 'host-1']]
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
          { name: 'agent.name', type: 'keyword' },
        ],
        [['doc-1', '{"agent":{"name":"test-1"}}', 'test-1']]
      );

      const result = await esqlExecutor(mockedArguments);

      // only the suppression branch of the executor logs the number of suppressed alerts
      expect(mockedArguments.sharedParams.ruleExecutionLogger.debug).toHaveBeenCalledWith(
        expect.stringContaining('Alerts suppressed')
      );
      const [alertDocument] = ruleServices.alertWithPersistence.mock.calls[0][0];
      expect(alertDocument._source).not.toHaveProperty('_source');
      expect(alertDocument._source).toMatchObject({ 'agent.name': 'test-1' });
      expect(result.warningMessages).toEqual([
        expect.stringContaining('metadata column(s) _source'),
      ]);
    });

    describe('when the search needs more than one iteration', () => {
      const firstPage = {
        id: 'QUERY-ID',
        is_running: false,
        columns: [
          { name: '_id', type: 'keyword' },
          { name: '_source', type: '_source' },
        ],
        values: [
          ['doc-1', '{"a":1}'],
          ['doc-2', '{"a":2}'],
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
              { name: '_ignored', type: 'keyword' },
            ],
            values: [['doc-3', 'host.name']],
          });

        const result = await esqlExecutor(mockedArguments);

        expect(result.warningMessages).toEqual([
          expect.stringContaining('metadata column(s) _source, _ignored'),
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
          expect.stringContaining('metadata column(s) _source'),
        ]);
      });
    });
  });

  describe('exceptions at the end of the query', () => {
    const columnItem = (id: string, field: string, value: string) => ({
      ...getExceptionListItemSchemaMock({
        item_id: id,
        name: id,
        entries: [{ field, operator: 'included', type: 'match', value }] as EntriesArray,
      }),
      applies_to: 'rule_result_fields' as const,
    });
    const computedItem = columnItem('computed', 'risk', 'low');

    const asyncQueryMock = () =>
      ruleServices.scopedClusterClient.asCurrentUser.esql.asyncQuery as unknown as jest.Mock;
    const probeMock = () =>
      ruleServices.scopedClusterClient.asCurrentUser.esql.query as unknown as jest.Mock;

    beforeEach(() => {
      probeMock().mockResolvedValue({
        columns: [{ name: 'risk', type: 'keyword' }],
        values: [],
      });
    });

    const withExceptions = () => {
      mockedArguments.sharedParams = {
        ...sharedParams,
        outputColumnExceptionItems: [computedItem],
      };
    };

    it('appends the exceptions on the output columns to the query, before the limit', async () => {
      withExceptions();

      await esqlExecutor(mockedArguments);

      expect(asyncQueryMock().mock.calls[0][0].query).toMatch(
        /\n\| WHERE NOT \(MV_CONTAINS\(risk, "low"\)\) \| limit \d+$/
      );
    });

    it('appends the exceptions as several WHERE stages, before the limit, when one stage would pass 500 left parentheses', async () => {
      mockedArguments.sharedParams = {
        ...sharedParams,
        outputColumnExceptionItems: Array.from({ length: 200 }, (_, i) =>
          columnItem(`item-${i}`, 'risk', `value-${i}`)
        ),
      };

      await esqlExecutor(mockedArguments);

      const { query } = asyncQueryMock().mock.calls[0][0];
      expect(query.match(/\n\| WHERE /g)).toHaveLength(2);
      expect(query).toMatch(/\n\| WHERE \(NOT \(MV_CONTAINS\(risk, "value-0"\)\)\) AND /);
      expect(query).toMatch(/"value-199"\)\)\) \| limit \d+$/);
    });

    it('does not read the fields of the source indices, because the items say what they apply to', async () => {
      withExceptions();

      await esqlExecutor(mockedArguments);

      expect(ruleServices.scopedClusterClient.asCurrentUser.fieldCaps).not.toHaveBeenCalled();
    });

    describe('with alert suppression', () => {
      const alertSuppression = {
        groupBy: ['host.name'],
        missingFieldsStrategy: 'suppress' as const,
      };
      const rows = [
        ['id-1', 'web-1', 'high'],
        ['id-2', 'web-1', 'high'],
        ['id-3', 'web-2', 'high'],
      ];

      beforeEach(async () => {
        const { fetchSourceDocuments } = jest.requireMock('./fetch_source_documents');
        fetchSourceDocuments.mockResolvedValue({});
        (bulkCreateSuppressedAlertsInMemory as jest.Mock).mockResolvedValue({
          createdItemsCount: 2,
          suppressedItemsCount: 1,
          alertsWereTruncated: false,
        });
        // the rows that Elasticsearch returns are the rows that no exception excluded
        asyncQueryMock().mockResolvedValue({
          id: 'QUERY-ID',
          is_running: false,
          columns: [
            { name: '_id', type: 'keyword' },
            { name: 'host.name', type: 'keyword' },
            { name: 'risk', type: 'keyword' },
          ],
          values: rows,
        });
        mockedArguments.licensing = {
          ...licensing,
          license$: of(
            licenseMock.createLicense({ license: { type: 'platinum', mode: 'platinum' } })
          ),
        };
      });

      const withSuppression = () => {
        withExceptions();
        getIsAlertSuppressionActiveMock.mockResolvedValue(true);
        mockedArguments.sharedParams = {
          ...mockedArguments.sharedParams,
          completeRule: {
            ...sharedParams.completeRule,
            ruleParams: { ...params, alertSuppression },
          },
        };
      };

      it('applies the exceptions at the end of the query and gives the suppression the rows that remain', async () => {
        withSuppression();

        const result = await esqlExecutor(mockedArguments);

        expect(result.success).toBe(true);
        expect(asyncQueryMock().mock.calls[0][0].query).toMatch(
          /\n\| WHERE NOT \(MV_CONTAINS\(risk, "low"\)\) \| limit \d+$/
        );
        expect(bulkCreateSuppressedAlertsInMemory).toHaveBeenCalledTimes(1);
        const { enrichedEvents, alertSuppression: suppression } = (
          bulkCreateSuppressedAlertsInMemory as jest.Mock
        ).mock.calls[0][0];
        expect(suppression).toEqual(alertSuppression);
        expect(enrichedEvents.map(({ _id }: { _id: string }) => _id)).toEqual([
          'id-1',
          'id-2',
          'id-3',
        ]);
      });

      it('fails the rule before the query runs when an exception has a value that cannot be written, as it does without suppression', async () => {
        withSuppression();
        mockedArguments.sharedParams = {
          ...mockedArguments.sharedParams,
          outputColumnExceptionItems: [columnItem('computed', 'risk', 'low')],
        };
        probeMock().mockResolvedValue({ columns: [{ name: 'risk', type: 'integer' }], values: [] });

        const result = await esqlExecutor(mockedArguments);

        expect(result.success).toBe(false);
        expect(result.userError).toBe(true);
        expect(asyncQueryMock()).not.toHaveBeenCalled();
        expect(bulkCreateSuppressedAlertsInMemory).not.toHaveBeenCalled();
      });
    });

    describe('expiry', () => {
      // The execution started at 10:03 and its time range ends at 09:58 (a rule with `to: now-5m`, or a manual run)
      const startedAt = new Date('2026-10-14T10:03:00.000Z');
      const itemExpiringAt = (id: string, field: string, expireTime: string) => ({
        ...columnItem(id, field, 'low'),
        expire_time: expireTime,
      });

      const run = (items: Array<ReturnType<typeof itemExpiringAt>>) => {
        mockedArguments.sharedParams = {
          ...sharedParams,
          tuple: { ...sharedParams.tuple, to: moment('2026-10-14T09:58:00.000Z') },
          startedAt,
          outputColumnExceptionItems: items,
        };
        return esqlExecutor(mockedArguments);
      };

      it('drops an item that expired before the execution started, although it expires after the end of the time range', async () => {
        await run([itemExpiringAt('computed', 'risk', '2026-10-14T10:00:00.000Z')]);

        expect(asyncQueryMock().mock.calls[0][0].query).not.toContain('WHERE NOT');
      });

      it('applies an item that expires after the execution started', async () => {
        await run([itemExpiringAt('computed', 'risk', '2026-10-14T10:05:00.000Z')]);

        expect(asyncQueryMock().mock.calls[0][0].query).toContain('WHERE NOT');
      });
    });

    it('fails the rule, without running the query, when the output columns cannot be read', async () => {
      withExceptions();
      probeMock().mockRejectedValue(new Error('no access'));

      const result = await esqlExecutor(mockedArguments);

      expect(result.success).toBe(false);
      expect(result.errors).toEqual([
        'The rule did not run because the output columns of its query could not be read to apply its exceptions on them: no access',
      ]);
      expect(result.userError).toBeUndefined();
      expect(result.createdSignalsCount).toBe(0);
      expect(asyncQueryMock()).not.toHaveBeenCalled();
    });

    it('keeps the user error classification of the failed request', async () => {
      withExceptions();
      probeMock().mockRejectedValue(
        new Error('security_exception: action [indices:data/read/field_caps] is unauthorized')
      );

      const result = await esqlExecutor(mockedArguments);

      expect(result.success).toBe(false);
      expect(result.userError).toBe(true);
    });

    it('warns on the rule when an item is skipped, left out or excludes every row', async () => {
      const item = (id: string, entries: EntriesArray) => ({
        ...getExceptionListItemSchemaMock({ item_id: id, name: id, entries }),
        applies_to: 'rule_result_fields' as const,
      });
      mockedArguments.sharedParams = {
        ...sharedParams,
        outputColumnExceptionItems: [
          item('never', [
            { field: 'ghost.field', operator: 'included', type: 'match', value: 'x' },
          ] as EntriesArray),
          item('everything', [
            { field: 'ghost.field', operator: 'excluded', type: 'match', value: 'x' },
          ] as EntriesArray),
          item('partial', [
            { field: 'risk', operator: 'included', type: 'match', value: 'low' },
            { field: 'ghost.field', operator: 'excluded', type: 'match', value: 'x' },
          ] as EntriesArray),
        ],
      };

      asyncQueryMock().mockResolvedValue({
        id: 'QUERY-ID',
        is_running: false,
        columns: [{ name: 'risk', type: 'keyword' }],
        values: [],
      });

      const result = await esqlExecutor(mockedArguments);

      expect(result.success).toBe(true);
      expect(result.warningMessages).toEqual([
        expect.stringContaining('The rule skipped these exception items.'),
        expect.stringContaining('The rule creates no alerts because these exception items exclude'),
        expect.stringContaining('The rule left out conditions of these exception items.'),
      ]);
      expect(result.warningMessages[0]).toContain('- "never" (Item ID: never, List ID:');
      expect(asyncQueryMock()).toHaveBeenCalled();
      expect(asyncQueryMock().mock.calls[0][0].query).toContain(
        '| WHERE (false) AND (NOT (MV_CONTAINS(risk, "low")))'
      );
    });

    it('fails the rule as a user error, without running the query, when a value cannot be written for the type that the query outputs for its column', async () => {
      probeMock().mockResolvedValue({ columns: [{ name: 'risk', type: 'long' }], values: [] });
      withExceptions();

      const result = await esqlExecutor(mockedArguments);

      expect(result.success).toBe(false);
      expect(result.userError).toBe(true);
      expect(result.errors).toEqual([
        expect.stringContaining(
          `- "computed" (Item ID: computed, List ID: ${computedItem.list_id}):\n  risk is "low": the column is long. "low" is not a valid long value.`
        ),
      ]);
      expect(result.createdSignalsCount).toBe(0);
      expect(asyncQueryMock()).not.toHaveBeenCalled();
    });

    it('traces the whole request when no exception was added to the query', async () => {
      mockedArguments.sharedParams = { ...sharedParams, outputColumnExceptionItems: [] };

      await esqlExecutor(mockedArguments);

      const trace = (sharedParams.ruleExecutionLogger.trace as jest.Mock).mock.calls
        .map(([message]) => message as string)
        .find((message) => message.startsWith('ES|QL query to execute'));
      expect(trace).toMatch(/^ES\|QL query to execute\n\{"query":/);
    });

    it('sends the data tier filter and the exception filter with the probe, as the real request does', async () => {
      getDataTierFilterMock.mockResolvedValue([
        { meta: { negate: true }, query: { terms: { _tier: ['data_cold'] } } },
      ]);
      mockedArguments.sharedParams = {
        ...sharedParams,
        exceptionFilter: {
          meta: { alias: null, disabled: false, negate: true },
          query: { bool: { should: [{ match_phrase: { 'host.name': 'marker-value' } }] } },
        },
        outputColumnExceptionItems: [computedItem],
      };

      await esqlExecutor(mockedArguments);

      const [{ filter }] = probeMock().mock.calls[0];
      expect(JSON.stringify(filter)).toContain('data_cold');
      expect(JSON.stringify(filter)).toContain('marker-value');
    });

    it('traces the whole request, with the final query in it, when exceptions are applied at the end of the query', async () => {
      withExceptions();

      await esqlExecutor(mockedArguments);

      const trace = (sharedParams.ruleExecutionLogger.trace as jest.Mock).mock.calls
        .map(([message]) => message as string)
        .find((message) => message.startsWith('ES|QL query to execute'));
      const request = JSON.parse(trace?.replace(/^ES\|QL query to execute\n/, '') ?? '');
      expect(request.query).toMatch(/\n\| WHERE NOT \(MV_CONTAINS\(risk, "low"\)\)/);
      expect(request).toHaveProperty('filter');
    });

    it('sends the filter of the request with the probe of the output columns', async () => {
      withExceptions();

      await esqlExecutor(mockedArguments);

      expect(ruleServices.scopedClusterClient.asCurrentUser.esql.query).toHaveBeenCalledWith({
        query: expect.stringMatching(/\n\| LIMIT 0$/),
        filter: {
          bool: {
            filter: expect.arrayContaining([expect.objectContaining({ range: expect.anything() })]),
          },
        },
      });
    });

    it.each([
      ['has no exceptions on the output columns', []],
      [
        'has only an expired exception on the output columns',
        [{ ...columnItem('expired', 'risk', 'low'), expire_time: '2020-01-01T00:00:00.000Z' }],
      ],
    ])('does not read the output columns when the rule %s', async (_, items) => {
      mockedArguments.sharedParams = { ...sharedParams, outputColumnExceptionItems: items };

      await esqlExecutor(mockedArguments);

      expect(probeMock()).not.toHaveBeenCalled();
      expect(asyncQueryMock().mock.calls[0][0].query).not.toContain('WHERE NOT');
    });

    it('fails the rule as a user error, without running the query, when an exception has a value that cannot be written for its column', async () => {
      probeMock().mockResolvedValue({ columns: [{ name: 'src_ip', type: 'ip' }], values: [] });
      mockedArguments.sharedParams = {
        ...sharedParams,
        outputColumnExceptionItems: [columnItem('bogus-ip', 'src_ip', 'bogus')],
      };

      const result = await esqlExecutor(mockedArguments);

      expect(result.success).toBe(false);
      expect(result.userError).toBe(true);
      expect(result.errors).toEqual([
        expect.stringMatching(
          /^Cannot apply the following exception items:\n\n- "bogus-ip" \(Item ID: bogus-ip, List ID: [^)]*\):\n {2}src_ip is "bogus": the column is ip\. "bogus" is not a valid ip value\./
        ),
      ]);
      expect(result.createdSignalsCount).toBe(0);
      expect(asyncQueryMock()).not.toHaveBeenCalled();
    });

    it('explains that the exceptions count when Elasticsearch rejects the query for having too many clauses', async () => {
      withExceptions();
      asyncQueryMock().mockRejectedValue(
        new Error(
          'failed to create query: Query contains too many nested clauses; maxClauseCount is set to 4468'
        )
      );

      const result = await esqlExecutor(mockedArguments);

      expect(result.success).toBe(false);
      expect(result.userError).toBe(true);
      expect(result.errors).toEqual([
        expect.stringContaining(
          'Elasticsearch rejected the query for having too many clauses (failed to create query: Query contains too many nested clauses; maxClauseCount is set to 4468). The WHERE expressions of the rule query and the exceptions on the output columns are counted together.'
        ),
      ]);
    });

    it.each([
      [
        'binary operators',
        'line 1:1: ES|QL statement exceeded the maximum number of binary operators allowed between commas or pipes (1000), set by the [esql.query.max_binary_operators_per_expression] cluster setting',
        'Set [esql.query.max_binary_operators_per_expression] to at least 1000, or remove comparisons in your rule query or exception items.',
      ],
      [
        'left parentheses',
        'line 1:1: ES|QL statement exceeded the maximum number of left parentheses allowed in an expression (500), which is half of the [esql.query.max_parentheses_count] cluster setting',
        'Set [esql.query.max_parentheses_count] to at least 1000, or remove comparisons in your rule query or exception items.',
      ],
    ])(
      'fails the rule as a user error, and says that the exceptions share the limit, when the parser of Elasticsearch rejects the query for its %s',
      async (_limit, elasticsearchError, expectedSetting) => {
        withExceptions();
        asyncQueryMock().mockRejectedValue(new Error(elasticsearchError));

        const result = await esqlExecutor(mockedArguments);

        expect(result.success).toBe(false);
        expect(result.userError).toBe(true);
        expect(result.errors).toEqual([
          expect.stringContaining(
            `The rule did not run: Elasticsearch rejected the query for passing a parser limit (${elasticsearchError.replace(
              'line 1:1: ',
              ''
            )}).`
          ),
        ]);
        expect(result.errors[0]).toContain(expectedSetting);
      }
    );

    it('leaves the error of Elasticsearch as it is when no exception was added to the query', async () => {
      mockedArguments.sharedParams = { ...sharedParams, outputColumnExceptionItems: [] };
      asyncQueryMock().mockRejectedValue(
        new Error('failed to create query: Query contains too many nested clauses')
      );

      const result = await esqlExecutor(mockedArguments);

      expect(result.errors).toEqual([
        'failed to create query: Query contains too many nested clauses',
      ]);
      expect(result.userError).not.toBe(true);
    });

    it('fails the rule as a user error, without running the query, and names the limit when the exceptions do not fit in the query', async () => {
      const heavy = (id: string) => ({
        ...getExceptionListItemSchemaMock({
          item_id: id,
          name: id,
          entries: [
            {
              field: 'risk',
              operator: 'included',
              type: 'match_any',
              value: Array.from({ length: 5 }, (_, i) => `v${i}`),
            },
            ...Array.from({ length: 205 }, (_, i) => ({
              field: 'risk',
              operator: 'included',
              type: 'match',
              value: `w${i}`,
            })),
          ] as EntriesArray,
        }),
        applies_to: 'rule_result_fields' as const,
      });
      mockedArguments.sharedParams = {
        ...sharedParams,
        outputColumnExceptionItems: [heavy('too-many-comparisons')],
      };

      const result = await esqlExecutor(mockedArguments);

      expect(result.success).toBe(false);
      expect(result.userError).toBe(true);
      expect(result.errors).toEqual([
        expect.stringContaining(
          'The rule did not run because its exceptions do not fit in the query: the exceptions on the columns of the query need 206 comparisons, and at most 200 are allowed'
        ),
      ]);
      expect(asyncQueryMock()).not.toHaveBeenCalled();
    });

    describe('when a cluster does not know a function of the exceptions', () => {
      const unknownMvContains = {
        shard: -1,
        index: null,
        reason: {
          type: 'illegal_argument_exception',
          reason:
            'Unknown NamedWriteable [org.elasticsearch.xpack.esql.core.expression.Expression][MvContains]',
        },
      };
      const unknownMvLike = {
        ...unknownMvContains,
        reason: {
          ...unknownMvContains.reason,
          reason: unknownMvContains.reason.reason.replace('MvContains', 'MvLike'),
        },
      };

      const respondWithClusterFailures = (failures: unknown[]) =>
        asyncQueryMock().mockResolvedValue({
          id: 'QUERY-ID',
          is_running: false,
          is_partial: true,
          columns: [{ name: '_id', type: 'keyword' }],
          values: [],
          _clusters: { details: { remote: { status: 'skipped', failures } } },
        });

      const withQuery = (query: string) => {
        withExceptions();
        mockedArguments.sharedParams = {
          ...mockedArguments.sharedParams,
          completeRule: {
            ...sharedParams.completeRule,
            ruleParams: { ...params, query },
          },
        };
      };

      it('warns with the exception items that need the function, and not with the generic message', async () => {
        withExceptions();
        respondWithClusterFailures([unknownMvContains]);

        const result = await esqlExecutor(mockedArguments);

        expect(result.success).toBe(true);
        expect(result.warningMessages).toEqual([
          [
            'The rule skipped the cluster "remote". It does not support functions that Kibana needs for these exceptions on computed columns:',
            '',
            `- "computed" (Item ID: computed, List ID: ${computedItem.list_id}):`,
            '  risk is "low": needs MV_CONTAINS.',
            '',
            'Upgrade the cluster, or remove or change these exceptions.',
          ].join('\n'),
        ]);
      });

      it('adds the generic warning too for the failure that the exceptions do not cause, when the rule query calls that function', async () => {
        withQuery('FROM logs-*,remote:logs-* METADATA _id | WHERE MV_LIKE(name, "a*")');
        respondWithClusterFailures([unknownMvLike, unknownMvContains]);

        const result = await esqlExecutor(mockedArguments);

        expect(result.warningMessages).toEqual([
          expect.stringContaining('risk is "low": needs MV_CONTAINS.'),
          expect.stringContaining(
            'The ES|QL event query was only executed on the available shards'
          ),
        ]);
        expect(result.warningMessages[1]).toContain('MvLike');
        expect(result.warningMessages[1]).not.toContain('MvContains');
      });

      it('does not blame the exceptions for a function that only the rule query calls', async () => {
        withQuery('FROM logs-*,remote:logs-* METADATA _id | WHERE MV_LIKE(name, "a*")');
        respondWithClusterFailures([unknownMvLike]);

        const result = await esqlExecutor(mockedArguments);

        expect(result.warningMessages).toEqual([
          expect.stringContaining(
            'The ES|QL event query was only executed on the available shards'
          ),
        ]);
      });

      it('adds only the generic warning when the rule has no exceptions at the end of the query', async () => {
        mockedArguments.sharedParams = { ...sharedParams, outputColumnExceptionItems: [] };
        respondWithClusterFailures([unknownMvContains]);

        const result = await esqlExecutor(mockedArguments);

        expect(result.warningMessages).toEqual([
          expect.stringContaining(
            'The ES|QL event query was only executed on the available shards'
          ),
        ]);
      });

      it('adds only the generic warning for an aggregating rule, whose stages at the end run on the coordinator', async () => {
        withQuery('FROM logs-*,remote:logs-* | STATS c = COUNT(*) BY risk');
        respondWithClusterFailures([unknownMvContains]);

        const result = await esqlExecutor(mockedArguments);

        expect(result.warningMessages).toEqual([
          expect.stringContaining(
            'The ES|QL event query was only executed on the available shards'
          ),
        ]);
      });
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
