/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { expect } from '@kbn/scout/api';
import type { ApiClientFixture } from '@kbn/scout';
import {
  ALERTING_V2_ALERTS_READ_ROLE,
  apiTest,
  getAlertDeletionPreviewUrl,
  testData,
} from '../fixtures';

const SPACE_ID = 'alert-deletion-preview';

apiTest.describe('Alert deletion preview API', { tag: testData.API_ENGINE_TAG }, () => {
  let readerHeaders: Record<string, string>;

  apiTest.beforeAll(async ({ requestAuth, apiServices }) => {
    const credentials = await requestAuth.getApiKeyForCustomRole(ALERTING_V2_ALERTS_READ_ROLE);
    readerHeaders = { ...testData.COMMON_HEADERS, ...credentials.apiKeyHeader };

    await apiServices.spaces.delete(SPACE_ID);
    await apiServices.spaces.create({ id: SPACE_ID, name: SPACE_ID });
  });

  apiTest.beforeEach(async ({ apiServices }) => {
    await apiServices.alertingV2.alertDeletion.cleanUp(SPACE_ID);
    await apiServices.alertingV2.alertDeletion.seedAlerts(SPACE_ID, [
      { alertId: 'old-inactive', status: 'inactive', daysAgo: 40 },
      { alertId: 'recent-inactive', status: 'inactive', daysAgo: 2 },
      { alertId: 'old-active', status: 'active', daysAgo: 40 },
      { alertId: 'old-pending', status: 'pending', daysAgo: 40 },
      { alertId: 'recent-active', status: 'active', daysAgo: 2 },
    ]);
  });

  apiTest.afterAll(async ({ apiServices }) => {
    await apiServices.alertingV2.alertDeletion.cleanUp(SPACE_ID);
    await apiServices.spaces.delete(SPACE_ID);
  });

  const preview = (
    apiClient: ApiClientFixture,
    query: Record<string, string | number | undefined>
  ) => apiClient.get(getAlertDeletionPreviewUrl(SPACE_ID, query), { headers: readerHeaders });

  apiTest('counts inactive alerts past the inactive threshold', async ({ apiClient }) => {
    const response = await preview(apiClient, { inactive_alert_delete_threshold: 7 });

    expect(response).toHaveStatusCode(200);
    expect(response.body).toStrictEqual({ affected_alert_count: 1, is_partial: false });
  });

  apiTest(
    'counts ongoing alerts that started before the active threshold',
    async ({ apiClient }) => {
      const response = await preview(apiClient, { active_alert_delete_threshold: 30 });

      expect(response).toHaveStatusCode(200);
      expect(response.body).toStrictEqual({ affected_alert_count: 2, is_partial: false });
    }
  );

  apiTest('combines both thresholds', async ({ apiClient }) => {
    const response = await preview(apiClient, {
      active_alert_delete_threshold: 30,
      inactive_alert_delete_threshold: 7,
    });

    expect(response).toHaveStatusCode(200);
    expect(response.body).toStrictEqual({ affected_alert_count: 3, is_partial: false });
  });

  apiTest('returns 0 when no alert is old enough', async ({ apiClient }) => {
    const response = await preview(apiClient, {
      active_alert_delete_threshold: 1095,
      inactive_alert_delete_threshold: 1095,
    });

    expect(response).toHaveStatusCode(200);
    expect(response.body).toStrictEqual({ affected_alert_count: 0, is_partial: false });
  });

  apiTest('does not delete anything', async ({ apiClient, apiServices }) => {
    const response = await preview(apiClient, {
      active_alert_delete_threshold: 30,
      inactive_alert_delete_threshold: 7,
    });

    expect(response).toHaveStatusCode(200);
    expect(await apiServices.alertingV2.alertDeletion.findAlertIds(SPACE_ID)).toHaveLength(5);
  });

  for (const [name, query] of [
    ['no threshold', {}],
    ['a threshold below 1 day', { inactive_alert_delete_threshold: 0 }],
    ['a threshold above 1095 days', { active_alert_delete_threshold: 1096 }],
    ['a non-integer threshold', { inactive_alert_delete_threshold: 1.5 }],
    ['a non-numeric threshold', { inactive_alert_delete_threshold: 'abc' }],
    ['an unknown parameter', { inactive_alert_delete_threshold: 7, foo: 'bar' }],
  ] as const) {
    apiTest(`validation: rejects ${name}`, async ({ apiClient }) => {
      const response = await preview(apiClient, query);

      expect(response).toHaveStatusCode(400);
    });
  }
});
