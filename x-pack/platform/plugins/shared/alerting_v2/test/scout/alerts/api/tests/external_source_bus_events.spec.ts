/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { randomUUID } from 'crypto';
import { ALERTING_V2_EXPERIMENTAL_FEATURES_SETTING_ID } from '@kbn/alerting-v2-constants';
import type { CreateExternalSourceData } from '@kbn/alerting-v2-schemas';
import type { ApiClientFixture, KbnClient } from '@kbn/scout';
import { expect } from '@kbn/scout/api';
import type { AlertingApiServicesFixture } from '../fixtures';
import { apiTest, buildGroupHash, getInboundEventsUrl, testData } from '../fixtures';

const SPACE_ID = 'external-source-bus-events';
const DATADOG_CONNECTOR_TYPE_ID = '.datadog';
const INBOUND_EVENTS_API_VERSION = '2023-10-31';
const SCOPES = 'host:web-1';
const ROUTING_TAGS = ['scout-bus'];
const WRITE_TIMEOUT_MS = 30_000;
// The managed workflow is scheduled through Task Manager, so it can take longer than the bus.
const WORKFLOW_WRITE_TIMEOUT_MS = 90_000;

interface ExternalSourceWithToken {
  readonly id: string;
  readonly connectorId: string;
  readonly ingestToken: string;
}

const setExperimentalFeatures = (kbnClient: KbnClient, enabled: boolean) =>
  kbnClient.uiSettings.update(
    { [ALERTING_V2_EXPERIMENTAL_FEATURES_SETTING_ID]: enabled },
    { space: SPACE_ID }
  );

const createExternalSourceWithToken = async (
  apiServices: AlertingApiServicesFixture,
  data: CreateExternalSourceData
): Promise<ExternalSourceWithToken> => {
  const { id, connector_id: connectorId } = await apiServices.alertingV2.externalSources.create(
    data,
    { spaceId: SPACE_ID }
  );
  const ingestToken = await apiServices.alertingV2.externalSources.rotateIngestToken(connectorId, {
    spaceId: SPACE_ID,
  });
  return { id, connectorId, ingestToken };
};

const buildDatadogWebhookBody = (monitorId: string) => ({
  id: randomUUID(),
  monitor_id: monitorId,
  scopes: SCOPES,
  alert_transition: 'Triggered',
  title: `Scout monitor ${monitorId}`,
  message: 'CPU is high',
  severity: 'P2',
});

const postDatadogWebhook = async (
  apiClient: ApiClientFixture,
  { connectorId, ingestToken }: ExternalSourceWithToken,
  monitorId: string
): Promise<void> => {
  const response = await apiClient.post(
    getInboundEventsUrl(DATADOG_CONNECTOR_TYPE_ID, connectorId, SPACE_ID),
    {
      headers: {
        'elastic-api-version': INBOUND_EVENTS_API_VERSION,
        'content-type': 'application/json',
        authorization: `Bearer ${ingestToken}`,
      },
      body: buildDatadogWebhookBody(monitorId),
      responseType: 'json',
    }
  );
  expect(response).toHaveStatusCode(202);
};

/**
 * The `group_hash` the bus path writes for a Datadog monitor: the fingerprint starts with the
 * external source id, which keeps it apart from the managed workflow's series for the same monitor.
 */
const getBusGroupHash = (externalSourceId: string, monitorId: string): string =>
  buildGroupHash(`${SPACE_ID}:datadog:${externalSourceId}:${monitorId}:${SCOPES}`);

/** The `group_hash` the managed workflow `system-datadog-alert-translation` writes for the same monitor. */
const getWorkflowGroupHash = (monitorId: string): string =>
  buildGroupHash(`${SPACE_ID}:datadog:${monitorId}:${SCOPES}`);

const waitForEvent = async (
  apiServices: AlertingApiServicesFixture,
  groupHash: string,
  timeout: number = WRITE_TIMEOUT_MS
) => {
  await expect
    .poll(() => apiServices.alertingV2.ruleEvents.findByGroupHash(groupHash), {
      timeout,
      intervals: [1_000],
    })
    .toBeDefined();
  return apiServices.alertingV2.ruleEvents.findByGroupHash(groupHash);
};

