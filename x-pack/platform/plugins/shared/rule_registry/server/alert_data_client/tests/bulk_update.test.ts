/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { get } from 'lodash';
import {
  ALERT_RULE_CONSUMER,
  ALERT_RULE_NAME,
  ALERT_STATUS,
  ALERT_STATUS_ACTIVE,
  SPACE_IDS,
  ALERT_RULE_TYPE_ID,
} from '@kbn/rule-data-utils';
import { DataViewFieldCache } from '@kbn/alerts-as-data-utils';
import type { ConstructorOptions } from '../alerts_client';
import { AlertsClient } from '../alerts_client';
import { loggingSystemMock } from '@kbn/core/server/mocks';
import { elasticsearchClientMock } from '@kbn/core-elasticsearch-client-server-mocks';
import { alertingAuthorizationMock } from '@kbn/alerting-plugin/server/authorization/alerting_authorization.mock';
import { auditLoggerMock } from '@kbn/security-plugin/server/audit/mocks';
import { ruleDataServiceMock } from '../../rule_data_plugin_service/rule_data_plugin_service.mock';

const alertingAuthMock = alertingAuthorizationMock.create();
const esClientMock = elasticsearchClientMock.createElasticsearchClient();
const auditLogger = auditLoggerMock.create();

const alertsClientParams: jest.Mocked<ConstructorOptions> = {
  logger: loggingSystemMock.create().get(),
  authorization: alertingAuthMock,
  esClient: esClientMock,
  esClientScoped: esClientMock,
  auditLogger,
  ruleDataService: ruleDataServiceMock.create(),
  getRuleType: jest.fn(),
  getRuleList: jest.fn(),
  getAlertIndicesAlias: jest.fn(),
};

const DEFAULT_SPACE = 'test_default_space_id';
const authorizedRuleTypes = new Map([
  [
    'apm.error_rate',
    {
      producer: 'apm',
      id: 'apm.error_rate',
      alerts: {
        context: 'observability.apm',
      },
      authorizedConsumers: {},
    },
  ],
]);

beforeEach(() => {
  jest.resetAllMocks();
  alertingAuthMock.getSpaceId.mockImplementation(() => DEFAULT_SPACE);
  alertingAuthMock.getAuthorizationFilter.mockResolvedValue({
    filter: undefined,
    ensureRuleTypeIsAuthorized: jest.fn(),
  });
  alertingAuthMock.getAllAuthorizedRuleTypes.mockResolvedValue({
    hasAllRequested: true,
    authorizedRuleTypes,
  });

  alertingAuthMock.ensureAuthorized.mockImplementation(async ({ ruleTypeId, consumer }) => {
    if (ruleTypeId === 'apm.error_rate' && consumer === 'apm') {
      return Promise.resolve();
    }
    return Promise.reject(new Error(`Unauthorized for ${ruleTypeId} and ${consumer}`));
  });
});

const fakeAlertId = 'myfakeid1';
const successfulAuthzHit = 'successfulAuthzHit';
const unsuccessfulAuthzHit = 'unsuccessfulAuthzHit';
// fakeRuleTypeId will cause authz to fail
const fakeRuleTypeId = 'fake.rule';

