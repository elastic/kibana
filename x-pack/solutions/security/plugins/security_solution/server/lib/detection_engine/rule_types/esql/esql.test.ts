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
  const mockSourceDocumentsFound = () =>
    ruleServices.scopedClusterClient.asCurrentUser.search.mockImplementation(async (request) => {
      const { query } = request as { query: { bool: { filter: [{ ids: { values: string[] } }] } } };
      return {
        ...emptySearchResponse,
        hits: {
          hits: [...new Set(query.bool.filter[0].ids.values)].map((_id) => ({
            _id,
            _index: 'test-index',
            _source: {},
          })),
        },
      };
    });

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
      mockSourceDocumentsFound();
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

  describe('missing source documents', () => {
    const asyncQueryMock = () =>
      ruleServices.scopedClusterClient.asCurrentUser.esql.asyncQuery as unknown as jest.Mock;
    const esqlPage = (ids: string[]) => ({
      id: 'QUERY-ID',
      is_running: false,
      columns: [
        { name: '_id', type: 'keyword' },
        { name: '_index', type: 'keyword' },
      ],
      values: ids.map((id) => [id, 'test-index']),
    });
    const sourceSearchResponse = (
      ids: string[],
      extra: Partial<estypes.SearchResponse> = {}
    ): estypes.SearchResponse => ({
      ...emptySearchResponse,
      hits: {
        hits: ids.map((id) => ({ _id: id, _index: 'test-index', _source: { host: { name: id } } })),
      },
      ...extra,
    });

    beforeEach(() => {
      ruleServices.alertWithPersistence.mockImplementation(async (alerts) => ({
        createdAlerts: alerts.map(({ _id }) => ({
          _id,
          _index: '.internal.alerts-security.alerts-default-000001',
          ...commonAlertFields,
        })),
        errors: {},
        alertsWereTruncated: false,
      }));
    });

    it('should create the alert from the ES|QL columns and add a warning when the source document is not found', async () => {
      asyncQueryMock().mockResolvedValue(esqlPage(['doc-1', 'doc-2']));
      ruleServices.scopedClusterClient.asCurrentUser.search.mockResponse(
        sourceSearchResponse(['doc-1'])
      );

      const result = await esqlExecutor(mockedArguments);

      const alerts = ruleServices.alertWithPersistence.mock.calls[0][0];
      expect(alerts).toHaveLength(2);
      expect(alerts[0]._source).toMatchObject({ host: { name: 'doc-1' } });
      expect(alerts[1]._source).not.toHaveProperty('host');
      expect(result.warningMessages).toEqual([
        'Could not fetch the source documents of 1 ES|QL event, so any alerts for them have only the ES|QL query columns. Affected event ids: doc-2',
      ]);
      expect(result.success).toBe(true);
    });

    it('should create the alert from the ES|QL columns and add a warning when the source document search has shard failures', async () => {
      const shardFailure: estypes.ShardFailure = {
        shard: 0,
        index: 'test-index',
        reason: { type: 'illegal_argument_exception', reason: 'no doc values' },
      };
      asyncQueryMock().mockResolvedValue(esqlPage(['doc-1']));
      ruleServices.scopedClusterClient.asCurrentUser.search.mockResponse(
        sourceSearchResponse([], {
          _shards: { total: 2, successful: 1, failed: 1, failures: [shardFailure] },
        })
      );

      const result = await esqlExecutor(mockedArguments);

      expect(ruleServices.alertWithPersistence.mock.calls[0][0]).toHaveLength(1);
      expect(result.warningMessages).toEqual([
        'Could not fetch the source documents of the ES|QL events from all shards. Shard failures: index: "test-index" reason: "no doc values" type: "illegal_argument_exception"',
        expect.stringMatching(/^Could not fetch the source documents of 1 ES\|QL event,.* doc-1$/),
      ]);
    });

    it('should not add a warning when the source document search has shard failures but finds every source document', async () => {
      asyncQueryMock().mockResolvedValue(esqlPage(['doc-1']));
      ruleServices.scopedClusterClient.asCurrentUser.search.mockResponse(
        sourceSearchResponse(['doc-1'], {
          _shards: {
            total: 2,
            successful: 1,
            failed: 1,
            failures: [
              {
                shard: 0,
                index: 'other-index',
                reason: { type: 'illegal_argument_exception', reason: 'no doc values' },
              },
            ],
          },
        })
      );

      const result = await esqlExecutor(mockedArguments);

      expect(ruleServices.alertWithPersistence.mock.calls[0][0]).toHaveLength(1);
      expect(result.warningMessages).toEqual([]);
    });

    it('should create the alert from the ES|QL columns and add a warning when the source document search times out', async () => {
      asyncQueryMock().mockResolvedValue(esqlPage(['doc-1']));
      ruleServices.scopedClusterClient.asCurrentUser.search.mockResponse(
        sourceSearchResponse([], { timed_out: true })
      );

      const result = await esqlExecutor(mockedArguments);

      expect(ruleServices.alertWithPersistence.mock.calls[0][0]).toHaveLength(1);
      expect(result.warningMessages).toEqual([
        'Could not fetch the source documents of the ES|QL events from all shards, the search timed out.',
        expect.stringMatching(/^Could not fetch the source documents of 1 ES\|QL event,.* doc-1$/),
      ]);
    });

    it('should list at most maxSignals event ids in the warning, with the full count', async () => {
      mockedArguments.sharedParams = getSharedParamsMock({
        ruleParams: getEsqlRuleParams({ maxSignals: 2 }),
      });
      asyncQueryMock().mockResolvedValue(esqlPage(['doc-1', 'doc-2', 'doc-3']));
      ruleServices.scopedClusterClient.asCurrentUser.search.mockResponse(sourceSearchResponse([]));

      const result = await esqlExecutor(mockedArguments);

      expect(result.warningMessages).toEqual([
        expect.stringMatching(
          /^Could not fetch the source documents of 3 ES\|QL events,.* Affected event ids: doc-1, doc-2$/
        ),
      ]);
    });

    it('should create alerts for an aggregating query whose rows have _id, without a source document search or warning', async () => {
      mockedArguments.sharedParams = getSharedParamsMock({
        ruleParams: getEsqlRuleParams({ query: 'from test-index | stats count = count() by _id' }),
      });
      asyncQueryMock().mockResolvedValue({
        id: 'QUERY-ID',
        is_running: false,
        columns: [
          { name: 'count', type: 'long' },
          { name: '_id', type: 'keyword' },
        ],
        values: [
          [1, 'doc-1'],
          [2, 'doc-2'],
        ],
      });

      const result = await esqlExecutor(mockedArguments);

      expect(ruleServices.scopedClusterClient.asCurrentUser.search).not.toHaveBeenCalled();
      expect(ruleServices.alertWithPersistence.mock.calls[0][0]).toHaveLength(2);
      expect(result.warningMessages).toEqual([]);
      expect(result.success).toBe(true);
    });

    it('should exclude events without a source document from the next page like events with one, and only in this run', async () => {
      // a page with maxSignals + 1 rows makes the executor request another one
      mockedArguments.sharedParams = getSharedParamsMock({
        ruleParams: getEsqlRuleParams({ maxSignals: 1 }),
      });
      asyncQueryMock()
        .mockResolvedValueOnce(esqlPage(['doc-1', 'doc-2']))
        .mockResolvedValueOnce(esqlPage([]));
      ruleServices.scopedClusterClient.asCurrentUser.search.mockResponse(sourceSearchResponse([]));
      // no alert counts as new, so maxSignals is not reached and the executor requests the next page
      ruleServices.alertWithPersistence.mockResolvedValue({
        createdAlerts: [],
        errors: {},
        alertsWereTruncated: false,
      });

      const result = await esqlExecutor(mockedArguments);

      expect(asyncQueryMock()).toHaveBeenCalledTimes(2);
      // the last _id of a full page is kept for the next page, as for events with a source document
      expect(asyncQueryMock().mock.calls[1][0]).toHaveProperty(
        'filter.bool.must_not.0.bool.filter.0.ids.values',
        ['doc-1']
      );
      // entries without a timestamp are dropped when the next run loads the state
      expect(result.state.excludedDocuments).toEqual({
        'test-index': [{ id: 'doc-1', timestamp: undefined }],
      });
      expect(ruleServices.alertWithPersistence.mock.calls[0][0]).toHaveLength(2);
    });

    it('should exclude events without a source document from the next page when alert suppression is active', async () => {
      getIsAlertSuppressionActiveMock.mockResolvedValueOnce(true);
      mockedArguments.sharedParams = getSharedParamsMock({
        ruleParams: getEsqlRuleParams({
          maxSignals: 1,
          alertSuppression: { groupBy: ['host.name'], missingFieldsStrategy: 'doNotSuppress' },
        }),
      });
      asyncQueryMock()
        .mockResolvedValueOnce(esqlPage(['doc-1', 'doc-2']))
        .mockResolvedValueOnce(esqlPage([]));
      ruleServices.scopedClusterClient.asCurrentUser.search.mockResponse(sourceSearchResponse([]));
      ruleServices.alertWithPersistence.mockResolvedValue({
        createdAlerts: [],
        errors: {},
        alertsWereTruncated: false,
      });

      const result = await esqlExecutor(mockedArguments);

      // only the suppression branch of the executor logs the number of suppressed alerts
      expect(mockedArguments.sharedParams.ruleExecutionLogger.debug).toHaveBeenCalledWith(
        expect.stringContaining('Alerts suppressed')
      );
      expect(asyncQueryMock()).toHaveBeenCalledTimes(2);
      expect(asyncQueryMock().mock.calls[1][0]).toHaveProperty(
        'filter.bool.must_not.0.bool.filter.0.ids.values',
        ['doc-1']
      );
      expect(result.warningMessages).toEqual([
        'Could not fetch the source documents of 2 ES|QL events, so any alerts for them have only the ES|QL query columns. Affected event ids: doc-1',
      ]);
    });
  });

  describe('reserved metadata columns', () => {
    const mockEsqlResult = (columns: Array<{ name: string; type: string }>, values: string[][]) => {
      (
        ruleServices.scopedClusterClient.asCurrentUser.esql.asyncQuery as unknown as jest.Mock
      ).mockResolvedValue({ id: 'QUERY-ID', is_running: false, columns, values });
      mockSourceDocumentsFound();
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
        mockSourceDocumentsFound();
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