apiTest.describe(
  'External source events from the event bus',
  { tag: testData.API_ENGINE_TAG },
  () => {
    apiTest.beforeAll(async ({ apiServices }) => {
      await apiServices.spaces.delete(SPACE_ID);
      await apiServices.spaces.create({ id: SPACE_ID, name: SPACE_ID });
    });

    apiTest.afterAll(async ({ apiServices }) => {
      await apiServices.alertingV2.externalSources.cleanUp();
      await apiServices.spaces.delete(SPACE_ID);
    });

    apiTest(
      'should write an active alert in the space where experimental features are on',
      async ({ apiClient, apiServices, kbnClient }) => {
        await setExperimentalFeatures(kbnClient, true);
        const externalSource = await createExternalSourceWithToken(apiServices, {
          type: 'datadog',
          kind: 'alert',
          metadata: { name: `Scout bus alert source ${randomUUID()}`, routing_tags: ROUTING_TAGS },
        });
        const monitorId = randomUUID();

        await postDatadogWebhook(apiClient, externalSource, monitorId);

        const event = await waitForEvent(
          apiServices,
          getBusGroupHash(externalSource.id, monitorId)
        );
        expect(event).toMatchObject({
          type: 'alert',
          source: 'datadog',
          status: 'breached',
          space_id: SPACE_ID,
          alert: { status: 'active' },
          routing: { tags: ROUTING_TAGS },
          data: { monitor_id: monitorId, scopes: SCOPES },
        });
      }
    );

    apiTest(
      'should write a signal for a signal external source',
      async ({ apiClient, apiServices, kbnClient }) => {
        await setExperimentalFeatures(kbnClient, true);
        const externalSource = await createExternalSourceWithToken(apiServices, {
          type: 'datadog',
          kind: 'signal',
          metadata: { name: `Scout bus signal source ${randomUUID()}` },
        });
        const monitorId = randomUUID();

        await postDatadogWebhook(apiClient, externalSource, monitorId);

        const event = await waitForEvent(
          apiServices,
          getBusGroupHash(externalSource.id, monitorId)
        );
        expect(event).toMatchObject({
          type: 'signal',
          source: 'datadog',
          status: 'breached',
          space_id: SPACE_ID,
          data: { monitor_id: monitorId, scopes: SCOPES },
        });
        expect(event?.alert).toBeUndefined();
      }
    );

    apiTest(
      'should ignore events in the space once experimental features are turned off',
      async ({ apiClient, apiServices, kbnClient }) => {
        await setExperimentalFeatures(kbnClient, true);
        const externalSource = await createExternalSourceWithToken(apiServices, {
          type: 'datadog',
          kind: 'alert',
          metadata: { name: `Scout bus toggled source ${randomUUID()}` },
        });
        const ignoredMonitorId = randomUUID();
        const writtenMonitorId = randomUUID();

        await setExperimentalFeatures(kbnClient, false);
        await postDatadogWebhook(apiClient, externalSource, ignoredMonitorId);

        // The managed workflow does not read the setting, so its event shows the webhook was
        // accepted and emitted.
        await waitForEvent(
          apiServices,
          getWorkflowGroupHash(ignoredMonitorId),
          WORKFLOW_WRITE_TIMEOUT_MS
        );

        // The subscriber handles one event at a time in publish order, so once the next event is
        // written, the ignored one has been handled too.
        await setExperimentalFeatures(kbnClient, true);
        await postDatadogWebhook(apiClient, externalSource, writtenMonitorId);
        await waitForEvent(apiServices, getBusGroupHash(externalSource.id, writtenMonitorId));

        expect(
          await apiServices.alertingV2.ruleEvents.findByGroupHash(
            getBusGroupHash(externalSource.id, ignoredMonitorId)
          )
        ).toBeUndefined();
      }
    );
  }
);
