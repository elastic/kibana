/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ApiClientFixture } from '@kbn/scout-oblt';
import { tags } from '@kbn/scout-oblt';
import { expect } from '@kbn/scout-oblt/api';
import { GLOBAL_SETTINGS_PATH, apiTest, mergeSloApiHeaders, pollUntilTrue } from '../../fixtures';

interface RoundingSegment {
  from: string | null;
  rounding: string;
}

// A segment starting within this delay counts as in effect.
const SEGMENT_START_DELAY_MS = 5 * 60 * 1000;

// Settings are read from another space to show that they apply to the whole deployment.
const OTHER_SPACE_ID = 'slo-global-settings-other-space';

apiTest.describe(
  'SLO global settings API',
  { tag: [...tags.stateful.classic, ...tags.serverless.observability.complete] },
  () => {
    let headers: Record<string, string>;
    let original: { enabled: boolean; periodDays: number };
    let originalRounding: { rounding: string };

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
      originalRounding = { rounding: response.body.sliIndexRounding.rounding };
    });

    // The resource installer creates the schedule when Kibana starts; a PUT of the rounding converges it
    // before answering. Only the creation at startup can still be in progress when the suite starts.
    const waitForSchedule = async (apiClient: ApiClientFixture): Promise<RoundingSegment[]> => {
      let segments: RoundingSegment[] = [];
      await pollUntilTrue(
        async () => {
          const response = await apiClient.get(GLOBAL_SETTINGS_PATH, {
            headers,
            responseType: 'json',
          });
          const { rounding, source, schedule } = response.body.sliIndexRounding;
          const converged =
            schedule !== null &&
            (source === 'default' || schedule[schedule.length - 1].rounding === rounding);
          if (converged) {
            segments = schedule;
          }
          return converged;
        },
        { timeoutMs: 30_000, intervalMs: 1_000, label: 'Wait for the SLI index rounding schedule' }
      );
      return segments;
    };

    // The API cannot delete the settings: restore the values found, saved even if they were the defaults.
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
        const { updatedAt, schedule, ...sliIndexRounding } = updateResponse.body.sliIndexRounding;
        expect(sliIndexRounding).toStrictEqual({ rounding: 'weekly', source: 'settings' });
        expect(Number.isNaN(Date.parse(updatedAt))).toBe(false);
        // The PUT converges the schedule before answering.
        expect(schedule[schedule.length - 1].rounding).toBe('weekly');
        expect(updateResponse.body.sliRetention).toStrictEqual(before.body.sliRetention);

        const getResponse = await apiClient.get(`s/${OTHER_SPACE_ID}/${GLOBAL_SETTINGS_PATH}`, {
          headers,
          responseType: 'json',
        });

        expect(getResponse).toHaveStatusCode(200);
        expect(getResponse.body).toStrictEqual(updateResponse.body);
      }
    );

    apiTest('GET returns the SLI index rounding schedule', async ({ apiClient }) => {
      const schedule = await waitForSchedule(apiClient);

      expect(schedule[0].from).toBeNull();
      for (const { rounding } of schedule) {
        expect(['legacy', 'monthly', 'weekly', 'daily']).toContain(rounding);
      }
    });

    apiTest(
      'PUT of another SLI index rounding schedules it from a later UTC day',
      async ({ apiClient }) => {
        const segments = await waitForSchedule(apiClient);
        // Neither the last segment nor, when it is pending, the segment in effect before it
        const excluded = segments.slice(-2).map(({ rounding }) => rounding);
        const target = ['monthly', 'weekly', 'daily'].find(
          (rounding) => !excluded.includes(rounding)
        );
        // Read before the PUT: the server measures the 5 minutes from its own clock during the PUT. A
        // later read could count a segment as in effect that the server was still free to change.
        const beforeUpdate = Date.now();
        const updateResponse = await apiClient.put(GLOBAL_SETTINGS_PATH, {
          headers,
          body: { sliIndexRounding: { rounding: target } },
          responseType: 'json',
        });
        expect(updateResponse).toHaveStatusCode(200);

        // The PUT answers with the converged schedule. A segment in effect, or starting within 5 minutes,
        // is kept as it was.
        const { schedule } = updateResponse.body.sliIndexRounding;
        const { from, rounding } = schedule[schedule.length - 1];
        expect(rounding).toBe(target);
        expect(from !== null && Date.parse(from) > Date.now()).toBe(true);
        const inEffect = segments.filter(
          (segment) =>
            segment.from === null ||
            Date.parse(segment.from) < beforeUpdate + SEGMENT_START_DELAY_MS
        );
        expect(schedule.slice(0, inEffect.length)).toStrictEqual(inEffect);

        const getResponse = await apiClient.get(GLOBAL_SETTINGS_PATH, {
          headers,
          responseType: 'json',
        });
        expect(getResponse.body.sliIndexRounding.schedule).toStrictEqual(schedule);
      }
    );

    apiTest('PUT rejects a null SLI index rounding', async ({ apiClient }) => {
      const response = await apiClient.put(GLOBAL_SETTINGS_PATH, {
        headers,
        body: { sliIndexRounding: null },
        responseType: 'json',
      });

      expect(response).toHaveStatusCode(400);
      expect(JSON.parse(response.body.message)).toStrictEqual(
        expect.arrayContaining([
          expect.objectContaining({ code: 'invalid_type', path: ['sliIndexRounding'] }),
        ])
      );
    });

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
