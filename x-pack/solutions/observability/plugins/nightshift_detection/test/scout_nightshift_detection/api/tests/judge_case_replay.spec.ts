/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { tags } from '@kbn/scout-oblt';
import { expect } from '@kbn/scout-oblt/api';
import { apiTest, COMMON_HEADERS, JUDGE_CASE_REPLAY_PATH, setNightshiftEnabled } from '../fixtures';

// A replay with real signals needs a stored signal and is checked by hand on a dev stack; this
// covers the route's contract.
apiTest.describe(
  'POST /internal/nightshift/detection/_judge_case_replay',
  { tag: [...tags.stateful.classic, ...tags.serverless.observability.complete] },
  () => {
    let cookieHeader: Record<string, string>;

    apiTest.beforeAll(async ({ samlAuth, apiServices, config }) => {
      // The engine answers 404 while nightshift.enabled is off; overrides only work locally.
      if (!config.isCloud) {
        await setNightshiftEnabled(apiServices, true);
      }
      ({ cookieHeader } = await samlAuth.asInteractiveUser('admin'));
    });

    apiTest.afterAll(async ({ apiServices, config }) => {
      if (!config.isCloud) {
        await setNightshiftEnabled(apiServices, null);
      }
    });

    apiTest('answers with a cases array on a space without signals', async ({ apiClient }) => {
      const response = await apiClient.post(JUDGE_CASE_REPLAY_PATH, {
        headers: { ...COMMON_HEADERS, ...cookieHeader },
        body: { limit: 3 },
        responseType: 'json',
      });

      expect(response).toHaveStatusCode(200);
      expect(Array.isArray(response.body.cases)).toBe(true);
    });

    apiTest('accepts an omitted body', async ({ apiClient }) => {
      const response = await apiClient.post(JUDGE_CASE_REPLAY_PATH, {
        headers: { ...COMMON_HEADERS, ...cookieHeader },
        responseType: 'json',
      });

      expect(response).toHaveStatusCode(200);
      expect(Array.isArray(response.body.cases)).toBe(true);
    });

    [1, 8].forEach((limit) => {
      apiTest(`accepts a limit of ${limit}`, async ({ apiClient }) => {
        const response = await apiClient.post(JUDGE_CASE_REPLAY_PATH, {
          headers: { ...COMMON_HEADERS, ...cookieHeader },
          body: { limit },
          responseType: 'json',
        });

        expect(response).toHaveStatusCode(200);
      });
    });

    [0, 9, 2.5].forEach((limit) => {
      apiTest(`rejects a limit of ${limit}`, async ({ apiClient }) => {
        const response = await apiClient.post(JUDGE_CASE_REPLAY_PATH, {
          headers: { ...COMMON_HEADERS, ...cookieHeader },
          body: { limit },
          responseType: 'json',
        });

        expect(response).toHaveStatusCode(400);
      });
    });
  }
);
