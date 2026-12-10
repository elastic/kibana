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
  let originalQueryDelay: number;

  describe('LAST VALUE WHEN NO DOCUMENT IN THE CURRENT WINDOW HAS THE METRIC FIELD', function () {
    const CUSTOM_THRESHOLD_RULE_ALERT_INDEX = '.alerts-observability.threshold.alerts-default';
    const METRIC_FIELD = 'system.filesystem.used.pct';
    const ruleIds: string[] = [];
    const indices: string[] = [];
    const dataViewIds: string[] = [];

    const indexDocsFor = async (index: string, docs: HostDoc[]) => {
      await esClient.bulk({
        refresh: true,
        operations: docs.flatMap(({ host, usedPct }) => [
          { index: { _index: index } },
          {
            '@timestamp': new Date().toISOString(),
            host: { name: host },
            ...(usedPct === undefined
              ? {}
              : { system: { filesystem: { used: { pct: usedPct } } } }),
          },
        ]),
      });
    };

    const startKeepAlive = (index: string, docs: HostDoc[]) => {
      let stopped = false;
      const loopPromise = (async () => {
        while (!stopped) {
          await indexDocsFor(index, docs);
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

    const forceRuns = (ruleId: string, numOfRuns: number) =>
      alertingApi.helpers.waitForNumRuleRuns({
        roleAuthc,
        ruleId,
        numOfRuns,
        esClient,
        testStart: new Date(),
        retryOptions: { retryDelay: 5000 },
      });

    const getAlerts = async (ruleId: string) => {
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

    const waitForActiveAlerts = async (ruleId: string, hosts: string[]) => {
      for (const host of hosts) {
        await alertingApi.waitForAlertInIndex({
          indexName: CUSTOM_THRESHOLD_RULE_ALERT_INDEX,
          ruleId,
          filters: [{ term: { 'kibana.alert.instance.id': host } }],
        });
      }
    };

    const createIndexAndDataView = async (index: string, dataViewId: string) => {
      await esClient.indices.create({
        index,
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
      indices.push(index);
      await dataViewApi.create({
        name: `${dataViewId}-name`,
        id: dataViewId,
        title: index,
        roleAuthc,
      });
      dataViewIds.push(dataViewId);
    };

    const getExecutionOutcomes = async (ruleId: string) => {
      const response = await esClient.search({
        index: '.kibana-event-log-*',
        size: 100,
        _source: ['event.outcome'],
        query: {
          bool: {
            filter: [{ term: { 'rule.id': ruleId } }, { term: { 'event.action': 'execute' } }],
          },
        },
      });
      return response.hits.hits.map(
        (hit) => (hit._source as { event?: { outcome?: string } }).event?.outcome
      );
    };

    const createRule = async (
      name: string,
      dataViewId: string,
      timeSize: number,
      {
        grouped,
        noDataBehavior,
      }: { grouped: boolean; noDataBehavior: 'remainActive' | 'alertOnNoData' } = {
        grouped: true,
        noDataBehavior: 'remainActive',
      }
    ) => {
      const createdRule = await alertingApi.createRule({
        roleAuthc,
        tags: ['observability'],
        consumer: 'logs',
        name,
        ruleTypeId: OBSERVABILITY_THRESHOLD_RULE_TYPE_ID,
        schedule: { interval: '1m' },
        params: {
          criteria: [
            {
              comparator: COMPARATORS.GREATER_THAN,
              threshold: [0.5],
              timeSize,
              timeUnit: 'm',
              metrics: [{ name: 'A', field: METRIC_FIELD, aggType: Aggregators.LAST_VALUE }],
            },
          ],
          ...(grouped ? { groupBy: ['host.name'] } : {}),
          noDataBehavior,
          alertOnNoData: true,
          alertOnGroupDisappear: false,
          searchConfiguration: {
            query: { query: '', language: 'kuery' },
            index: dataViewId,
          },
        },
      });
      ruleIds.push(createdRule.id);
      return createdRule.id;
    };

    const setQueryDelay = (delay: number) =>
      supertestWithoutAuth
        .post('/internal/alerting/rules/settings/_query_delay')
        .set(internalReqHeader)
        .set(roleAuthc.apiKeyHeader)
        .send({ delay })
        .expect(200);

    before(async () => {
      roleAuthc = await samlAuth.createM2mApiKeyWithRoleScope('admin');
      internalReqHeader = samlAuth.getInternalRequestHeader();

      // Serverless defaults to a 15s query delay, which shifts the evaluated window back from the
      // run start while the missing-group lookback stays anchored on it. A host that stops reporting
      // can then fall in the gap and never be tracked as missing. That lookback gap is independent
      // of the last_value fix, so these tests run without a delay.
      const { body } = await supertestWithoutAuth
        .get('/internal/alerting/rules/settings/_query_delay')
        .set(internalReqHeader)
        .set(roleAuthc.apiKeyHeader)
        .expect(200);
      originalQueryDelay = body.delay;
      await setQueryDelay(0);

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
    });

    after(async () => {
      for (const ruleId of ruleIds) {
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
      for (const id of dataViewIds) {
        await dataViewApi.delete({ id, roleAuthc });
      }
      await esDeleteAllIndices(indices);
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
      await setQueryDelay(originalQueryDelay);
      await samlAuth.invalidateM2mApiKeyWithRoleScope(roleAuthc);
    });

    describe('A group whose documents in the current window have no value for the metric', () => {
      const INDEX_NAME = 'kbn-ftr-custom-threshold-last-value-missing-field';
      const DATA_VIEW_ID = 'data-view-id-last-value-missing-field';
      const healthyHosts: HostDoc[] = [
        { host: 'host-a', usedPct: 0.56 },
        { host: 'host-b', usedPct: 0.56 },
      ];
      const hostWithoutMetric: HostDoc = { host: 'host-e' };
      let ruleId: string;

      before(async () => {
        await createIndexAndDataView(INDEX_NAME, DATA_VIEW_ID);
      });

      it('creates a grouped last_value rule with remainActive', async () => {
        ruleId = await createRule('Last value, group without the metric field', DATA_VIEW_ID, 5);
        expect(ruleId).not.to.be(undefined);
      });

      it('opens an alert for each host that reports the metric', async function () {
        this.timeout(420000);

        await indexDocsFor(INDEX_NAME, healthyHosts);
        const keepAlive = startKeepAlive(INDEX_NAME, healthyHosts);
        try {
          await forceRuns(ruleId, 2);
          await waitForActiveAlerts(ruleId, ['host-a', 'host-b']);

          expect(instanceIdsWithStatus(await getAlerts(ruleId), 'active')).to.eql([
            'host-a',
            'host-b',
          ]);
        } finally {
          await keepAlive.stop();
        }
      });

      it('keeps those alerts active while another host reports documents without the metric field', async function () {
        this.timeout(420000);

        const docsWithGap = [...healthyHosts, hostWithoutMetric];
        await indexDocsFor(INDEX_NAME, docsWithGap);
        const keepAlive = startKeepAlive(INDEX_NAME, docsWithGap);
        try {
          await forceRuns(ruleId, 3);

          const alerts = await getAlerts(ruleId);
          expect(instanceIdsWithStatus(alerts, 'recovered')).to.eql([]);
          expect(instanceIdsWithStatus(alerts, 'active')).to.eql(['host-a', 'host-b']);
        } finally {
          await keepAlive.stop();
        }
      });
    });

    describe('A group with documents in the previous window but none in the current window', () => {
      const INDEX_NAME = 'kbn-ftr-custom-threshold-last-value-previous-window-only';
      const DATA_VIEW_ID = 'data-view-id-last-value-previous-window-only';
      const allHosts = ['host-a', 'host-b', 'host-c'];
      const reportingHosts = ['host-a', 'host-b'];
      // host-c stops reporting. With a 1 minute window and a 1 minute schedule, its last documents
      // fall in the previous window (inside the search range) for one run, then leave the range.
      const STOPPED_FOR_MS = 150000;
      const toDocs = (hosts: string[]): HostDoc[] => hosts.map((host) => ({ host, usedPct: 0.56 }));
      let ruleId: string;

      before(async () => {
        await createIndexAndDataView(INDEX_NAME, DATA_VIEW_ID);
      });

      it('creates a grouped last_value rule with remainActive and a 1 minute window', async () => {
        ruleId = await createRule('Last value, group in the previous window only', DATA_VIEW_ID, 1);
        expect(ruleId).not.to.be(undefined);
      });

      it('opens an alert for each host', async function () {
        this.timeout(420000);

        await indexDocsFor(INDEX_NAME, toDocs(allHosts));
        const keepAlive = startKeepAlive(INDEX_NAME, toDocs(allHosts));
        try {
          await forceRuns(ruleId, 2);
          await waitForActiveAlerts(ruleId, allHosts);

          expect(instanceIdsWithStatus(await getAlerts(ruleId), 'active')).to.eql(allHosts);
        } finally {
          await keepAlive.stop();
        }
      });

      it('keeps every alert active, including the stopped host, while its documents are only in the previous window and after they leave the search range', async function () {
        this.timeout(600000);

        const keepAlive = startKeepAlive(INDEX_NAME, toDocs(reportingHosts));
        try {
          await new Promise((resolve) => setTimeout(resolve, STOPPED_FOR_MS));
          await forceRuns(ruleId, 2);

          const alerts = await getAlerts(ruleId);
          expect(instanceIdsWithStatus(alerts, 'recovered')).to.eql([]);
          expect(instanceIdsWithStatus(alerts, 'active')).to.eql(allHosts);
        } finally {
          await keepAlive.stop();
        }
      });
    });

    describe('An ungrouped rule whose documents in the current window have no value for the metric', () => {
      const INDEX_NAME = 'kbn-ftr-custom-threshold-last-value-ungrouped';
      const DATA_VIEW_ID = 'data-view-id-last-value-ungrouped';
      const docsWithoutMetric: HostDoc[] = [{ host: 'host-a' }];
      let ruleId: string;

      before(async () => {
        await createIndexAndDataView(INDEX_NAME, DATA_VIEW_ID);
      });

      it('creates an ungrouped last_value rule that alerts on no data', async () => {
        ruleId = await createRule(
          'Last value, ungrouped without the metric field',
          DATA_VIEW_ID,
          1,
          {
            grouped: false,
            noDataBehavior: 'alertOnNoData',
          }
        );
        expect(ruleId).not.to.be(undefined);
      });

      it('reports no data instead of failing the run', async function () {
        this.timeout(420000);

        await indexDocsFor(INDEX_NAME, docsWithoutMetric);
        const keepAlive = startKeepAlive(INDEX_NAME, docsWithoutMetric);
        try {
          await forceRuns(ruleId, 2);
          await alertingApi.waitForAlertInIndex({
            indexName: CUSTOM_THRESHOLD_RULE_ALERT_INDEX,
            ruleId,
            filters: [{ term: { 'kibana.alert.instance.id': '*' } }],
          });

          expect(instanceIdsWithStatus(await getAlerts(ruleId), 'active')).to.eql(['*']);

          const outcomes = await getExecutionOutcomes(ruleId);
          expect(outcomes.length).to.be.greaterThan(0);
          expect(outcomes).not.to.contain('failure');
        } finally {
          await keepAlive.stop();
        }
      });
    });
  });
}
