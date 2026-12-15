/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { tags } from '@kbn/scout';
import { expect } from '@kbn/scout/api';
import { apiTest, testData } from '../fixtures';

const { INTERNAL_HEADERS, LAST_REPORTED_PATH } = testData;
const CLOCK_SKEW_TOLERANCE_MS = 60_000;

apiTest.describe('Telemetry last reported API', { tag: tags.stateful.classic }, () => {
  let headers: Record<string, string>;
  let restoreSavedObject: (() => Promise<void>) | undefined;

  apiTest.beforeAll(async ({ apiServices, samlAuth }) => {
    const { cookieHeader } = await samlAuth.asInteractiveUser('viewer');
    headers = { ...INTERNAL_HEADERS, ...cookieHeader };
    restoreSavedObject = await apiServices.telemetrySavedObject.snapshot();
  });

  apiTest.afterAll(async () => {
    // Stays unset when `beforeAll` failed before the snapshot, so nothing is deleted by mistake.
    await restoreSavedObject?.();
  });

  apiTest('GET returns no lastReported when none is stored', async ({ apiClient, apiServices }) => {
    // Opted out, so the background telemetry fetcher cannot store `lastReported` before the GET.
    await apiServices.telemetrySavedObject.set({ enabled: false });

    const response = await apiClient.get(LAST_REPORTED_PATH, { headers, responseType: 'json' });

    expect(response).toHaveStatusCode(200);
    expect(response.body).toStrictEqual({});
  });

  apiTest('PUT stores lastReported', async ({ apiClient, apiServices }) => {
    await apiServices.telemetrySavedObject.delete();
    // Kibana sets the timestamp with its own clock, which can differ from the test runner's.
    const earliestExpected = Date.now() - CLOCK_SKEW_TOLERANCE_MS;

    const response = await apiClient.put(LAST_REPORTED_PATH, { headers });

    expect(response).toHaveStatusCode(200);
    const attributes = await apiServices.telemetrySavedObject.get();
    expect(attributes?.lastReported).toBeGreaterThanOrEqual(earliestExpected);
  });

  apiTest('GET returns the stored lastReported', async ({ apiClient, apiServices }) => {
    const lastReported = Date.now();
    await apiServices.telemetrySavedObject.set({ lastReported });

    const response = await apiClient.get(LAST_REPORTED_PATH, { headers, responseType: 'json' });

    expect(response).toHaveStatusCode(200);
    expect(response.body).toStrictEqual({ lastReported });
  });
});
