/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { randomBytes, randomUUID } from 'crypto';
import { buildInboundEventsPath } from '@kbn/actions-plugin/common';
import type { ApiClientFixture } from '@kbn/scout';
import { expect } from '@kbn/scout/api';
import type { RuleEventsApiService } from '../../../common/services/rule_events_api_service';
import { apiTest, getConnectorUrl, testData } from '../fixtures';

const GRAFANA_CONNECTOR_TYPE_ID = '.grafana';
const GRAFANA_SOURCE = 'grafana';
const HUB_API_VERSION = '2023-10-31';
const POLL_OPTIONS = { timeout: 90_000, intervals: [2_000] };
// A test waits for up to three workflow runs, so the default 60 s test timeout would cut the polls short.
const TEST_TIMEOUT_MS = 3 * POLL_OPTIONS.timeout + 30_000;
// Grafana sends this zero time as `endsAt` while an alert is firing.
const GRAFANA_ZERO_TIME = '0001-01-01T00:00:00Z';

const buildGrafanaAlert = (alertName: string, overrides: Record<string, unknown> = {}) => ({
  status: 'firing',
  labels: { alertname: alertName, instance: 'web-01', severity: 'critical' },
  annotations: { summary: 'CPU above 90%', description: 'CPU stayed above 90% for 5 minutes' },
  startsAt: new Date(Date.now() - 120_000).toISOString(),
  endsAt: GRAFANA_ZERO_TIME,
  generatorURL: 'https://grafana.example.com/alerting/grafana/abc123/view',
  fingerprint: randomBytes(8).toString('hex'),
  silenceURL: 'https://grafana.example.com/alerting/silence/new',
  dashboardURL: 'https://grafana.example.com/d/dash',
  panelURL: 'https://grafana.example.com/d/dash?viewPanel=1',
  valueString: '[ var=A value=95 ]',
  ...overrides,
});

const buildNotification = (
  alerts: Array<Record<string, unknown>>,
  overrides: Record<string, unknown> = {}
) => ({
  receiver: 'kibana',
  status: alerts.every(({ status }) => status === 'resolved') ? 'resolved' : 'firing',
  alerts,
  ...overrides,
});

/** Polls until `count` alert events carry the alert name, then returns them ordered by `@timestamp`. */
const waitForAlertEvents = async (
  ruleEvents: RuleEventsApiService,
  alertName: string,
  count: number
) => {
  let events: Awaited<ReturnType<RuleEventsApiService['findBySource']>> = [];
  await expect
    .poll(async () => {
      events = await ruleEvents.findBySource(GRAFANA_SOURCE, { data: { rule_name: alertName } });
      return events.length;
    }, POLL_OPTIONS)
    .toBe(count);
  return events;
};