describe('bulkUpdate()', () => {
  describe('ids', () => {
    describe('audit log', () => {
      test('logs successful event in audit logger', async () => {
        const indexName = '.alerts-observability.apm.alerts';
        const alertsClient = new AlertsClient(alertsClientParams);
        esClientMock.mget.mockResponseOnce({
          docs: [
            {
              found: true,
              _id: fakeAlertId,
              _index: indexName,
              _source: {
                [ALERT_RULE_TYPE_ID]: 'apm.error_rate',
                [ALERT_RULE_CONSUMER]: 'apm',
                [ALERT_STATUS]: ALERT_STATUS_ACTIVE,
                [SPACE_IDS]: [DEFAULT_SPACE],
              },
            },
          ],
        });
        esClientMock.bulk.mockResponseOnce({
          errors: false,
          took: 1,
          items: [
            {
              update: {
                _id: fakeAlertId,
                _index: '.alerts-observability.apm.alerts',
                result: 'updated',
                status: 200,
              },
            },
          ],
        });
        await alertsClient.bulkUpdate({
          ids: [fakeAlertId],
          query: undefined,
          index: indexName,
          status: 'closed',
        });
        expect(auditLogger.log).toHaveBeenNthCalledWith(1, {
          message: `User is updating alert [id=${fakeAlertId}]`,
          event: {
            action: 'alert_update',
            category: ['database'],
            outcome: 'unknown',
            type: ['change'],
          },
          error: undefined,
        });
      });

      test('audit error access if user is unauthorized for given alert', async () => {
        const indexName = '.alerts-observability.apm.alerts';
        const alertsClient = new AlertsClient(alertsClientParams);
        esClientMock.mget.mockResponseOnce({
          docs: [
            {
              found: true,
              _id: fakeAlertId,
              _index: indexName,
              _source: {
                [ALERT_RULE_TYPE_ID]: fakeRuleTypeId,
                [ALERT_RULE_CONSUMER]: 'apm',
                [ALERT_STATUS]: ALERT_STATUS_ACTIVE,
                [SPACE_IDS]: [DEFAULT_SPACE],
              },
            },
          ],
        });

        await expect(
          alertsClient.bulkUpdate({
            ids: [fakeAlertId],
            query: undefined,
            index: indexName,
            status: 'closed',
          })
        ).rejects.toThrowErrorMatchingInlineSnapshot(`"Unauthorized for fake.rule and apm"`);

        expect(auditLogger.log).toHaveBeenNthCalledWith(1, {
          message: `Failed attempt to update alert [id=${fakeAlertId}]`,
          event: {
            action: 'alert_update',
            category: ['database'],
            outcome: 'failure',
            type: ['change'],
          },
          error: {
            code: 'Error',
            message: 'Unauthorized for fake.rule and apm',
          },
        });
      });

      test('logs multiple error events in audit logger', async () => {
        const indexName = '.alerts-observability.apm.alerts';
        const alertsClient = new AlertsClient(alertsClientParams);
        esClientMock.mget.mockResponseOnce({
          docs: [
            {
              found: true,
              _id: successfulAuthzHit,
              _index: indexName,
              _source: {
                [ALERT_RULE_TYPE_ID]: 'apm.error_rate',
                [ALERT_RULE_CONSUMER]: 'apm',
                [ALERT_STATUS]: ALERT_STATUS_ACTIVE,
                [SPACE_IDS]: [DEFAULT_SPACE],
              },
            },
            {
              found: true,
              _id: unsuccessfulAuthzHit,
              _index: indexName,
              _source: {
                [ALERT_RULE_TYPE_ID]: fakeRuleTypeId,
                [ALERT_RULE_CONSUMER]: 'apm',
                [ALERT_STATUS]: ALERT_STATUS_ACTIVE,
                [SPACE_IDS]: [DEFAULT_SPACE],
              },
            },
          ],
        });

        await expect(
          alertsClient.bulkUpdate({
            ids: [successfulAuthzHit, unsuccessfulAuthzHit],
            query: undefined,
            index: indexName,
            status: 'closed',
          })
        ).rejects.toThrowErrorMatchingInlineSnapshot(`"Unauthorized for fake.rule and apm"`);
        expect(auditLogger.log).toHaveBeenCalledTimes(2);
        expect(auditLogger.log).toHaveBeenNthCalledWith(1, {
          message: `Failed attempt to update alert [id=${successfulAuthzHit}]`,
          event: {
            action: 'alert_update',
            category: ['database'],
            outcome: 'failure',
            type: ['change'],
          },
          error: {
            code: 'Error',
            message: 'Unauthorized for fake.rule and apm',
          },
        });
        expect(auditLogger.log).toHaveBeenNthCalledWith(2, {
          message: `Failed attempt to update alert [id=${unsuccessfulAuthzHit}]`,
          event: {
            action: 'alert_update',
            category: ['database'],
            outcome: 'failure',
            type: ['change'],
          },
          error: {
            code: 'Error',
            message: 'Unauthorized for fake.rule and apm',
          },
        });
      });
    });

    test('throws and does not write when a document is missing the authorization fields', async () => {
      const indexName = '.alerts-observability.apm.alerts';
      const alertsClient = new AlertsClient(alertsClientParams);
      esClientMock.mget.mockResponseOnce({
        docs: [
          {
            found: true,
            _id: fakeAlertId,
            _index: indexName,
            _source: {
              [ALERT_STATUS]: ALERT_STATUS_ACTIVE,
              [SPACE_IDS]: [DEFAULT_SPACE],
            },
          },
        ],
      });

      await expect(
        alertsClient.bulkUpdate({
          ids: [fakeAlertId],
          query: undefined,
          index: indexName,
          status: 'closed',
        })
      ).rejects.toThrowErrorMatchingInlineSnapshot(
        `"Invalid alert found with id of \\"myfakeid1\\" and operation update"`
      );

      expect(esClientMock.bulk).not.toHaveBeenCalled();
      expect(auditLogger.log).toHaveBeenCalledWith({
        message: `Failed attempt to update alert [id=${fakeAlertId}]`,
        event: {
          action: 'alert_update',
          category: ['database'],
          outcome: 'failure',
          type: ['change'],
        },
        error: {
          code: 'Error',
          message: 'Invalid alert found with id of "myfakeid1" and operation update',
        },
      });
    });

    test('authorizes valid documents and skips not-found and errored lookups', async () => {
      const indexName = '.alerts-observability.apm.alerts';
      const alertsClient = new AlertsClient(alertsClientParams);
      esClientMock.mget.mockResponseOnce({
        docs: [
          {
            found: true,
            _id: fakeAlertId,
            _index: indexName,
            _source: {
              [ALERT_RULE_TYPE_ID]: 'apm.error_rate',
              [ALERT_RULE_CONSUMER]: 'apm',
              [ALERT_STATUS]: ALERT_STATUS_ACTIVE,
              [SPACE_IDS]: [DEFAULT_SPACE],
            },
          },
          { found: false, _id: 'absent-id', _index: indexName },
          {
            _id: 'error-id',
            _index: indexName,
            error: { type: 'index_not_found_exception', reason: 'no such index' },
          },
        ],
      });
      esClientMock.bulk.mockResponseOnce({
        errors: false,
        took: 1,
        items: [],
      });

      await alertsClient.bulkUpdate({
        ids: [fakeAlertId, 'absent-id', 'error-id'],
        query: undefined,
        index: indexName,
        status: 'closed',
      });

      expect(alertingAuthMock.ensureAuthorized).toHaveBeenCalledTimes(1);
      expect(alertingAuthMock.ensureAuthorized).toHaveBeenCalledWith({
        consumer: 'apm',
        entity: 'alert',
        operation: 'update',
        ruleTypeId: 'apm.error_rate',
      });
      expect(alertsClientParams.logger.warn).toHaveBeenCalledTimes(1);
      expect(alertsClientParams.logger.warn).toHaveBeenCalledWith(
        expect.stringContaining('error-id')
      );
      expect(esClientMock.bulk).toHaveBeenCalled();
      const bulkBody = esClientMock.bulk.mock.calls[0][0].body;
      expect(bulkBody).toEqual([
        { update: { _index: indexName, _id: fakeAlertId } },
        { doc: { signal: { status: 'closed' } } },
      ]);
    });

    describe('spaces', () => {
      const indexName = '.alerts-observability.apm.alerts';

      const buildDoc = (id: string, source: Record<string, unknown>) => ({
        found: true,
        _id: id,
        _index: indexName,
        _source: {
          [ALERT_RULE_TYPE_ID]: 'apm.error_rate',
          [ALERT_RULE_CONSUMER]: 'apm',
          [ALERT_STATUS]: ALERT_STATUS_ACTIVE,
          ...source,
        },
      });

      test('throws and does not write when an alert belongs to another space', async () => {
        const alertsClient = new AlertsClient(alertsClientParams);
        esClientMock.mget.mockResponseOnce({
          docs: [buildDoc(fakeAlertId, { [SPACE_IDS]: ['other-space'] })],
        });

        await expect(
          alertsClient.bulkUpdate({
            ids: [fakeAlertId],
            query: undefined,
            index: indexName,
            status: 'closed',
          })
        ).rejects.toThrowErrorMatchingInlineSnapshot(
          `"Unable to find alerts with id of \\"myfakeid1\\" in the current space and operation update"`
        );

        expect(esClientMock.bulk).not.toHaveBeenCalled();
        expect(alertingAuthMock.ensureAuthorized).not.toHaveBeenCalled();
        expect(auditLogger.log).toHaveBeenCalledWith({
          message: `Failed attempt to update alert [id=${fakeAlertId}]`,
          event: {
            action: 'alert_update',
            category: ['database'],
            outcome: 'failure',
            type: ['change'],
          },
          error: {
            code: 'Error',
            message: `Unable to find alerts with id of "${fakeAlertId}" in the current space and operation update`,
          },
        });
      });

      test('throws and does not write any alert when one of them belongs to another space', async () => {
        const alertsClient = new AlertsClient(alertsClientParams);
        esClientMock.mget.mockResponseOnce({
          docs: [
            buildDoc(successfulAuthzHit, { [SPACE_IDS]: [DEFAULT_SPACE] }),
            buildDoc(fakeAlertId, { [SPACE_IDS]: ['other-space'] }),
          ],
        });

        await expect(
          alertsClient.bulkUpdate({
            ids: [successfulAuthzHit, fakeAlertId],
            query: undefined,
            index: indexName,
            status: 'closed',
          })
        ).rejects.toThrowErrorMatchingInlineSnapshot(
          `"Unable to find alerts with id of \\"myfakeid1\\" in the current space and operation update"`
        );

        expect(esClientMock.bulk).not.toHaveBeenCalled();
      });

      test('throws and does not write when an alert has no space', async () => {
        const alertsClient = new AlertsClient(alertsClientParams);
        esClientMock.mget.mockResponseOnce({
          docs: [buildDoc(fakeAlertId, {})],
        });

        await expect(
          alertsClient.bulkUpdate({
            ids: [fakeAlertId],
            query: undefined,
            index: indexName,
            status: 'closed',
          })
        ).rejects.toThrowErrorMatchingInlineSnapshot(
          `"Unable to find alerts with id of \\"myfakeid1\\" in the current space and operation update"`
        );

        expect(esClientMock.bulk).not.toHaveBeenCalled();
      });

      test('updates an alert that belongs to all spaces', async () => {
        const alertsClient = new AlertsClient(alertsClientParams);
        esClientMock.mget.mockResponseOnce({
          docs: [buildDoc(fakeAlertId, { [SPACE_IDS]: ['*'] })],
        });
        esClientMock.bulk.mockResponseOnce({ errors: false, took: 1, items: [] });

        await alertsClient.bulkUpdate({
          ids: [fakeAlertId],
          query: undefined,
          index: indexName,
          status: 'closed',
        });

        expect(esClientMock.bulk).toHaveBeenCalledWith({
          refresh: 'wait_for',
          body: [
            { update: { _index: indexName, _id: fakeAlertId } },
            { doc: { signal: { status: 'closed' } } },
          ],
        });
      });

      test('updates an alert of any space when spaces are disabled', async () => {
        alertingAuthMock.getSpaceId.mockReturnValue(undefined);
        const alertsClient = new AlertsClient(alertsClientParams);
        esClientMock.mget.mockResponseOnce({
          docs: [buildDoc(fakeAlertId, { [SPACE_IDS]: ['other-space'] })],
        });
        esClientMock.bulk.mockResponseOnce({ errors: false, took: 1, items: [] });

        await alertsClient.bulkUpdate({
          ids: [fakeAlertId],
          query: undefined,
          index: indexName,
          status: 'closed',
        });

        expect(esClientMock.bulk).toHaveBeenCalled();
      });
    });

    // test('throws an error if ES client fetch fails', async () => {});
    // test('throws an error if ES client bulk update fails', async () => {});
    // test('throws an error if ES client updateByQuery fails', async () => {});
  });
  describe('query', () => {
    describe('audit log', () => {
      test('logs successful event in audit logger', async () => {
        const indexName = '.alerts-observability.apm.alerts';
        const alertsClient = new AlertsClient(alertsClientParams);
        esClientMock.search.mockResponseOnce({
          took: 5,
          timed_out: false,
          _shards: {
            total: 1,
            successful: 1,
            failed: 0,
            skipped: 0,
          },
          hits: {
            total: 1,
            max_score: 999,
            hits: [
              {
                _id: fakeAlertId,
                _index: '.alerts-observability.apm.alerts',
                _source: {
                  [ALERT_RULE_TYPE_ID]: 'apm.error_rate',
                  [ALERT_RULE_CONSUMER]: 'apm',
                  [ALERT_STATUS]: ALERT_STATUS_ACTIVE,
                  [SPACE_IDS]: [DEFAULT_SPACE],
                },
              },
            ],
          },
        });

        esClientMock.updateByQuery.mockResponseOnce({
          updated: 1,
        });

        await alertsClient.bulkUpdate({
          ids: undefined,
          query: `${ALERT_STATUS}: ${ALERT_STATUS_ACTIVE}`,
          index: indexName,
          status: 'closed',
        });
        expect(auditLogger.log).toHaveBeenCalledWith({
          message: `User is updating alert [id=${fakeAlertId}]`,
          event: {
            action: 'alert_update',
            category: ['database'],
            outcome: 'unknown',
            type: ['change'],
          },
          error: undefined,
        });
      });

      test('audit error access if user is unauthorized for given alert', async () => {
        const indexName = '.alerts-observability.apm.alerts';
        const alertsClient = new AlertsClient(alertsClientParams);
        esClientMock.search.mockResponseOnce({
          took: 5,
          timed_out: false,
          _shards: {
            total: 1,
            successful: 1,
            failed: 0,
            skipped: 0,
          },
          hits: {
            total: 1,
            max_score: 999,
            hits: [
              {
                _id: fakeAlertId,
                _index: '.alerts-observability.apm.alerts',
                _source: {
                  [ALERT_RULE_TYPE_ID]: fakeRuleTypeId,
                  [ALERT_RULE_CONSUMER]: 'apm',
                  [ALERT_STATUS]: ALERT_STATUS_ACTIVE,
                  [SPACE_IDS]: [DEFAULT_SPACE],
                },
              },
            ],
          },
        });
        await expect(
          alertsClient.bulkUpdate({
            ids: undefined,
            query: `${ALERT_STATUS}: ${ALERT_STATUS_ACTIVE}`,
            index: indexName,
            status: 'closed',
          })
        ).rejects.toThrowErrorMatchingInlineSnapshot(`
          "queryAndAuditAllAlerts threw an error: Unable to retrieve alerts with query \\"kibana.alert.status: active\\" and operation update 
           Error: Unable to retrieve alert details for alert with id of \\"null\\" or with query \\"\\"kibana.alert.status: active\\"\\" and operation update 
          Error: Error: Unauthorized for fake.rule and apm"
        `);

        expect(auditLogger.log).toHaveBeenNthCalledWith(1, {
          message: `Failed attempt to update alert [id=${fakeAlertId}]`,
          event: {
            action: 'alert_update',
            category: ['database'],
            outcome: 'failure',
            type: ['change'],
          },
          error: {
            code: 'Error',
            message: 'Unauthorized for fake.rule and apm',
          },
        });
      });

      test('logs multiple error events in audit logger', async () => {
        const indexName = '.alerts-observability.apm.alerts';
        const alertsClient = new AlertsClient(alertsClientParams);
        esClientMock.search.mockResponseOnce({
          took: 5,
          timed_out: false,
          _shards: {
            total: 1,
            successful: 1,
            failed: 0,
            skipped: 0,
          },
          hits: {
            total: 2,
            max_score: 999,
            hits: [
              {
                _id: successfulAuthzHit,
                _index: '.alerts-observability.apm.alerts',
                _source: {
                  [ALERT_RULE_TYPE_ID]: 'apm.error_rate',
                  [ALERT_RULE_CONSUMER]: 'apm',
                  [ALERT_STATUS]: ALERT_STATUS_ACTIVE,
                  [SPACE_IDS]: [DEFAULT_SPACE],
                },
              },
              {
                _id: unsuccessfulAuthzHit,
                _index: '.alerts-observability.apm.alerts',
                _source: {
                  [ALERT_RULE_TYPE_ID]: fakeRuleTypeId,
                  [ALERT_RULE_CONSUMER]: 'apm',
                  [ALERT_STATUS]: ALERT_STATUS_ACTIVE,
                  [SPACE_IDS]: [DEFAULT_SPACE],
                },
              },
            ],
          },
        });
        await expect(
          alertsClient.bulkUpdate({
            ids: undefined,
            query: `${ALERT_STATUS}: ${ALERT_STATUS_ACTIVE}`,
            index: indexName,
            status: 'closed',
          })
        ).rejects.toThrowErrorMatchingInlineSnapshot(`
          "queryAndAuditAllAlerts threw an error: Unable to retrieve alerts with query \\"kibana.alert.status: active\\" and operation update 
           Error: Unable to retrieve alert details for alert with id of \\"null\\" or with query \\"\\"kibana.alert.status: active\\"\\" and operation update 
          Error: Error: Unauthorized for fake.rule and apm"
        `);

        expect(auditLogger.log).toHaveBeenCalledTimes(2);
        expect(auditLogger.log).toHaveBeenNthCalledWith(1, {
          message: `Failed attempt to update alert [id=${successfulAuthzHit}]`,
          event: {
            action: 'alert_update',
            category: ['database'],
            outcome: 'failure',
            type: ['change'],
          },
          error: {
            code: 'Error',
            message: 'Unauthorized for fake.rule and apm',
          },
        });
        expect(auditLogger.log).toHaveBeenNthCalledWith(2, {
          message: `Failed attempt to update alert [id=${unsuccessfulAuthzHit}]`,
          event: {
            action: 'alert_update',
            category: ['database'],
            outcome: 'failure',
            type: ['change'],
          },
          error: {
            code: 'Error',
            message: 'Unauthorized for fake.rule and apm',
          },
        });
      });
    });
    describe('field types', () => {
      const indexName = '.alerts-observability.apm.alerts';
      const kql = `${ALERT_RULE_NAME}: foo bar*`;
      const wildcardClause = {
        bool: {
          minimum_should_match: 1,
          should: [{ wildcard: { [ALERT_RULE_NAME]: { value: 'foo bar*' } } }],
        },
      };
      const queryStringClause = {
        bool: {
          minimum_should_match: 1,
          should: [{ query_string: { fields: [ALERT_RULE_NAME], query: 'foo bar*' } }],
        },
      };

      const mockKeywordFieldCaps = () =>
        esClientMock.fieldCaps.mockResponse({
          indices: [indexName],
          fields: {
            [ALERT_RULE_NAME]: {
              keyword: { type: 'keyword', searchable: true, aggregatable: true },
            },
          },
        });

      const mockSearchPage = (sort?: number[]) =>
        esClientMock.search.mockResponseOnce({
          took: 5,
          timed_out: false,
          _shards: { total: 1, successful: 1, failed: 0, skipped: 0 },
          hits: {
            total: 1,
            max_score: 999,
            hits: [
              {
                _id: fakeAlertId,
                _index: indexName,
                sort,
                _source: {
                  [ALERT_RULE_TYPE_ID]: 'apm.error_rate',
                  [ALERT_RULE_CONSUMER]: 'apm',
                  [ALERT_STATUS]: ALERT_STATUS_ACTIVE,
                  [SPACE_IDS]: [DEFAULT_SPACE],
                },
              },
            ],
          },
        });

      const mockEmptySearchPage = () =>
        esClientMock.search.mockResponseOnce({
          took: 5,
          timed_out: false,
          _shards: { total: 1, successful: 1, failed: 0, skipped: 0 },
          hits: { total: 0, max_score: null, hits: [] },
        });

      const getKqlClause = (query: unknown) => get(query, 'bool.filter[0]');

      test('builds a wildcard query when a keyword value contains a space', async () => {
        const alertsClient = new AlertsClient(alertsClientParams);
        mockKeywordFieldCaps();
        mockSearchPage();
        esClientMock.updateByQuery.mockResponseOnce({ updated: 1 });

        await alertsClient.bulkUpdate({ query: kql, index: indexName, status: 'closed' });

        expect(esClientMock.fieldCaps).toHaveBeenCalledWith({
          index: indexName,
          fields: [ALERT_RULE_NAME],
          ignore_unavailable: true,
          allow_no_indices: true,
          expand_wildcards: ['open', 'hidden'],
        });
        expect(getKqlClause(esClientMock.search.mock.calls[0][0]?.query)).toEqual(wildcardClause);
        expect(esClientMock.updateByQuery.mock.calls[0][0].query).toEqual({
          bool: {
            must: [],
            filter: [wildcardClause, { terms: { [SPACE_IDS]: [DEFAULT_SPACE, '*'] } }],
            should: [],
            must_not: [],
          },
        });
      });

      test('looks up the field types once when the alerts span several pages', async () => {
        const alertsClient = new AlertsClient(alertsClientParams);
        mockKeywordFieldCaps();
        mockSearchPage([1]);
        mockSearchPage([2]);
        mockEmptySearchPage();
        esClientMock.updateByQuery.mockResponseOnce({ updated: 2 });

        await alertsClient.bulkUpdate({ query: kql, index: indexName, status: 'closed' });

        expect(esClientMock.search).toHaveBeenCalledTimes(3);
        expect(esClientMock.fieldCaps).toHaveBeenCalledTimes(1);
        for (const [searchRequest] of esClientMock.search.mock.calls) {
          expect(getKqlClause(searchRequest?.query)).toEqual(wildcardClause);
        }
      });

      test('does not look up the field types again for clients that share a cache', async () => {
        const dataViewFieldCache = new DataViewFieldCache();
        mockKeywordFieldCaps();

        for (const status of ['closed', 'open'] as const) {
          const alertsClient = new AlertsClient({ ...alertsClientParams, dataViewFieldCache });
          mockSearchPage();
          esClientMock.updateByQuery.mockResponseOnce({ updated: 1 });
          await alertsClient.bulkUpdate({ query: kql, index: indexName, status });
        }

        expect(esClientMock.fieldCaps).toHaveBeenCalledTimes(1);
        expect(getKqlClause(esClientMock.updateByQuery.mock.calls[1][0].query)).toEqual(
          wildcardClause
        );
      });

      test('converts the query without field types when they cannot be looked up', async () => {
        const alertsClient = new AlertsClient(alertsClientParams);
        esClientMock.fieldCaps.mockRejectedValue(new Error('field caps failed'));
        mockSearchPage();
        esClientMock.updateByQuery.mockResponseOnce({ updated: 1 });

        await alertsClient.bulkUpdate({ query: kql, index: indexName, status: 'closed' });

        expect(getKqlClause(esClientMock.updateByQuery.mock.calls[0][0].query)).toEqual(
          queryStringClause
        );
        expect(alertsClientParams.logger.warn).toHaveBeenCalledWith(
          `Unable to resolve the field types for a KQL query on ${indexName}, converting it without them: field caps failed`
        );
      });

      test('audits and updates with the same query when only the first lookup fails', async () => {
        const alertsClient = new AlertsClient(alertsClientParams);
        mockKeywordFieldCaps();
        esClientMock.fieldCaps.mockRejectedValueOnce(new Error('field caps failed'));
        mockSearchPage([1]);
        mockEmptySearchPage();
        esClientMock.updateByQuery.mockResponseOnce({ updated: 1 });

        await alertsClient.bulkUpdate({ query: kql, index: indexName, status: 'closed' });

        expect(esClientMock.fieldCaps).toHaveBeenCalledTimes(1);
        expect(esClientMock.search).toHaveBeenCalledTimes(2);
        for (const [searchRequest] of esClientMock.search.mock.calls) {
          expect(getKqlClause(searchRequest?.query)).toEqual(queryStringClause);
        }
        expect(getKqlClause(esClientMock.updateByQuery.mock.calls[0][0].query)).toEqual(
          queryStringClause
        );
      });

      test('looks up an unmapped field once when the alerts span several pages', async () => {
        const alertsClient = new AlertsClient(alertsClientParams);
        esClientMock.fieldCaps.mockResponse({ indices: [indexName], fields: {} });
        mockSearchPage([1]);
        mockSearchPage([2]);
        mockEmptySearchPage();
        esClientMock.updateByQuery.mockResponseOnce({ updated: 2 });

        await alertsClient.bulkUpdate({ query: kql, index: indexName, status: 'closed' });

        expect(esClientMock.search).toHaveBeenCalledTimes(3);
        expect(esClientMock.fieldCaps).toHaveBeenCalledTimes(1);
      });

      test('does not look up field types when the authorization filter is rejected', async () => {
        const alertsClient = new AlertsClient(alertsClientParams);
        mockKeywordFieldCaps();
        alertingAuthMock.getAuthorizationFilter.mockRejectedValue(new Error('Unauthorized'));

        await expect(
          alertsClient.bulkUpdate({ query: kql, index: indexName, status: 'closed' })
        ).rejects.toThrow('Unauthorized');

        expect(esClientMock.fieldCaps).not.toHaveBeenCalled();
        expect(esClientMock.search).not.toHaveBeenCalled();
        expect(esClientMock.updateByQuery).not.toHaveBeenCalled();
      });

      test('does not look up field types for a DSL query', async () => {
        const alertsClient = new AlertsClient(alertsClientParams);
        mockSearchPage();
        esClientMock.updateByQuery.mockResponseOnce({ updated: 1 });

        await alertsClient.bulkUpdate({
          query: { term: { [ALERT_RULE_NAME]: 'foo bar' } },
          index: indexName,
          status: 'closed',
        });

        expect(esClientMock.fieldCaps).not.toHaveBeenCalled();
      });
    });
    // test('throws an error if ES client fetch fails', async () => {});
    // test('throws an error if ES client bulk update fails', async () => {});
    // test('throws an error if ES client updateByQuery fails', async () => {});
  });
});

