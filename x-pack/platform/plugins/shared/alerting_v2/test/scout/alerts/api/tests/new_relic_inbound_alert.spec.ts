/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { randomUUID } from 'crypto';
import { buildInboundEventsPath } from '@kbn/actions-plugin/common';
import type { ApiClientFixture } from '@kbn/scout';
import { expect } from '@kbn/scout/api';
import type { RuleEventsApiService } from '../../../common/services/rule_events_api_service';
import { apiTest, getConnectorUrl, testData } from '../fixtures';

const NEW_RELIC_CONNECTOR_TYPE_ID = '.new_relic';
const NEW_RELIC_SOURCE = 'new_relic';
const HUB_API_VERSION = '2023-10-31';
const POLL_OPTIONS = { timeout: 90_000, intervals: [2_000] };
// A test waits for up to three workflow runs, so the default 60 s test timeout would cut the polls short.
const TEST_TIMEOUT_MS = 3 * POLL_OPTIONS.timeout + 30_000;

const buildIssuePayload = (issueId: string, overrides: Record<string, unknown> = {}) => ({
  id: issueId,
  issueUrl: `https://one.newrelic.com/alerts-ai/issues/${issueId}`,
  title: `High CPU on web-01 (${issueId})`,
  priority: 'CRITICAL',
  impactedEntities: ['web-01', 'db-02'],
  totalIncidents: 1,
  state: 'ACTIVATED',
  trigger: 'STATE_CHANGE',
  isCorrelated: false,
  alertPolicyNames: ['Scout policy'],
  alertConditionNames: ['Scout CPU condition'],
  workflowName: 'Scout workflow',
  ...overrides,
});

/** Polls until the issue has `count` alert events, then returns them ordered by `@timestamp`. */
const waitForIssueEvents = async (
  ruleEvents: RuleEventsApiService,
  issueId: string,
  count: number
) => {
  let events: Awaited<ReturnType<RuleEventsApiService['findBySource']>> = [];
  await expect
    .poll(async () => {
      events = await ruleEvents.findBySource(NEW_RELIC_SOURCE, { data: { issue_id: issueId } });
      return events.length;
    }, POLL_OPTIONS)
    .toBe(count);
  return events;
};

