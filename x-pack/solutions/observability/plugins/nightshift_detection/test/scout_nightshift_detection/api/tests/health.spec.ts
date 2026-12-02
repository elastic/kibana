/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ApiClientFixture } from '@kbn/scout-oblt';
import { tags } from '@kbn/scout-oblt';
import { expect } from '@kbn/scout-oblt/api';
import type { EngineHealth } from '../../../../common/health';
import {
  apiTest,
  COMMON_HEADERS,
  HEALTH_PATH,
  NIGHTSHIFT_DEFAULT_SPACE_READ_ROLE,
  NIGHTSHIFT_NO_ACCESS_ROLE,
  NIGHTSHIFT_READ_ROLE,
  setNightshiftEnabled,
  tickUntilRun,
} from '../fixtures';

/** Unique per run, so a space a crashed run left behind is never created over or deleted. */
const OTHER_SPACE_ID = `nightshift-health-${Date.now()}`;

/** A run's summary is stored without a refresh, so it shows up a moment after the tick. */
const SUMMARY_TIMEOUT_MS = 20_000;

/** Health only reads the last hour of runs, so an older run could age out between two reads. */
const RECENT_RUN_MS = 30 * 60_000;

const readHealth = (
  apiClient: ApiClientFixture,
  cookieHeader: Record<string, string>,
  spacePrefix = ''
) =>
  apiClient.get<EngineHealth>(`${spacePrefix}${HEALTH_PATH}`, {
    headers: { ...COMMON_HEADERS, ...cookieHeader },
    responseType: 'json',
  });

/** Reads the health until it shows a run that started at `since` or later, or time runs out. */
const readHealthAfterRun = async ({
  apiClient,
  cookieHeader,
  since,
}: {
  apiClient: ApiClientFixture;
  cookieHeader: Record<string, string>;
  since: number;
}) => {
  // The clocks of the runner and Kibana may differ by a moment.
  const ranSince = ({ last_run_at: lastRunAt }: EngineHealth) =>
    lastRunAt !== null && Date.parse(lastRunAt) >= since - 1_000;
  const deadline = Date.now() + SUMMARY_TIMEOUT_MS;
  let response = await readHealth(apiClient, cookieHeader);
  // A non-200 stops the polling, so the caller reports its status instead of waiting it out.
  while (response.statusCode === 200 && !ranSince(response.body) && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    response = await readHealth(apiClient, cookieHeader);
  }

  return { response, ranSince: ranSince(response.body) };
};

apiTest.describe(
  'GET /internal/nightshift/detection/health',
  { tag: [...tags.stateful.classic, ...tags.serverless.observability.complete] },
  () => {
    apiTest.beforeAll(async ({ apiServices, config }) => {
      if (!config.isCloud) {
        await setNightshiftEnabled(apiServices, true);
      }
      await apiServices.spaces.create({ id: OTHER_SPACE_ID, name: OTHER_SPACE_ID });
    });

    apiTest.afterAll(async ({ apiServices, config }) => {
      try {
        await apiServices.spaces.delete(OTHER_SPACE_ID);
      } finally {
        if (!config.isCloud) {
          await setNightshiftEnabled(apiServices, null);
        }
      }
    });

    apiTest(
      'a Nightshift reader sees a set-up space that just ran as healthy',
      async ({ apiClient, samlAuth }) => {
        const { cookieHeader: adminCookie } = await samlAuth.asInteractiveUser('admin');
        const tickedAt = Date.now();
        const tick = await tickUntilRun(apiClient, adminCookie);
        expect(tick.body.status).toBe('completed');

        const { cookieHeader } = await samlAuth.asInteractiveUser(NIGHTSHIFT_READ_ROLE);
        const { response, ranSince } = await readHealthAfterRun({
          apiClient,
          cookieHeader,
          since: tickedAt,
        });

        expect(response).toHaveStatusCode(200);
        expect(ranSince).toBe(true);
        expect(response.body).toMatchObject({ status: 'healthy', reasons: [] });
        expect(response.body.strategies.map(({ id }) => id)).toContain('known_failures');
      }
    );

    apiTest(
      'a space without the detection account reads as not set up',
      async ({ apiClient, samlAuth }) => {
        const { cookieHeader } = await samlAuth.asInteractiveUser(NIGHTSHIFT_READ_ROLE);

        // The default space needs a visible run, or a missing space filter would also read as null.
        // A recent run counts, so a tick is only started when there is none yet.
        const recentSince = Date.now() - RECENT_RUN_MS;
        const defaultSpace = await readHealth(apiClient, cookieHeader);
        expect(defaultSpace).toHaveStatusCode(200);
        const { last_run_at: lastRunAt } = defaultSpace.body;
        if (!lastRunAt || Date.parse(lastRunAt) < recentSince) {
          const { cookieHeader: adminCookie } = await samlAuth.asInteractiveUser('admin');
          await tickUntilRun(apiClient, adminCookie);
        }
        const { ranSince } = await readHealthAfterRun({
          apiClient,
          cookieHeader,
          since: recentSince,
        });
        expect(ranSince).toBe(true);

        const response = await readHealth(apiClient, cookieHeader, `s/${OTHER_SPACE_ID}/`);

        expect(response).toHaveStatusCode(200);
        expect(response.body).toMatchObject({ status: 'not_set_up', last_run_at: null });
      }
    );

    apiTest('refuses a user without Nightshift read', async ({ apiClient, samlAuth }) => {
      const { cookieHeader } = await samlAuth.asInteractiveUser(NIGHTSHIFT_NO_ACCESS_ROLE);

      const response = await readHealth(apiClient, cookieHeader);

      expect(response).toHaveStatusCode(403);
    });

    apiTest(
      'refuses a reader whose Nightshift read is granted in another space',
      async ({ apiClient, samlAuth }) => {
        const { cookieHeader } = await samlAuth.asInteractiveUser(
          NIGHTSHIFT_DEFAULT_SPACE_READ_ROLE
        );

        // The grant has to work where it was assigned, or the 403 below proves nothing.
        expect(await readHealth(apiClient, cookieHeader)).toHaveStatusCode(200);

        const response = await readHealth(apiClient, cookieHeader, `s/${OTHER_SPACE_ID}/`);

        expect(response).toHaveStatusCode(403);
      }
    );
  }
);
