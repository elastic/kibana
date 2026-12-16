/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ApiClientFixture, KibanaRole } from '@kbn/scout-oblt';
import { tags } from '@kbn/scout-oblt';
import { expect } from '@kbn/scout-oblt/api';
import { NIGHTSHIFT_FEATURE_ID } from '@kbn/nightshift-shared';
import type { RunsResponse } from '../../../../common/run_summary';
import type { TickResult } from '../../../../common/tick';
import { apiTest, COMMON_HEADERS, setNightshiftEnabled, TICK_PATH } from '../fixtures';

const RUNS_PATH = 'internal/nightshift/detection/_debug/runs';
/** Unique per run, so a space left by an interrupted run can't fail this suite or be deleted by it. */
const OTHER_SPACE_ID = `nightshift-debug-runs-${Date.now()}`;

/** The workflow `_enable` installs ticks every minute and can hold the space for a moment. */
const MAX_TICK_ATTEMPTS = 5;
/** A run's summary is stored without a refresh, so it shows up a moment after the tick. */
const SUMMARY_TIMEOUT_MS = 20_000;

/** Holds `manage_nightshift`, which the inspector's routes require. */
const NIGHTSHIFT_MANAGE_ROLE: KibanaRole = {
  elasticsearch: { cluster: [], indices: [] },
  kibana: [{ base: [], feature: { [NIGHTSHIFT_FEATURE_ID]: ['all'] }, spaces: ['*'] }],
};

/** Holds `read_nightshift` only. */
const NIGHTSHIFT_READ_ROLE: KibanaRole = {
  elasticsearch: { cluster: [], indices: [] },
  kibana: [{ base: [], feature: { [NIGHTSHIFT_FEATURE_ID]: ['read'] }, spaces: ['*'] }],
};

const listRuns = (
  apiClient: ApiClientFixture,
  cookieHeader: Record<string, string>,
  spacePrefix = ''
) =>
  apiClient.get<RunsResponse>(`${spacePrefix}${RUNS_PATH}`, {
    headers: { ...COMMON_HEADERS, ...cookieHeader },
    responseType: 'json',
  });

/** Ticks until no other run holds the space, so a tick of the engine's own workflow can't fail it. */
const tickUntilRun = async (
  apiClient: ApiClientFixture,
  cookieHeader: Record<string, string>
): Promise<TickResult> => {
  for (let attempt = 1; ; attempt++) {
    const { body } = await apiClient.post<TickResult>(TICK_PATH, {
      headers: { ...COMMON_HEADERS, ...cookieHeader },
      body: {},
      responseType: 'json',
    });
    if (body.status !== 'busy' || attempt === MAX_TICK_ATTEMPTS) {
      return body;
    }
    await new Promise((resolve) => setTimeout(resolve, 1_000));
  }
};

/**
 * Lists the runs until every one of `runIds` is among them, or time runs out. Each read must be a
 * valid list, so an error response fails the test instead of passing for a summary still in flight.
 */
const listRunsUntilStored = async ({
  apiClient,
  cookieHeader,
  runIds,
}: {
  apiClient: ApiClientFixture;
  cookieHeader: Record<string, string>;
  runIds: string[];
}) => {
  const deadline = Date.now() + SUMMARY_TIMEOUT_MS;
  for (;;) {
    const response = await listRuns(apiClient, cookieHeader);
    expect(response).toHaveStatusCode(200);
    expect(Array.isArray(response.body.runs)).toBe(true);
    const stored = runIds.every((runId) => response.body.runs.some((run) => run.run_id === runId));
    if (stored || Date.now() >= deadline) {
      return response;
    }
    await new Promise((resolve) => setTimeout(resolve, 1_000));
  }
};

apiTest.describe(
  'GET /internal/nightshift/detection/_debug/runs',
  { tag: [...tags.stateful.classic, ...tags.serverless.observability.complete] },
  () => {
    apiTest.beforeAll(async ({ apiServices, config }) => {
      if (!config.isCloud) {
        await setNightshiftEnabled(apiServices, true);
      }
      await apiServices.spaces.create({ id: OTHER_SPACE_ID, name: OTHER_SPACE_ID });
    });

    apiTest.afterAll(async ({ apiServices, config }) => {
      await apiServices.spaces.delete(OTHER_SPACE_ID);
      if (!config.isCloud) {
        await setNightshiftEnabled(apiServices, null);
      }
    });

    apiTest(
      'a Nightshift manager lists the runs of two ticks, newest first',
      async ({ apiClient, samlAuth }) => {
        const { cookieHeader: adminCookie } = await samlAuth.asInteractiveUser('admin');
        const older = await tickUntilRun(apiClient, adminCookie);
        const newer = await tickUntilRun(apiClient, adminCookie);
        expect(older.status).toBe('completed');
        expect(newer.status).toBe('completed');

        const { cookieHeader } = await samlAuth.asInteractiveUser(NIGHTSHIFT_MANAGE_ROLE);
        const { body } = await listRunsUntilStored({
          apiClient,
          cookieHeader,
          runIds: [older.run_id, newer.run_id],
        });

        const runIds = body.runs.map((run) => run.run_id);
        expect(runIds).toContain(older.run_id);
        expect(runIds).toContain(newer.run_id);
        expect(runIds.indexOf(newer.run_id)).toBeLessThan(runIds.indexOf(older.run_id));
        // The whole list is newest first, by when each run ended.
        const endedAt = body.runs.map((run) => run['@timestamp']);
        // Without a timestamp on every run, both sides below would be equal lists of `undefined`.
        expect(endedAt.every((timestamp) => typeof timestamp === 'string')).toBe(true);
        expect(endedAt).toStrictEqual([...endedAt].sort().reverse());
        expect(body.runs.find(({ run_id: runId }) => runId === newer.run_id)).toMatchObject({
          space_id: 'default',
          status: 'ok',
        });
      }
    );

    apiTest(
      "another space lists none of the default space's runs",
      async ({ apiClient, samlAuth }) => {
        const { cookieHeader: adminCookie } = await samlAuth.asInteractiveUser('admin');
        const tick = await tickUntilRun(apiClient, adminCookie);
        expect(tick.status).toBe('completed');

        const { cookieHeader } = await samlAuth.asInteractiveUser(NIGHTSHIFT_MANAGE_ROLE);
        // The run is visible in its own space, so an empty answer below can't be an empty stream.
        const { body: owning } = await listRunsUntilStored({
          apiClient,
          cookieHeader,
          runIds: [tick.run_id],
        });
        expect(owning.runs.map((run) => run.run_id)).toContain(tick.run_id);

        const response = await listRuns(apiClient, cookieHeader, `s/${OTHER_SPACE_ID}/`);

        expect(response).toHaveStatusCode(200);
        // Whatever the other space lists belongs to it, so older default runs can't slip through.
        expect(
          response.body.runs.every(({ space_id: spaceId }) => spaceId === OTHER_SPACE_ID)
        ).toBe(true);
      }
    );

    apiTest('refuses a Nightshift reader', async ({ apiClient, samlAuth }) => {
      const { cookieHeader } = await samlAuth.asInteractiveUser(NIGHTSHIFT_READ_ROLE);

      const response = await listRuns(apiClient, cookieHeader);

      expect(response).toHaveStatusCode(403);
    });
  }
);
