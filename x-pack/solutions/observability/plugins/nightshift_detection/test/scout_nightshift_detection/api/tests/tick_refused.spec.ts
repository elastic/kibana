/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { randomUUID } from 'crypto';
import { tags } from '@kbn/scout-oblt';
import type { ApiClientFixture } from '@kbn/scout-oblt';
import { expect } from '@kbn/scout-oblt/api';
import type { RunsResponse } from '../../../../common/run_summary';
import {
  apiTest,
  COMMON_HEADERS,
  setNightshiftEnabled,
  setNightshiftMultiSpaceEnabled,
  TICK_PATH,
} from '../fixtures';

const RUNS_PATH = 'internal/nightshift/detection/_debug/runs';
// Unique per run, so a space a failed run left behind can't fail the setup with a 409.
const SPACE_ID = `nightshift-refused-${randomUUID()}`;
/** A run's summary is stored without a refresh, so it shows up a moment after the tick. */
const SUMMARY_TIMEOUT_MS = 20_000;

apiTest.describe(
  'POST /internal/nightshift/detection/_tick in a space other than the default one',
  { tag: [...tags.stateful.classic, ...tags.serverless.observability.complete] },
  () => {
    let cookieHeader: Record<string, string>;

    const postTick = (apiClient: ApiClientFixture) =>
      apiClient.post<{ message: string }>(`s/${SPACE_ID}/${TICK_PATH}`, {
        headers: { ...COMMON_HEADERS, ...cookieHeader },
        body: {},
        responseType: 'json',
      });

    /**
     * Ticks until the status shows the server has the override: feature flags are debounced and
     * evaluated asynchronously before the space gate gets a new value. A refused tick (400) never
     * writes a run summary, so the retries leave none behind.
     */
    const pollTick = async (apiClient: ApiClientFixture, statusCode: number) => {
      let tick: Awaited<ReturnType<typeof postTick>> | undefined;
      await expect
        .poll(async () => {
          tick = await postTick(apiClient);
          return tick.statusCode;
        })
        .toBe(statusCode);
      if (!tick) {
        throw new Error('The tick was never sent');
      }
      return tick;
    };

    apiTest.beforeAll(async ({ samlAuth, apiServices, config }) => {
      // Overrides only work where coreApp.allowDynamicConfigOverrides is set (Scout's local
      // configs). Both tests set `nightshift.multiSpace.enabled` instead of relying on whatever
      // value LaunchDarkly or an earlier run serves.
      apiTest.skip(
        config.isCloud === true,
        'Cannot override nightshift.multiSpace.enabled on Cloud deployments'
      );
      if (config.isCloud) {
        return;
      }
      await setNightshiftEnabled(apiServices, true);
      await setNightshiftMultiSpaceEnabled(apiServices, false);
      await apiServices.spaces.create({ id: SPACE_ID, name: SPACE_ID });
      ({ cookieHeader } = await samlAuth.asInteractiveUser('admin'));
    });

    apiTest.afterAll(async ({ apiServices, config }) => {
      if (config.isCloud) {
        return;
      }
      await setNightshiftMultiSpaceEnabled(apiServices, null);
      await apiServices.spaces.delete(SPACE_ID);
    });

    apiTest('is refused while multi-space is off', async ({ apiClient }) => {
      const tick = await pollTick(apiClient, 400);

      expect(tick.body.message).toContain('only available in the "default" space');
    });

    apiTest(
      'without the detection account, is refused with multi-space on and leaves a refused run summary',
      async ({ apiClient, apiServices }) => {
        await setNightshiftMultiSpaceEnabled(apiServices, true);
        const headers = { ...COMMON_HEADERS, ...cookieHeader };
        const tick = await pollTick(apiClient, 503);

        const deadline = Date.now() + SUMMARY_TIMEOUT_MS;
        let runs: RunsResponse['runs'] = [];
        while (runs.length === 0 && Date.now() < deadline) {
          const response = await apiClient.get<RunsResponse>(`s/${SPACE_ID}/${RUNS_PATH}`, {
            headers,
            responseType: 'json',
          });
          expect(response).toHaveStatusCode(200);
          runs = response.body.runs;
          if (runs.length === 0) {
            await new Promise((resolve) => setTimeout(resolve, 1_000));
          }
        }

        expect(runs).toHaveLength(1);
        expect(runs[0]).toMatchObject({
          space_id: SPACE_ID,
          status: 'refused',
          strategies: [],
        });
        expect(runs[0].error).toBe(tick.body.message);
      }
    );
  }
);