describe('bulkUpdate() - workflow status audit events', () => {
  describe('ids', () => {
    test('logs alert_acknowledge audit event when status is acknowledged', async () => {
      const indexName = '.alerts-observability.apm.alerts';
      const alertsClient = new AlertsClient(alertsClientParams);
      esClientMock.mget.mockResponseOnce({
        docs: [
          {
            found: true,
            _id: fakeAlertId,
            _index: indexName,
            _source: {
              [ALERT_RULE_TYPE_ID]: 'apm.error_rate',
              [ALERT_RULE_CONSUMER]: 'apm',
              [ALERT_STATUS]: ALERT_STATUS_ACTIVE,
              [SPACE_IDS]: [DEFAULT_SPACE],
            },
          },
        ],
      });
      esClientMock.bulk.mockResponseOnce({
        errors: false,
        took: 1,
        items: [
          {
            update: {
              _id: fakeAlertId,
              _index: indexName,
              result: 'updated',
              status: 200,
            },
          },
        ],
      });
      await alertsClient.bulkUpdate({
        ids: [fakeAlertId],
        query: undefined,
        index: indexName,
        status: 'acknowledged',
      });

      // First call is the generic alert_update from ensureAllAlertsAuthorized
      expect(auditLogger.log).toHaveBeenNthCalledWith(1, {
        message: `User is updating alert [id=${fakeAlertId}]`,
        event: {
          action: 'alert_update',
          category: ['database'],
          outcome: 'unknown',
          type: ['change'],
        },
        error: undefined,
      });

      // Second call is the workflow-status-specific audit event
      expect(auditLogger.log).toHaveBeenNthCalledWith(2, {
        message: `User has acknowledged alert [id=${fakeAlertId}]`,
        event: {
          action: 'alert_acknowledge',
          category: ['database'],
          outcome: 'success',
          type: ['change'],
        },
        error: undefined,
      });
    });

    test('logs alert_unacknowledge audit event when status is open', async () => {
      const indexName = '.alerts-observability.apm.alerts';
      const alertsClient = new AlertsClient(alertsClientParams);
      esClientMock.mget.mockResponseOnce({
        docs: [
          {
            found: true,
            _id: fakeAlertId,
            _index: indexName,
            _source: {
              [ALERT_RULE_TYPE_ID]: 'apm.error_rate',
              [ALERT_RULE_CONSUMER]: 'apm',
              [ALERT_STATUS]: ALERT_STATUS_ACTIVE,
              [SPACE_IDS]: [DEFAULT_SPACE],
            },
          },
        ],
      });
      esClientMock.bulk.mockResponseOnce({
        errors: false,
        took: 1,
        items: [
          {
            update: {
              _id: fakeAlertId,
              _index: indexName,
              result: 'updated',
              status: 200,
            },
          },
        ],
      });
      await alertsClient.bulkUpdate({
        ids: [fakeAlertId],
        query: undefined,
        index: indexName,
        status: 'open',
      });

      // Second call is the workflow-status-specific audit event
      expect(auditLogger.log).toHaveBeenNthCalledWith(2, {
        message: `User has unacknowledged alert [id=${fakeAlertId}]`,
        event: {
          action: 'alert_unacknowledge',
          category: ['database'],
          outcome: 'success',
          type: ['change'],
        },
        error: undefined,
      });
    });

    test('does not log a workflow-specific audit event for unmapped statuses', async () => {
      const indexName = '.alerts-observability.apm.alerts';
      const alertsClient = new AlertsClient(alertsClientParams);
      esClientMock.mget.mockResponseOnce({
        docs: [
          {
            found: true,
            _id: fakeAlertId,
            _index: indexName,
            _source: {
              [ALERT_RULE_TYPE_ID]: 'apm.error_rate',
              [ALERT_RULE_CONSUMER]: 'apm',
              [ALERT_STATUS]: ALERT_STATUS_ACTIVE,
              [SPACE_IDS]: [DEFAULT_SPACE],
            },
          },
        ],
      });
      esClientMock.bulk.mockResponseOnce({
        errors: false,
        took: 1,
        items: [
          {
            update: {
              _id: fakeAlertId,
              _index: indexName,
              result: 'updated',
              status: 200,
            },
          },
        ],
      });
      await alertsClient.bulkUpdate({
        ids: [fakeAlertId],
        query: undefined,
        index: indexName,
        status: 'closed',
      });

      // Only the generic alert_update event, no workflow-specific event
      expect(auditLogger.log).toHaveBeenCalledTimes(1);
      expect(auditLogger.log).toHaveBeenNthCalledWith(1, {
        message: `User is updating alert [id=${fakeAlertId}]`,
        event: {
          action: 'alert_update',
          category: ['database'],
          outcome: 'unknown',
          type: ['change'],
        },
        error: undefined,
      });
    });
  });

  describe('query', () => {
    test('logs alert_acknowledge audit event when status is acknowledged', async () => {
      const indexName = '.alerts-observability.apm.alerts';
      const alertsClient = new AlertsClient(alertsClientParams);
      esClientMock.search.mockResponseOnce({
        took: 5,
        timed_out: false,
        _shards: { total: 1, successful: 1, failed: 0, skipped: 0 },
        hits: {
          total: 1,
          max_score: 999,
          hits: [
            {
              _id: fakeAlertId,
              _index: indexName,
              _source: {
                [ALERT_RULE_TYPE_ID]: 'apm.error_rate',
                [ALERT_RULE_CONSUMER]: 'apm',
                [ALERT_STATUS]: ALERT_STATUS_ACTIVE,
                [SPACE_IDS]: [DEFAULT_SPACE],
              },
            },
          ],
        },
      });
      esClientMock.updateByQuery.mockResponseOnce({ updated: 1 });

      await alertsClient.bulkUpdate({
        ids: undefined,
        query: `${ALERT_STATUS}: ${ALERT_STATUS_ACTIVE}`,
        index: indexName,
        status: 'acknowledged',
      });

      // First call: generic alert_update from queryAndAuditAllAlerts
      expect(auditLogger.log).toHaveBeenNthCalledWith(1, {
        message: `User is updating alert [id=${fakeAlertId}]`,
        event: {
          action: 'alert_update',
          category: ['database'],
          outcome: 'unknown',
          type: ['change'],
        },
        error: undefined,
      });

      // Second call: workflow-status-specific audit event (bulk)
      expect(auditLogger.log).toHaveBeenNthCalledWith(2, {
        message: 'User has acknowledged alerts',
        event: {
          action: 'alert_acknowledge',
          category: ['database'],
          outcome: 'success',
          type: ['change'],
        },
        error: undefined,
      });
    });
  });
});
