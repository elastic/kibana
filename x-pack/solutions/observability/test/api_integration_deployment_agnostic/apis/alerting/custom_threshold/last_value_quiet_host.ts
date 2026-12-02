/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import expect from '@kbn/expect';
import { Aggregators } from '@kbn/observability-plugin/common/custom_threshold_rule/types';
import { OBSERVABILITY_THRESHOLD_RULE_TYPE_ID } from '@kbn/rule-data-utils';
import { COMPARATORS } from '@kbn/alerting-comparators';
import { DEFAULT_FLAPPING_SETTINGS } from '@kbn/alerting-plugin/common';
import type { InternalRequestHeader, RoleCredentials } from '@kbn/ftr-common-functional-services';
import type { DeploymentAgnosticFtrProviderContext } from '../../../ftr_provider_context';

export default function ({ getService }: DeploymentAgnosticFtrProviderContext) {
  const esClient = getService('es');
  const supertestWithoutAuth = getService('supertestWithoutAuth');
  const esDeleteAllIndices = getService('esDeleteAllIndices');
  const alertingApi = getService('alertingApi');
  const dataViewApi = getService('dataViewApi');
  const samlAuth = getService('samlAuth');
  let roleAuthc: RoleCredentials;
  let internalReqHeader: InternalRequestHeader;

  describe('LAST VALUE GROUP THAT GOES QUIET', function () {
    const CUSTOM_THRESHOLD_RULE_ALERT_INDEX = '.alerts-observability.threshold.alerts-default';
    const INDEX_NAME = 'kbn-ftr-custom-threshold-last-value-quiet-host';
    const DATA_VIEW_NAME = 'last-value-quiet-host-pattern-name';
    const DATA_VIEW_ID = 'data-view-id-last-value-quiet-host';
    const METRIC_FIELD = 'system.filesystem.used.pct';
    // Longer than the 1 minute window plus the 1 minute schedule, so the quiet host leaves the search range
    const QUIET_WAIT_MS = 150000;

    const allHosts = ['host-a', 'host-b', 'host-q'];
    const reportingHosts = ['host-a', 'host-b'];

    let ruleId: string;

    const indexDocsFor = async (hosts: string[]) => {
      await esClient.bulk({
        refresh: true,
        operations: hosts.flatMap((host) => [
          { index: { _index: INDEX_NAME } },
          {
            '@timestamp': new Date().toISOString(),
            host: { name: host },
            system: { filesystem: { used: { pct: 0.56 } } },
          },
        ]),
      });
    };

    const startKeepAlive = (hosts: string[]) => {
      let stopped = false;
      const loopPromise = (async () => {
        while (!stopped) {
          await indexDocsFor(hosts);
          await new Promise((resolve) => setTimeout(resolve, 5000));
        }
      })();
      return {
        stop: async () => {
          stopped = true;
          await loopPromise;
        },
      };
    };

    const forceRuns = (numOfRuns: number) =>
      alertingApi.helpers.waitForNumRuleRuns({
        roleAuthc,
        ruleId,
        numOfRuns,
        esClient,
        testStart: new Date(),
        retryOptions: { retryDelay: 5000 },
      });

    const getAlerts = async () => {
      const response = await esClient.search({
        index: CUSTOM_THRESHOLD_RULE_ALERT_INDEX,
        query: { term: { 'kibana.alert.rule.uuid': ruleId } },
        size: 50,
      });
      return response.hits.hits.map((hit) => hit._source as Record<string, unknown>);
    };

    const instanceIdsWithStatus = (alerts: Array<Record<string, unknown>>, status: string) =>
      alerts
        .filter((alert) => alert['kibana.alert.status'] === status)
        .map((alert) => alert['kibana.alert.instance.id'])
        .sort();

    before(async () => {
      roleAuthc = await samlAuth.createM2mApiKeyWithRoleScope('admin');
      internalReqHeader = samlAuth.getInternalRequestHeader();

      await supertestWithoutAuth
        .post('/internal/alerting/rules/settings/_flapping')
        .set(internalReqHeader)
        .set(roleAuthc.apiKeyHeader)
        .send({
          enabled: false,
          look_back_window: DEFAULT_FLAPPING_SETTINGS.lookBackWindow,
          status_change_threshold: DEFAULT_FLAPPING_SETTINGS.statusChangeThreshold,
        })
        .expect(200);

      await esClient.indices.create({
        index: INDEX_NAME,
        mappings: {
          properties: {
            '@timestamp': { type: 'date' },
            host: { properties: { name: { type: 'keyword' } } },
            system: {
              properties: {
                filesystem: {
                  properties: { used: { properties: { pct: { type: 'float' } } } },
                },
              },
            },
          },
        },
      });

      await dataViewApi.create({
        name: DATA_VIEW_NAME,
        id: DATA_VIEW_ID,
        title: INDEX_NAME,
        roleAuthc,
      });
    });

    after(async () => {
      if (ruleId) {
        await supertestWithoutAuth
          .delete(`/api/alerting/rule/${ruleId}`)
          .set(roleAuthc.apiKeyHeader)
          .set(internalReqHeader);
        await esClient.deleteByQuery({
          index: CUSTOM_THRESHOLD_RULE_ALERT_INDEX,
          query: { term: { 'kibana.alert.rule.uuid': ruleId } },
          conflicts: 'proceed',
        });
        await esClient.deleteByQuery({
          index: '.kibana-event-log-*',
          query: { term: { 'rule.id': ruleId } },
          conflicts: 'proceed',
        });
      }
      await dataViewApi.delete({ id: DATA_VIEW_ID, roleAuthc });
      await esDeleteAllIndices([INDEX_NAME]);
      await supertestWithoutAuth
        .post('/internal/alerting/rules/settings/_flapping')
        .set(internalReqHeader)
        .set(roleAuthc.apiKeyHeader)
        .send({
          enabled: DEFAULT_FLAPPING_SETTINGS.enabled,
          look_back_window: DEFAULT_FLAPPING_SETTINGS.lookBackWindow,
          status_change_threshold: DEFAULT_FLAPPING_SETTINGS.statusChangeThreshold,
        })
        .expect(200);
      await samlAuth.invalidateM2mApiKeyWithRoleScope(roleAuthc);
    });

    describe('Rule grouped by host with a last_value metric and remainActive', () => {
      it('creates the rule', async () => {
        const createdRule = await alertingApi.createRule({
          roleAuthc,
          tags: ['observability'],
          consumer: 'logs',
          name: 'Last value, host that goes quiet',
          ruleTypeId: OBSERVABILITY_THRESHOLD_RULE_TYPE_ID,
          schedule: { interval: '1m' },
          params: {
            criteria: [
              {
                comparator: COMPARATORS.GREATER_THAN,
                threshold: [0.5],
                timeSize: 1,
                timeUnit: 'm',
                metrics: [{ name: 'A', field: METRIC_FIELD, aggType: Aggregators.LAST_VALUE }],
              },
            ],
            groupBy: ['host.name'],
            noDataBehavior: 'remainActive',
            alertOnNoData: true,
            alertOnGroupDisappear: false,
            searchConfiguration: {
              query: { query: '', language: 'kuery' },
              index: DATA_VIEW_ID,
            },
          },
        });
        ruleId = createdRule.id;
        expect(ruleId).not.to.be(undefined);
      });

      it('opens an alert for each host', async function () {
        this.timeout(420000);

        await indexDocsFor(allHosts);
        const keepAlive = startKeepAlive(allHosts);
        try {
          await forceRuns(2);
          for (const host of allHosts) {
            await alertingApi.waitForAlertInIndex({
              indexName: CUSTOM_THRESHOLD_RULE_ALERT_INDEX,
              ruleId,
              filters: [{ term: { 'kibana.alert.instance.id': host } }],
            });
          }

          expect(instanceIdsWithStatus(await getAlerts(), 'active')).to.eql(allHosts);
        } finally {
          await keepAlive.stop();
        }
      });

      it('keeps every alert active while one host is quiet for longer than the window', async function () {
        this.timeout(600000);

        const keepAlive = startKeepAlive(reportingHosts);
        try {
          await new Promise((resolve) => setTimeout(resolve, QUIET_WAIT_MS));
          await forceRuns(2);

          const alerts = await getAlerts();
          expect(instanceIdsWithStatus(alerts, 'recovered')).to.eql([]);
          expect(instanceIdsWithStatus(alerts, 'active')).to.eql(allHosts);
        } finally {
          await keepAlive.stop();
        }
      });
    });
  });
}
