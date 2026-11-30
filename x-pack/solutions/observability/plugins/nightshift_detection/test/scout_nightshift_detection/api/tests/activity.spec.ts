/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ApiClientFixture } from '@kbn/scout-oblt';
import { tags } from '@kbn/scout-oblt';
import { expect } from '@kbn/scout-oblt/api';
import type { ActivityResponse } from '../../../../common/activity';
import {
  ACTIVITY_PATH,
  apiTest,
  COMMON_HEADERS,
  createRetiredStrategyRule,
  NIGHTSHIFT_NO_ACCESS_ROLE,
  NIGHTSHIFT_READ_ROLE,
  RECONCILE_PATH,
  RULES_PATH,
  setNightshiftEnabled,
} from '../fixtures';

/** Names this spec's rules, so its reads skip what other specs leave behind. */
const STRATEGY = 'retired_activity_scout';
const RULE_COUNT = 3;
const OTHER_SPACE_ID = 'nightshift-activity-scout';

/** Entries are stored when the run ends, without a refresh, so they show up a moment later. */
const ENTRIES_TIMEOUT_MS = 20_000;

const readActivity = (
  apiClient: ApiClientFixture,
  cookieHeader: Record<string, string>,
  query: Record<string, string | number>,
  spacePrefix = ''
) =>
  apiClient.get<ActivityResponse>(
    `${spacePrefix}${ACTIVITY_PATH}?${new URLSearchParams(
      Object.entries(query).map(([key, value]) => [key, String(value)])
    )}`,
    { headers: { ...COMMON_HEADERS, ...cookieHeader }, responseType: 'json' }
  );

apiTest.describe(
  'GET /internal/nightshift/detection/activity',
  { tag: [...tags.stateful.classic, ...tags.serverless.observability.complete] },
  () => {
    let adminCookie: Record<string, string>;
    let ruleIds: string[] = [];
    let runId: string;

    // One reconciliation deletes this spec's rules, each a `rules deleted` entry of the same run.
    apiTest.beforeAll(async ({ apiClient, apiServices, samlAuth, config }) => {
      if (!config.isCloud) {
        await setNightshiftEnabled(apiServices, true);
      }
      await apiServices.spaces.create({ id: OTHER_SPACE_ID, name: OTHER_SPACE_ID });
      ({ cookieHeader: adminCookie } = await samlAuth.asInteractiveUser('admin'));
      const headers = { ...COMMON_HEADERS, ...adminCookie };

      for (let index = 0; index < RULE_COUNT; index++) {
        ruleIds.push(await createRetiredStrategyRule({ apiClient, headers, strategy: STRATEGY }));
      }

      const reconcile = await apiClient.post(RECONCILE_PATH, {
        headers,
        body: {},
        responseType: 'json',
      });
      expect(reconcile).toHaveStatusCode(200);
      expect(reconcile.body.status).toBe('completed');
      runId = reconcile.body.run_id;

      const deadline = Date.now() + ENTRIES_TIMEOUT_MS;
      let stored = 0;
      while (stored < RULE_COUNT && Date.now() < deadline) {
        const { body } = await readActivity(apiClient, adminCookie, {
          run_id: runId,
          strategy: STRATEGY,
        });
        stored = body.entries.length;
        if (stored < RULE_COUNT) {
          await new Promise((resolve) => setTimeout(resolve, 1_000));
        }
      }
    });

    apiTest.afterAll(async ({ apiClient, apiServices, config }) => {
      // The reconciliation deleted the rules unless it failed; a deleted rule answers 404.
      const headers = { ...COMMON_HEADERS, ...adminCookie };
      await Promise.all(ruleIds.map((id) => apiClient.delete(`${RULES_PATH}/${id}`, { headers })));
      ruleIds = [];
      await apiServices.spaces.delete(OTHER_SPACE_ID);
      if (!config.isCloud) {
        await setNightshiftEnabled(apiServices, null);
      }
    });

    apiTest(
      "a Nightshift reader reads a reconciliation's entries by its run id",
      async ({ apiClient, samlAuth }) => {
        const { cookieHeader } = await samlAuth.asInteractiveUser(NIGHTSHIFT_READ_ROLE);

        const response = await readActivity(apiClient, cookieHeader, {
          run_id: runId,
          strategy: STRATEGY,
        });

        expect(response).toHaveStatusCode(200);
        expect(response.body.search_after).toBeUndefined();
        const { entries } = response.body;
        expect(entries.map(({ rule_id: ruleId }) => ruleId).sort()).toStrictEqual(
          [...ruleIds].sort()
        );
        entries.forEach((entry) =>
          expect(entry).toMatchObject({
            run_id: runId,
            space_id: 'default',
            step: 'rules',
            action: 'deleted',
            strategy: STRATEGY,
          })
        );
        // A run reads in the order its recorder set, newest first.
        const sequences = entries.map(({ sequence }) => sequence);
        expect(sequences).toStrictEqual([...sequences].sort((a, b) => b - a));
      }
    );

    apiTest('pages with search_after and ends on a short page', async ({ apiClient }) => {
      const query = { run_id: runId, strategy: STRATEGY, size: RULE_COUNT - 1 };

      const first = await readActivity(apiClient, adminCookie, query);
      expect(first).toHaveStatusCode(200);
      expect(first.body.entries).toHaveLength(RULE_COUNT - 1);
      expect(typeof first.body.search_after).toBe('string');

      const last = await readActivity(apiClient, adminCookie, {
        ...query,
        search_after: first.body.search_after as string,
      });
      expect(last).toHaveStatusCode(200);
      expect(last.body.entries).toHaveLength(1);
      expect(last.body.search_after).toBeUndefined();

      const read = [...first.body.entries, ...last.body.entries].map(({ rule_id: id }) => id);
      expect(read.sort()).toStrictEqual([...ruleIds].sort());
    });

    apiTest("another space reads none of the default space's entries", async ({ apiClient }) => {
      const response = await readActivity(
        apiClient,
        adminCookie,
        { run_id: runId },
        `s/${OTHER_SPACE_ID}/`
      );

      expect(response).toHaveStatusCode(200);
      expect(response.body).toStrictEqual({ entries: [] });
    });

    apiTest('refuses a user without Nightshift read', async ({ apiClient, samlAuth }) => {
      const { cookieHeader } = await samlAuth.asInteractiveUser(NIGHTSHIFT_NO_ACCESS_ROLE);

      const response = await readActivity(apiClient, cookieHeader, { run_id: runId });

      expect(response).toHaveStatusCode(403);
    });

    // Shared by every engine route; checked here once.
    apiTest('answers 404 while Nightshift is off', async ({ apiClient, apiServices, config }) => {
      apiTest.skip(config.isCloud === true, 'The feature flag cannot be overridden on Cloud');
      await setNightshiftEnabled(apiServices, false);
      try {
        const response = await readActivity(apiClient, adminCookie, { run_id: runId });

        expect(response).toHaveStatusCode(404);
      } finally {
        await setNightshiftEnabled(apiServices, true);
      }
    });
  }
);