apiTest.describe('Grafana inbound alert events', { tag: testData.API_ENGINE_TAG }, () => {
  let connectorId: string;
  let ingestToken: string;
  const alertNames: string[] = [];

  const newAlertName = () => {
    const alertName = `scout-grafana-${randomUUID()}`;
    alertNames.push(alertName);
    return alertName;
  };

  apiTest.setTimeout(TEST_TIMEOUT_MS);

  const postHub = (apiClient: ApiClientFixture, body: unknown, token: string = ingestToken) =>
    apiClient.post(
      buildInboundEventsPath({ connectorTypeId: GRAFANA_CONNECTOR_TYPE_ID, connectorId }),
      {
        headers: {
          'kbn-xsrf': 'true',
          'elastic-api-version': HUB_API_VERSION,
          Authorization: `Bearer ${token}`,
        },
        body,
        responseType: 'json',
      }
    );

  apiTest.beforeAll(async ({ kbnClient }) => {
    // Receive-only connector: with outbound actions off, no base URL or service account token is needed.
    const created = await kbnClient.request<{ id: string }>({
      method: 'POST',
      path: '/api/actions/connector',
      body: {
        name: `Grafana inbound ${randomUUID()}`,
        connector_type_id: GRAFANA_CONNECTOR_TYPE_ID,
        config: {},
        secrets: {},
        is_inbound_events_enabled: true,
        is_outbound_actions_enabled: false,
      },
    });
    connectorId = created.data.id;

    const minted = await kbnClient.request<{ ingest_token?: string }>({
      method: 'POST',
      path: `/internal/actions/connector/${connectorId}/_rotate_event_token`,
    });
    if (!minted.data.ingest_token) {
      throw new Error('Rotate did not return an ingest token');
    }
    ingestToken = minted.data.ingest_token;
  });

  apiTest.afterAll(async ({ kbnClient, apiServices }) => {
    if (connectorId) {
      await kbnClient.request({
        method: 'DELETE',
        path: getConnectorUrl(connectorId),
        ignoreErrors: [404],
      });
    }
    // Only the alerts of this run: other suites and spaces share the data stream.
    for (const alertName of alertNames) {
      await apiServices.alertingV2.ruleEvents.cleanUp({
        source: GRAFANA_SOURCE,
        data: { rule_name: alertName },
      });
    }
  });

  apiTest(
    'creates an active alert event at startsAt, then recovers it at endsAt in the same episode',
    async ({ apiClient, apiServices }) => {
      const { ruleEvents } = apiServices.alertingV2;
      const alertName = newAlertName();
      const startsAt = new Date(Date.now() - 120_000).toISOString();
      const endsAt = new Date(Date.now() - 60_000).toISOString();
      const firing = buildGrafanaAlert(alertName, { startsAt });

      const response = await postHub(apiClient, buildNotification([firing]));
      expect(response).toHaveStatusCode(202);
      expect(response.body).toStrictEqual({ ok: true });

      const [created] = await waitForAlertEvents(ruleEvents, alertName, 1);
      expect(created).toMatchObject({
        '@timestamp': startsAt,
        source: GRAFANA_SOURCE,
        type: 'alert',
        status: 'breached',
        alert: { status: 'active' },
        data: {
          rule_name: alertName,
          message: 'CPU above 90%',
          source_alert_url: firing.generatorURL,
          priority: 'critical',
          labels: firing.labels,
          receiver: 'kibana',
        },
      });
      expect(created.rule).toBeUndefined();

      expect(
        await postHub(
          apiClient,
          buildNotification([{ ...firing, status: 'resolved', startsAt, endsAt }])
        )
      ).toHaveStatusCode(202);
      const [, closed] = await waitForAlertEvents(ruleEvents, alertName, 2);

      expect(closed).toMatchObject({
        '@timestamp': endsAt,
        group_hash: created.group_hash,
        status: 'recovered',
        alert: { id: created.alert?.id, status: 'inactive' },
      });
    }
  );

  apiTest(
    'keeps repeat firing notifications for one alert in one episode',
    async ({ apiClient, apiServices }) => {
      const { ruleEvents } = apiServices.alertingV2;
      const alertName = newAlertName();
      const firing = buildGrafanaAlert(alertName);

      expect(await postHub(apiClient, buildNotification([firing]))).toHaveStatusCode(202);
      await waitForAlertEvents(ruleEvents, alertName, 1);

      expect(await postHub(apiClient, buildNotification([firing]))).toHaveStatusCode(202);
      const [first, second] = await waitForAlertEvents(ruleEvents, alertName, 2);

      expect(second).toMatchObject({
        group_hash: first.group_hash,
        alert: { id: first.alert?.id, status: 'active' },
      });
    }
  );

  apiTest(
    'writes one alert event per alert in a grouped notification',
    async ({ apiClient, apiServices }) => {
      const { ruleEvents } = apiServices.alertingV2;
      const alertName = newAlertName();
      const alerts = ['web-01', 'web-02'].map((instance) =>
        buildGrafanaAlert(alertName, { labels: { alertname: alertName, instance } })
      );

      expect(await postHub(apiClient, buildNotification(alerts))).toHaveStatusCode(202);
      const events = await waitForAlertEvents(ruleEvents, alertName, 2);

      expect(
        events.map(({ data }) => (data?.labels as { instance: string }).instance).sort()
      ).toStrictEqual(['web-01', 'web-02']);
      const [first, second] = events;
      expect(first.group_hash).not.toBe(second.group_hash);
      expect(first.alert?.id).not.toBe(second.alert?.id);
    }
  );

  apiTest(
    'accepts a notification without alerts but writes no alert event for it',
    async ({ apiClient, apiServices }) => {
      const { ruleEvents } = apiServices.alertingV2;
      const emptyMarker = newAlertName();

      const emptyResponse = await postHub(
        apiClient,
        buildNotification([], { title: emptyMarker, message: emptyMarker })
      );
      expect(emptyResponse).toHaveStatusCode(202);
      expect(emptyResponse.body).toStrictEqual({ ok: true });

      // Positive control posted after the empty one: once it is written, the empty
      // notification has had the same chance to be processed.
      const controlName = newAlertName();
      expect(
        await postHub(apiClient, buildNotification([buildGrafanaAlert(controlName)]))
      ).toHaveStatusCode(202);
      await waitForAlertEvents(ruleEvents, controlName, 1);

      const emptyEvents = await ruleEvents.findBySource(GRAFANA_SOURCE, {
        data: { rule_name: emptyMarker },
      });
      expect(emptyEvents).toHaveLength(0);
    }
  );

  apiTest('rejects a notification with a wrong ingest token', async ({ apiClient }) => {
    const response = await postHub(
      apiClient,
      buildNotification([buildGrafanaAlert(randomUUID())]),
      `${randomUUID()}.${randomUUID()}`
    );
    expect(response).toHaveStatusCode(404);
  });
});
