/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { apiTest, tags } from '@kbn/scout';
import { expect } from '@kbn/scout/api';
import {
  COMMON_HEADERS,
  CUSTOM_ROLES,
  USAGE_DASHBOARD_API_PATH,
  USAGE_DASHBOARD_ID,
} from '../fixtures';

const deleteDashboard = async (kbnClient: {
  savedObjects: { delete: (args: { type: string; id: string }) => Promise<unknown> };
}) => {
  try {
    await kbnClient.savedObjects.delete({ type: 'dashboard', id: USAGE_DASHBOARD_ID });
  } catch {
    // not installed
  }
};

apiTest.describe(
  'ES|QL Data Federation — usage dashboard API',
  { tag: tags.stateful.classic },
  () => {
    // Scout names every custom role after its worker, so a session has to be created right before
    // it is used: creating a second one would overwrite the role behind the first.
    apiTest.beforeAll(async ({ kbnClient }) => {
      await deleteDashboard(kbnClient);
    });

    apiTest.afterAll(async ({ kbnClient }) => {
      await deleteDashboard(kbnClient);
    });

    apiTest(
      'rejects users without read access to the query log',
      async ({ apiClient, samlAuth }) => {
        const { cookieHeader } = await samlAuth.asInteractiveUser(
          CUSTOM_ROLES.usage_dashboard_no_query_log
        );
        const response = await apiClient.post(USAGE_DASHBOARD_API_PATH, {
          headers: { ...COMMON_HEADERS, ...cookieHeader },
          responseType: 'json',
        });
        expect(response).toHaveStatusCode(403);
      }
    );

    apiTest(
      'installs the dashboard once and is idempotent',
      async ({ apiClient, kbnClient, samlAuth }) => {
        const { cookieHeader } = await samlAuth.asInteractiveUser(
          CUSTOM_ROLES.usage_dashboard_with_query_log
        );
        const headers = { ...COMMON_HEADERS, ...cookieHeader };

        await apiTest.step('forbidden attempt did not install it', async () => {
          await expect(
            kbnClient.savedObjects.get({ type: 'dashboard', id: USAGE_DASHBOARD_ID })
          ).rejects.toThrow(/404|not found/i);
        });

        await apiTest.step('first call installs the dashboard', async () => {
          const response = await apiClient.post(USAGE_DASHBOARD_API_PATH, {
            headers,
            responseType: 'json',
          });
          expect(response).toHaveStatusCode(200);
          expect(response.body).toStrictEqual({ id: USAGE_DASHBOARD_ID });

          const dashboard = await kbnClient.savedObjects.get({
            type: 'dashboard',
            id: USAGE_DASHBOARD_ID,
          });
          expect(dashboard.attributes).toMatchObject({
            title: 'ES|QL Data Federation query usage',
          });
        });

        await apiTest.step('second call succeeds and keeps the dashboard', async () => {
          const response = await apiClient.post(USAGE_DASHBOARD_API_PATH, {
            headers,
            responseType: 'json',
          });
          expect(response).toHaveStatusCode(200);
          expect(response.body).toStrictEqual({ id: USAGE_DASHBOARD_ID });
        });
      }
    );
  }
);
