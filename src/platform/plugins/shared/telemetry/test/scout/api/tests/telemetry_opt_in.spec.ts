/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { expect } from '@kbn/scout/api';
import { apiTest, testData } from '../fixtures';

const { INTERNAL_HEADERS, OPT_IN_PATH } = testData;

// Local only: a successful POST reports the opt-in choice to the telemetry service. The local Scout
// server sends it to staging, but an Elastic Cloud deployment could send test events to production.
apiTest.describe('Telemetry opt-in API', { tag: ['@local-stateful-classic'] }, () => {
  let headers: Record<string, string>;
  let kibanaVersion: string;
  let restoreSavedObject: (() => Promise<void>) | undefined;

  apiTest.beforeAll(async ({ apiServices, kbnClient, samlAuth }) => {
    const { cookieHeader } = await samlAuth.asInteractiveUser('viewer');
    headers = { ...INTERNAL_HEADERS, ...cookieHeader };
    kibanaVersion = await kbnClient.version.get();
    restoreSavedObject = await apiServices.telemetrySavedObject.snapshot();
  });

  apiTest.afterAll(async () => {
    // Stays unset when `beforeAll` failed before the snapshot, so nothing is deleted by mistake.
    await restoreSavedObject?.();
  });

  apiTest(
    'opts out when changing the opt-in status is allowed',
    async ({ apiClient, apiServices }) => {
      await apiServices.telemetrySavedObject.set({ allowChangingOptInStatus: true });

      const response = await apiClient.post(OPT_IN_PATH, {
        headers,
        responseType: 'json',
        body: { enabled: false },
      });

      expect(response).toHaveStatusCode(200);
      expect(await apiServices.telemetrySavedObject.get()).toMatchObject({
        enabled: false,
        lastVersionChecked: kibanaVersion,
      });
    }
  );

  apiTest(
    'opts in when changing the opt-in status is allowed',
    async ({ apiClient, apiServices }) => {
      await apiServices.telemetrySavedObject.set({ allowChangingOptInStatus: true });

      const response = await apiClient.post(OPT_IN_PATH, {
        headers,
        responseType: 'json',
        body: { enabled: true },
      });

      expect(response).toHaveStatusCode(200);
      expect(await apiServices.telemetrySavedObject.get()).toMatchObject({
        enabled: true,
        lastVersionChecked: kibanaVersion,
      });
    }
  );

  apiTest(
    'rejects opting out when changing the opt-in status is not allowed',
    async ({ apiClient, apiServices }) => {
      await apiServices.telemetrySavedObject.set({ allowChangingOptInStatus: false });

      const response = await apiClient.post(OPT_IN_PATH, {
        headers,
        responseType: 'json',
        body: { enabled: false },
      });

      expect(response).toHaveStatusCode(400);
      // The background telemetry fetcher may add its own fields, so only check what the route owns.
      const attributes = await apiServices.telemetrySavedObject.get();
      expect(attributes).toMatchObject({ allowChangingOptInStatus: false });
      expect(attributes?.enabled).toBeUndefined();
      expect(attributes?.lastVersionChecked).toBeUndefined();
    }
  );

  apiTest(
    'rejects opting in when changing the opt-in status is not allowed',
    async ({ apiClient, apiServices }) => {
      await apiServices.telemetrySavedObject.set({ allowChangingOptInStatus: false });

      const response = await apiClient.post(OPT_IN_PATH, {
        headers,
        responseType: 'json',
        body: { enabled: true },
      });

      expect(response).toHaveStatusCode(400);
      // The background telemetry fetcher may add its own fields, so only check what the route owns.
      const attributes = await apiServices.telemetrySavedObject.get();
      expect(attributes).toMatchObject({ allowChangingOptInStatus: false });
      expect(attributes?.enabled).toBeUndefined();
      expect(attributes?.lastVersionChecked).toBeUndefined();
    }
  );

  apiTest('rejects a null value', async ({ apiClient, apiServices }) => {
    await apiServices.telemetrySavedObject.set({ allowChangingOptInStatus: true });

    const response = await apiClient.post(OPT_IN_PATH, {
      headers,
      responseType: 'json',
      body: { enabled: null },
    });

    expect(response).toHaveStatusCode(400);
    expect(response.body).toMatchObject({
      statusCode: 400,
      error: 'Bad Request',
      message: expect.stringContaining('[request body.enabled]'),
    });
  });

  apiTest('rejects a non boolean value', async ({ apiClient, apiServices }) => {
    await apiServices.telemetrySavedObject.set({ allowChangingOptInStatus: true });

    const response = await apiClient.post(OPT_IN_PATH, {
      headers,
      responseType: 'json',
      body: { enabled: 42 },
    });

    expect(response).toHaveStatusCode(400);
    expect(response.body).toMatchObject({
      statusCode: 400,
      error: 'Bad Request',
      message: expect.stringContaining('[request body.enabled]'),
    });
  });
});