apiTest.describe('New Relic inbound alert events', { tag: testData.API_ENGINE_TAG }, () => {
  let connectorId: string;
  let ingestToken: string;
  const issueIds: string[] = [];

  const newIssueId = () => {
    const issueId = randomUUID();
    issueIds.push(issueId);
    return issueId;
  };

  apiTest.setTimeout(TEST_TIMEOUT_MS);

  const postHub = (apiClient: ApiClientFixture, body: unknown, token: string = ingestToken) =>
    apiClient.post(
      buildInboundEventsPath({ connectorTypeId: NEW_RELIC_CONNECTOR_TYPE_ID, connectorId }),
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
    // Receive-only connector: with outbound actions off, no account, region or API key is needed.
    const created = await kbnClient.request<{ id: string }>({
      method: 'POST',
      path: '/api/actions/connector',
      body: {
        name: `New Relic inbound ${randomUUID()}`,
        connector_type_id: NEW_RELIC_CONNECTOR_TYPE_ID,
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
    // Only the issues of this run: other suites and spaces share the data stream.
    for (const issueId of issueIds) {
      await apiServices.alertingV2.ruleEvents.cleanUp({
        source: NEW_RELIC_SOURCE,
        data: { issue_id: issueId },
      });
    }
  });

  apiTest(
    'creates an active alert event, then adds repeat and CLOSED notifications to the same series',
    async ({ apiClient, apiServices }) => {
      const { ruleEvents } = apiServices.alertingV2;
      const issueId = newIssueId();
      const payload = buildIssuePayload(issueId);

      const response = await postHub(apiClient, payload);
      expect(response).toHaveStatusCode(202);
      expect(response.body).toStrictEqual({ ok: true });

      const [created] = await waitForIssueEvents(ruleEvents, issueId, 1);
      expect(created).toMatchObject({
        source: NEW_RELIC_SOURCE,
        type: 'alert',
        status: 'breached',
        alert: { status: 'active' },
        data: {
          rule_name: payload.title,
          source_alert_url: payload.issueUrl,
          issue_id: issueId,
          state: 'ACTIVATED',
          priority: 'CRITICAL',
          trigger: 'STATE_CHANGE',
          impacted_entities: payload.impactedEntities,
          alert_policy_names: payload.alertPolicyNames,
          alert_condition_names: payload.alertConditionNames,
        },
      });
      expect(created.rule).toBeUndefined();

      expect(
        await postHub(apiClient, buildIssuePayload(issueId, { trigger: 'INCIDENT_ADDED' }))
      ).toHaveStatusCode(202);
      await waitForIssueEvents(ruleEvents, issueId, 2);

      expect(
        await postHub(
          apiClient,
          buildIssuePayload(issueId, { state: 'CLOSED', trigger: 'INCIDENT_CLOSED' })
        )
      ).toHaveStatusCode(202);
      const [, repeated, closed] = await waitForIssueEvents(ruleEvents, issueId, 3);

      expect(repeated).toMatchObject({
        group_hash: created.group_hash,
        alert: { id: created.alert?.id, status: 'active' },
        data: { trigger: 'INCIDENT_ADDED' },
      });
      expect(closed).toMatchObject({
        group_hash: created.group_hash,
        status: 'recovered',
        alert: { id: created.alert?.id, status: 'inactive' },
        data: { state: 'CLOSED' },
      });
    }
  );

  apiTest(
    'orders alert events by the New Relic updatedAt so a late ACTIVATED does not reopen a CLOSED issue',
    async ({ apiClient, apiServices }) => {
      const { ruleEvents } = apiServices.alertingV2;
      const issueId = newIssueId();
      const activatedAt = Date.now() - 120_000;
      const closedAt = activatedAt + 60_000;

      // The CLOSED notification is processed first, the older ACTIVATED one after it.
      expect(
        await postHub(
          apiClient,
          buildIssuePayload(issueId, {
            state: 'CLOSED',
            trigger: 'INCIDENT_CLOSED',
            updatedAt: closedAt,
          })
        )
      ).toHaveStatusCode(202);
      await waitForIssueEvents(ruleEvents, issueId, 1);

      expect(
        await postHub(apiClient, buildIssuePayload(issueId, { updatedAt: activatedAt }))
      ).toHaveStatusCode(202);
      // Events come back ordered by `@timestamp`, so the last one is the latest state of the issue.
      const [activated, closed] = await waitForIssueEvents(ruleEvents, issueId, 2);

      expect(activated).toMatchObject({
        '@timestamp': new Date(activatedAt).toISOString(),
        alert: { status: 'active' },
        data: { state: 'ACTIVATED' },
      });
      expect(closed).toMatchObject({
        '@timestamp': new Date(closedAt).toISOString(),
        group_hash: activated.group_hash,
        alert: { status: 'inactive' },
        data: { state: 'CLOSED' },
      });
      // The late ACTIVATED joins the closed episode, so no second, active episode is left.
      expect(activated.alert?.id).toBe(closed.alert?.id);
    }
  );

  apiTest(
    'keeps notifications sent at the same time for one issue in one episode',
    async ({ apiClient, apiServices }) => {
      const { ruleEvents } = apiServices.alertingV2;
      const issueId = newIssueId();
      const activatedAt = Date.now() - 60_000;

      const responses = await Promise.all([
        postHub(apiClient, buildIssuePayload(issueId, { updatedAt: activatedAt })),
        postHub(
          apiClient,
          buildIssuePayload(issueId, { trigger: 'INCIDENT_ADDED', updatedAt: activatedAt + 1 })
        ),
      ]);
      for (const response of responses) {
        expect(response).toHaveStatusCode(202);
      }
      await waitForIssueEvents(ruleEvents, issueId, 2);

      expect(
        await postHub(
          apiClient,
          buildIssuePayload(issueId, {
            state: 'CLOSED',
            trigger: 'INCIDENT_CLOSED',
            updatedAt: activatedAt + 30_000,
          })
        )
      ).toHaveStatusCode(202);
      const [first, second, closed] = await waitForIssueEvents(ruleEvents, issueId, 3);

      expect(second.alert?.id).toBe(first.alert?.id);
      expect(closed).toMatchObject({ alert: { id: first.alert?.id, status: 'inactive' } });
    }
  );

  apiTest(
    'accepts a notification without an issue id but writes no alert event for it',
    async ({ apiClient, apiServices }) => {
      const { ruleEvents } = apiServices.alertingV2;
      const invalidMarker = randomUUID();
      // `undefined` is dropped from the JSON body, so the hub receives no `id`.
      const invalidPayload = buildIssuePayload(randomUUID(), {
        id: undefined,
        title: invalidMarker,
      });

      const invalidResponse = await postHub(apiClient, invalidPayload);
      expect(invalidResponse).toHaveStatusCode(202);
      expect(invalidResponse.body).toStrictEqual({ ok: true });

      // Positive control posted after the invalid one: once it is written, the invalid
      // notification has had the same chance to be processed.
      const controlIssueId = newIssueId();
      expect(await postHub(apiClient, buildIssuePayload(controlIssueId))).toHaveStatusCode(202);
      await waitForIssueEvents(ruleEvents, controlIssueId, 1);

      const invalidEvents = await ruleEvents.findBySource(NEW_RELIC_SOURCE, {
        data: { rule_name: invalidMarker },
      });
      expect(invalidEvents).toHaveLength(0);
    }
  );

  apiTest('rejects a notification with a wrong ingest token', async ({ apiClient }) => {
    const response = await postHub(
      apiClient,
      buildIssuePayload(randomUUID()),
      `${randomUUID()}.${randomUUID()}`
    );
    expect(response).toHaveStatusCode(404);
  });
});
