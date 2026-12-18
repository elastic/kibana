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

const SPACE_ID = 'alert-deletion-space-a';
const OTHER_SPACE_ID = 'alert-deletion-space-b';
const THRESHOLDS = { inactive_alert_delete_threshold: 7 };

apiTest.describe('Alert deletion API space isolation', { tag: testData.API_ENGINE_TAG }, () => {
  let writerHeaders: Record<string, string>;

  apiTest.beforeAll(async ({ requestAuth, apiServices }) => {
    const credentials = await requestAuth.getApiKeyForCustomRole(ALERTING_V2_ALERTS_ALL_ROLE);
    writerHeaders = { ...testData.COMMON_HEADERS, ...credentials.apiKeyHeader };

    for (const id of [SPACE_ID, OTHER_SPACE_ID]) {
      await apiServices.spaces.delete(id);
      await apiServices.spaces.create({ id, name: id });
      await apiServices.alertingV2.alertDeletion.cleanUp(id);
      await apiServices.alertingV2.alertDeletion.seedAlerts(id, [
        { alertId: `${id}-old-inactive`, status: 'inactive', daysAgo: 40 },
      ]);
    }
  });

  apiTest.afterAll(async ({ apiServices }) => {
    apiTest.setTimeout(testData.ALERT_DELETION_TEST_TIMEOUT_MS);
    for (const id of [SPACE_ID, OTHER_SPACE_ID]) {
      await apiServices.alertingV2.alertDeletion.waitForIdle(id);
      await apiServices.alertingV2.alertDeletion.cleanUp(id);
      await apiServices.spaces.delete(id);
    }
  });

  apiTest(
    'a run only deletes alerts and reports a last run in its own space',
    async ({ apiClient, apiServices }) => {
      apiTest.setTimeout(testData.ALERT_DELETION_TEST_TIMEOUT_MS);
      const { alertDeletion } = apiServices.alertingV2;

      const sinceMs = Date.now();
      const response = await apiClient.post(getAlertDeletionUrl(SPACE_ID), {
        headers: writerHeaders,
        body: THRESHOLDS,
      });
      expect(response).toHaveStatusCode(204);

      const lastRun = await alertDeletion.waitForRun(SPACE_ID, sinceMs);
      expect(lastRun).toMatchObject({ status: 'completed', alerts_deleted: 1 });

      expect(await alertDeletion.findAlertIds(SPACE_ID)).toStrictEqual([]);
      expect(await alertDeletion.findAlertIds(OTHER_SPACE_ID)).toStrictEqual([
        `${OTHER_SPACE_ID}-old-inactive`,
      ]);

      const otherPreview = await apiClient.get(
        getAlertDeletionPreviewUrl(OTHER_SPACE_ID, THRESHOLDS),
        { headers: writerHeaders }
      );
      expect(otherPreview).toHaveStatusCode(200);
      expect(otherPreview.body).toStrictEqual({ affected_alert_count: 1, is_partial: false });

      const otherLastRun = await apiClient.get(getAlertDeletionLastRunUrl(OTHER_SPACE_ID), {
        headers: writerHeaders,
      });
      expect(otherLastRun).toHaveStatusCode(200);
      expect(otherLastRun.body).toStrictEqual({ last_run: null });
    }
  );
});
