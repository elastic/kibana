/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { expect } from '@kbn/scout/api';
import {
  ALERTING_V2_ALERTS_ALL_ROLE,
  apiTest,
  getAlertDeletionLastRunUrl,
  getAlertDeletionPreviewUrl,
  getAlertDeletionUrl,
  testData,
} from '../fixtures';

const SPACE_ID = 'alert-deletion-run';

apiTest.describe('Alert deletion run API', { tag: testData.API_ENGINE_TAG }, () => {
  let writerHeaders: Record<string, string>;

  apiTest.beforeAll(async ({ requestAuth, apiServices }) => {
    const credentials = await requestAuth.getApiKeyForCustomRole(ALERTING_V2_ALERTS_ALL_ROLE);
    writerHeaders = { ...testData.COMMON_HEADERS, ...credentials.apiKeyHeader };

    await apiServices.spaces.delete(SPACE_ID);
    await apiServices.spaces.create({ id: SPACE_ID, name: SPACE_ID });
  });

  apiTest.beforeEach(async ({ apiServices }) => {
    apiTest.setTimeout(testData.ALERT_DELETION_TEST_TIMEOUT_MS);
    await apiServices.alertingV2.alertDeletion.waitForIdle(SPACE_ID);
    await apiServices.alertingV2.alertDeletion.cleanUp(SPACE_ID);
  });

  apiTest.afterAll(async ({ apiServices }) => {
    apiTest.setTimeout(testData.ALERT_DELETION_TEST_TIMEOUT_MS);
    await apiServices.alertingV2.alertDeletion.waitForIdle(SPACE_ID);
    await apiServices.alertingV2.alertDeletion.cleanUp(SPACE_ID);
    await apiServices.spaces.delete(SPACE_ID);
  });

  apiTest(
    'deletes the previewed alerts with their actions and reports the run',
    async ({ apiClient, apiServices }) => {
      apiTest.setTimeout(testData.ALERT_DELETION_TEST_TIMEOUT_MS);
      const { alertDeletion } = apiServices.alertingV2;
      await alertDeletion.seedAlerts(SPACE_ID, [
        { alertId: 'old-inactive', status: 'inactive', daysAgo: 40 },
        { alertId: 'recent-inactive', status: 'inactive', daysAgo: 2 },
        { alertId: 'old-active', status: 'active', daysAgo: 40 },
        { alertId: 'old-recovering', status: 'recovering', daysAgo: 40 },
        { alertId: 'recent-active', status: 'active', daysAgo: 2 },
      ]);
      await alertDeletion.seedActions(SPACE_ID, ['old-inactive', 'recent-inactive', 'old-active']);
      const thresholds = { active_alert_delete_threshold: 30, inactive_alert_delete_threshold: 7 };

      const preview = await apiClient.get(getAlertDeletionPreviewUrl(SPACE_ID, thresholds), {
        headers: writerHeaders,
      });
      expect(preview).toHaveStatusCode(200);
      expect(preview.body).toStrictEqual({ affected_alert_count: 3, is_partial: false });

      const sinceMs = Date.now();
      const response = await apiClient.post(getAlertDeletionUrl(SPACE_ID), {
        headers: writerHeaders,
        body: thresholds,
      });
      expect(response).toHaveStatusCode(204);

      const lastRun = await alertDeletion.waitForRun(SPACE_ID, sinceMs);
      expect(lastRun).toMatchObject({ status: 'completed', alerts_deleted: 3 });

      expect(await alertDeletion.findAlertIds(SPACE_ID)).toStrictEqual([
        'recent-active',
        'recent-inactive',
      ]);
      expect(await alertDeletion.findActionAlertIds(SPACE_ID)).toStrictEqual(['recent-inactive']);

      const lastRunResponse = await apiClient.get(getAlertDeletionLastRunUrl(SPACE_ID), {
        headers: writerHeaders,
      });
      expect(lastRunResponse).toHaveStatusCode(200);
      expect(lastRunResponse.body).toStrictEqual({ last_run: lastRun });
    }
  );

  apiTest(
    'accepts a new run once the previous one finished',
    async ({ apiClient, apiServices }) => {
      apiTest.setTimeout(testData.ALERT_DELETION_TEST_TIMEOUT_MS);
      const sinceMs = Date.now();
      const request = { headers: writerHeaders, body: { inactive_alert_delete_threshold: 7 } };

      const first = await apiClient.post(getAlertDeletionUrl(SPACE_ID), request);
      expect(first).toHaveStatusCode(204);
      await apiServices.alertingV2.alertDeletion.waitForRun(SPACE_ID, sinceMs);

      const nextSinceMs = Date.now();
      const next = await apiClient.post(getAlertDeletionUrl(SPACE_ID), request);
      expect(next).toHaveStatusCode(204);
      await apiServices.alertingV2.alertDeletion.waitForRun(SPACE_ID, nextSinceMs);
    }
  );

  for (const [name, body] of [
    ['no threshold', {}],
    ['a threshold below 1 day', { inactive_alert_delete_threshold: 0 }],
    ['a threshold above 1095 days', { active_alert_delete_threshold: 1096 }],
    ['a non-integer threshold', { inactive_alert_delete_threshold: 1.5 }],
    ['a string threshold', { inactive_alert_delete_threshold: '7' }],
    ['an unknown field', { inactive_alert_delete_threshold: 7, foo: 'bar' }],
  ] as const) {
    apiTest(`validation: rejects ${name}`, async ({ apiClient }) => {
      const response = await apiClient.post(getAlertDeletionUrl(SPACE_ID), {
        headers: writerHeaders,
        body,
      });

      expect(response).toHaveStatusCode(400);
    });
  }
});
