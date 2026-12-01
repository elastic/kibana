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

interface HostDoc {
  host: string;
  usedPct?: number;
}

export default function ({ getService }: DeploymentAgnosticFtrProviderContext) {
  const esClient = getService('es');
  const supertestWithoutAuth = getService('supertestWithoutAuth');
  const esDeleteAllIndices = getService('esDeleteAllIndices');
  const alertingApi = getService('alertingApi');
  const dataViewApi = getService('dataViewApi');
  const samlAuth = getService('samlAuth');
  let roleAuthc: RoleCredentials;
  let internalReqHeader: InternalRequestHeader;

  describe('LAST VALUE GROUP WITHOUT THE METRIC FIELD', function () {
    const CUSTOM_THRESHOLD_RULE_ALERT_INDEX = '.alerts-observability.threshold.alerts-default';
    const INDEX_NAME = 'kbn-ftr-custom-threshold-last-value-missing-field';
    const DATA_VIEW_NAME = 'last-value-missing-field-pattern-name';
    const DATA_VIEW_ID = 'data-view-id-last-value-missing-field';
    const METRIC_FIELD = 'system.filesystem.used.pct';

    const healthyHosts: HostDoc[] = [
      { host: 'host-a', usedPct: 0.56 },
      { host: 'host-b', usedPct: 0.56 },
    ];
    const hostWithoutMetric: HostDoc = { host: 'host-e' };

    let ruleId: string;

    const indexDocsFor = async (docs: HostDoc[]) => {
      await esClient.bulk({
        refresh: true,
        operations: docs.flatMap(({ host, usedPct }) => [
          { index: { _index: INDEX_NAME } },
          {
            '@timestamp': new Date().toISOString(),
            host: { name: host },
            ...(usedPct === undefined ? {} : { system: { filesystem: { used: { pct: usedPct } } } }),
          },
        ]),
      });
    };

    const startKeepAlive = (docs: HostDoc[]) => {
      let stopped = false;
      const loopPromise = (async () => {
        while (!stopped) {
          await indexDocsFor(docs);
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
          name: 'Last value, host without the metric field',
          ruleTypeId: OBSERVABILITY_THRESHOLD_RULE_TYPE_ID,
          schedule: { interval: '1m' },
          params: {
            criteria: [
              {
                comparator: COMPARATORS.GREATER_THAN,
                threshold: [0.5],
                timeSize: 5,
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

      it('opens an alert for each host that reports the metric', async function () {
        this.timeout(420000);

        await indexDocsFor(healthyHosts);
        const keepAlive = startKeepAlive(healthyHosts);
        try {
          await forceRuns(2);
          for (const { host } of healthyHosts) {
            await alertingApi.waitForAlertInIndex({
              indexName: CUSTOM_THRESHOLD_RULE_ALERT_INDEX,
              ruleId,
              filters: [{ term: { 'kibana.alert.instance.id': host } }],
            });
          }

          const alerts = await getAlerts();
          expect(alerts.map((alert) => alert['kibana.alert.instance.id']).sort()).to.eql([
            'host-a',
            'host-b',
          ]);
          alerts.forEach((alert) => expect(alert).property('kibana.alert.status', 'active'));
        } finally {
          await keepAlive.stop();
        }
      });

      it('keeps those alerts active while another host reports documents without the metric field', async function () {
        this.timeout(420000);

        const docsWithGap = [...healthyHosts, hostWithoutMetric];
        await indexDocsFor(docsWithGap);
        const keepAlive = startKeepAlive(docsWithGap);
        try {
          await forceRuns(3);

          const alerts = await getAlerts();
          const recovered = alerts
            .filter((alert) => alert['kibana.alert.status'] === 'recovered')
            .map((alert) => alert['kibana.alert.instance.id']);
          const active = alerts
            .filter((alert) => alert['kibana.alert.status'] === 'active')
            .map((alert) => alert['kibana.alert.instance.id'])
            .sort();

          expect(recovered).to.eql([]);
          expect(active).to.eql(['host-a', 'host-b']);
        } finally {
          await keepAlive.stop();
        }
      });
    });
  });
}
