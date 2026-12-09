/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { tags } from '@kbn/scout-oblt';
import { expect } from '@kbn/scout-oblt/api';
import { GLOBAL_SETTINGS_PATH, apiTest, mergeSloApiHeaders } from '../../fixtures';

// Settings are read from another space to show that they apply to the whole deployment.
const OTHER_SPACE_ID = 'slo-global-settings-other-space';

apiTest.describe(
  'SLO global settings API',
  { tag: [...tags.stateful.classic, ...tags.serverless.observability.complete] },
  () => {
    let headers: Record<string, string>;
    let original: { enabled: boolean; periodDays: number };
    let originalRounding: { rounding: string } | null;

    apiTest.beforeAll(async ({ requestAuth, apiClient, kbnClient }) => {
      await kbnClient.spaces.create({ id: OTHER_SPACE_ID, name: OTHER_SPACE_ID });
      const { apiKeyHeader } = await requestAuth.getApiKey('admin');
      headers = {
        ...mergeSloApiHeaders(apiKeyHeader),
        Accept: 'application/json',
        'elastic-api-version': '2023-10-31',
      };
      const response = await apiClient.get(GLOBAL_SETTINGS_PATH, { headers, responseType: 'json' });
      const { enabled, periodDays } = response.body.sliRetention;
      original = { enabled, periodDays };
      const { rounding, source } = response.body.sliIndexRounding;
      originalRounding = source === 'settings' ? { rounding } : null;
    });

    // The API cannot delete the settings: restore the values found, the retention saved even if it was the default.
    apiTest.afterAll(async ({ apiClient, kbnClient }) => {
      await kbnClient.spaces.delete(OTHER_SPACE_ID);
      await apiClient.put(GLOBAL_SETTINGS_PATH, {
        headers,
        body: { sliRetention: original, sliIndexRounding: originalRounding },
        responseType: 'json',
      });
    });

    apiTest(
      'PUT saves the SLI retention and GET returns it in another space',
      async ({ apiClient }) => {
        const updateResponse = await apiClient.put(GLOBAL_SETTINGS_PATH, {
          headers,
          body: { sliRetention: { enabled: true, periodDays: 200 } },
          responseType: 'json',
        });

        expect(updateResponse).toHaveStatusCode(200);
        const { updatedAt, ...sliRetention } = updateResponse.body.sliRetention;
        expect(sliRetention).toStrictEqual({
          enabled: true,
          periodDays: 200,
          effective: { enabled: true, periodDays: 200, source: 'settings' },
        });
        expect(Number.isNaN(Date.parse(updatedAt))).toBe(false);

        const getResponse = await apiClient.get(`s/${OTHER_SPACE_ID}/${GLOBAL_SETTINGS_PATH}`, {
          headers,
          responseType: 'json',
        });

        expect(getResponse).toHaveStatusCode(200);
        expect(getResponse.body).toStrictEqual(updateResponse.body);
      }
    );

    apiTest(
      'PUT saves the SLI index rounding alone and keeps the SLI retention',
      async ({ apiClient }) => {
        const before = await apiClient.get(GLOBAL_SETTINGS_PATH, { headers, responseType: 'json' });

        const updateResponse = await apiClient.put(GLOBAL_SETTINGS_PATH, {
          headers,
          body: { sliIndexRounding: { rounding: 'weekly' } },
          responseType: 'json',
        });

        expect(updateResponse).toHaveStatusCode(200);
        const { updatedAt, ...sliIndexRounding } = updateResponse.body.sliIndexRounding;
        expect(sliIndexRounding).toStrictEqual({ rounding: 'weekly', source: 'settings' });
        expect(Number.isNaN(Date.parse(updatedAt))).toBe(false);
        expect(updateResponse.body.sliRetention).toStrictEqual(before.body.sliRetention);

        const getResponse = await apiClient.get(`s/${OTHER_SPACE_ID}/${GLOBAL_SETTINGS_PATH}`, {
          headers,
          responseType: 'json',
        });

        expect(getResponse).toHaveStatusCode(200);
        expect(getResponse.body).toStrictEqual(updateResponse.body);
      }
    );

    apiTest(
      'PUT of a null SLI index rounding resets it to the default and keeps the SLI retention',
      async ({ apiClient }) => {
        await apiClient.put(GLOBAL_SETTINGS_PATH, {
          headers,
          body: { sliIndexRounding: { rounding: 'daily' } },
          responseType: 'json',
        });
        const before = await apiClient.get(GLOBAL_SETTINGS_PATH, { headers, responseType: 'json' });

        const updateResponse = await apiClient.put(GLOBAL_SETTINGS_PATH, {
          headers,
          body: { sliIndexRounding: null },
          responseType: 'json',
        });

        expect(updateResponse).toHaveStatusCode(200);
        expect(updateResponse.body.sliIndexRounding).toStrictEqual({
          rounding: 'monthly',
          source: 'default',
          updatedAt: null,
        });
        expect(updateResponse.body.sliRetention).toStrictEqual(before.body.sliRetention);

        const getResponse = await apiClient.get(GLOBAL_SETTINGS_PATH, {
          headers,
          responseType: 'json',
        });
        expect(getResponse.body).toStrictEqual(updateResponse.body);
      }
    );

    apiTest('PUT rejects a body without any settings block', async ({ apiClient }) => {
      const response = await apiClient.put(GLOBAL_SETTINGS_PATH, {
        headers,
        body: {},
        responseType: 'json',
      });

      expect(response).toHaveStatusCode(400);
      expect(JSON.parse(response.body.message)).toStrictEqual([
        expect.objectContaining({ code: 'custom', path: [] }),
      ]);
    });

    for (const rounding of ['hourly', 'automatic']) {
      apiTest(`PUT rejects the SLI index rounding ${rounding}`, async ({ apiClient }) => {
        const response = await apiClient.put(GLOBAL_SETTINGS_PATH, {
          headers,
          body: { sliIndexRounding: { rounding } },
          responseType: 'json',
        });

        expect(response).toHaveStatusCode(400);
        expect(JSON.parse(response.body.message)).toStrictEqual([
          expect.objectContaining({
            code: 'invalid_value',
            path: ['sliIndexRounding', 'rounding'],
          }),
        ]);
      });
    }

    for (const [name, sliRetention, field, code] of [
      ['a period below the minimum', { enabled: true, periodDays: 179 }, 'periodDays', 'too_small'],
      ['a period above the maximum', { enabled: true, periodDays: 3651 }, 'periodDays', 'too_big'],
      ['a non-integer period', { enabled: true, periodDays: 200.5 }, 'periodDays', 'invalid_type'],
      ['a missing enabled flag', { periodDays: 200 }, 'enabled', 'invalid_type'],
    ] as const) {
      apiTest(`PUT rejects ${name}`, async ({ apiClient }) => {
        const response = await apiClient.put(GLOBAL_SETTINGS_PATH, {
          headers,
          body: { sliRetention },
          responseType: 'json',
        });

        expect(response).toHaveStatusCode(400);
        expect(JSON.parse(response.body.message)).toStrictEqual([
          expect.objectContaining({ code, path: ['sliRetention', field] }),
        ]);
      });
    }
  }
);
