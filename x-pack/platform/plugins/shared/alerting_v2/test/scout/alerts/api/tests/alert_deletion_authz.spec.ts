/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { expect } from '@kbn/scout/api';
import type { ApiClientFixture, KibanaRole, RequestAuthFixture } from '@kbn/scout';
import {
  ALERTING_V2_ALERTS_ALL_ROLE,
  ALERTING_V2_ALERTS_MINIMAL_ALL_ROLE,
  ALERTING_V2_ALERTS_READ_ROLE,
  apiTest,
  getAlertDeletionLastRunUrl,
  getAlertDeletionPreviewUrl,
  getAlertDeletionUrl,
  NO_ACCESS_ROLE,
  testData,
} from '../fixtures';

const SPACE_ID = 'alert-deletion-authz';
const THRESHOLDS = { inactive_alert_delete_threshold: 7 };

const callRoutes = async (apiClient: ApiClientFixture, headers: Record<string, string>) => ({
  preview: await apiClient.get(getAlertDeletionPreviewUrl(SPACE_ID, THRESHOLDS), { headers }),
  lastRun: await apiClient.get(getAlertDeletionLastRunUrl(SPACE_ID), { headers }),
  run: await apiClient.post(getAlertDeletionUrl(SPACE_ID), { headers, body: THRESHOLDS }),
});

const getHeaders = async (
  requestAuth: RequestAuthFixture,
  role: KibanaRole
): Promise<Record<string, string>> => {
  const { apiKeyHeader } = await requestAuth.getApiKeyForCustomRole(role);
  return { ...testData.COMMON_HEADERS, ...apiKeyHeader };
};

apiTest.describe('Alert deletion API authorization', { tag: testData.API_ENGINE_TAG }, () => {
  apiTest.beforeAll(async ({ apiServices }) => {
    await apiServices.spaces.delete(SPACE_ID);
    await apiServices.spaces.create({ id: SPACE_ID, name: SPACE_ID });
  });

  apiTest.afterAll(async ({ apiServices }) => {
    apiTest.setTimeout(testData.ALERT_DELETION_TEST_TIMEOUT_MS);
    await apiServices.alertingV2.alertDeletion.waitForIdle(SPACE_ID);
    await apiServices.spaces.delete(SPACE_ID);
  });

  apiTest(
    'Alerts All includes the Alert deletion All privilege',
    async ({ apiClient, apiServices, requestAuth }) => {
      apiTest.setTimeout(testData.ALERT_DELETION_TEST_TIMEOUT_MS);
      const headers = await getHeaders(requestAuth, ALERTING_V2_ALERTS_ALL_ROLE);
      const sinceMs = Date.now();

      const { preview, lastRun, run } = await callRoutes(apiClient, headers);

      expect(preview).toHaveStatusCode(200);
      expect(lastRun).toHaveStatusCode(200);
      expect(run).toHaveStatusCode(204);
      await apiServices.alertingV2.alertDeletion.waitForRun(SPACE_ID, sinceMs);
    }
  );

  apiTest(
    'Alerts Read includes the Alert deletion Read privilege, which cannot run a deletion',
    async ({ apiClient, requestAuth }) => {
      const headers = await getHeaders(requestAuth, ALERTING_V2_ALERTS_READ_ROLE);

      const { preview, lastRun, run } = await callRoutes(apiClient, headers);

      expect(preview).toHaveStatusCode(200);
      expect(lastRun).toHaveStatusCode(200);
      expect(run).toHaveStatusCode(403);
    }
  );

  apiTest(
    'Alerts All without the Alert deletion sub-feature gets 403',
    async ({ apiClient, requestAuth }) => {
      const headers = await getHeaders(requestAuth, ALERTING_V2_ALERTS_MINIMAL_ALL_ROLE);

      const { preview, lastRun, run } = await callRoutes(apiClient, headers);

      expect(preview).toHaveStatusCode(403);
      expect(lastRun).toHaveStatusCode(403);
      expect(run).toHaveStatusCode(403);
    }
  );

  apiTest('no alerting_v2 privileges gets 403', async ({ apiClient, requestAuth }) => {
    const headers = await getHeaders(requestAuth, NO_ACCESS_ROLE);

    const { preview, lastRun, run } = await callRoutes(apiClient, headers);

    expect(preview).toHaveStatusCode(403);
    expect(lastRun).toHaveStatusCode(403);
    expect(run).toHaveStatusCode(403);
  });
});
