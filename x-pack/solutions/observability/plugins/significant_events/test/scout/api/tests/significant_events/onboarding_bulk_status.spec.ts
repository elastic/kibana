/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { expect } from '@kbn/scout-oblt/api';
import { tags } from '@kbn/scout-oblt';
import type { KbnClient } from '@kbn/scout-oblt';
import { v4 as uuidv4 } from 'uuid';
import { significantEventsApiTest as apiTest } from '../../fixtures';
import { COMMON_API_HEADERS } from '../../fixtures/constants';

const BULK_STATUS_ENDPOINT = 'internal/streams/onboarding/_bulk_status';
// On Cloud a flag override only applies on the node that served the PUT; the others pick it up
// through core's ~10s dynamic config poll.
const FLAG_PROPAGATION_POLL_OPTIONS = { timeout: 45_000, intervals: [1_000] };

const toSpaceIds = (value: unknown): string[] =>
  Array.isArray(value) &&
  value.every(
    (space) =>
      typeof space === 'object' && space !== null && 'id' in space && typeof space.id === 'string'
  )
    ? value.map((space) => space.id)
    : [];

const listPausedSpaceIds = async (kbnClient: KbnClient): Promise<Set<string>> => {
  const spaceIds = toSpaceIds(await kbnClient.spaces.list());
  const states = await Promise.all(
    spaceIds.map(async (id) => {
      const { data } = await kbnClient.request<unknown>({
        method: 'GET',
        path: `/s/${id}/internal/significant_events/maintenance/_status`,
        headers: COMMON_API_HEADERS,
        ignoreErrors: [403, 404],
      });
      return {
        id,
        state:
          typeof data === 'object' &&
          data !== null &&
          'state' in data &&
          typeof data.state === 'string'
            ? data.state
            : undefined,
      };
    })
  );
  return new Set(states.filter(({ state }) => state === 'paused').map(({ id }) => id));
};

const resumeNewlyPausedSpaces = async ({
  kbnClient,
  disableAttempted,
  spaceIdsPausedBeforeTest,
  resumeSignificantEvents,
}: {
  kbnClient: KbnClient;
  disableAttempted: boolean;
  spaceIdsPausedBeforeTest: Set<string>;
  resumeSignificantEvents: (params?: { spaceId?: string }) => Promise<void>;
}) => {
  if (!disableAttempted) {
    return;
  }

  const spaceIds = toSpaceIds(await kbnClient.spaces.list());
  await Promise.all(
    spaceIds
      .filter((id) => !spaceIdsPausedBeforeTest.has(id))
      .map((id) => resumeSignificantEvents(id === 'default' ? undefined : { spaceId: id }))
  );
};

apiTest.describe(
  'Onboarding bulk status API',
  { tag: [...tags.stateful.classic, ...tags.serverless.observability.complete] },
  () => {
    // Streams + availability are owned by global.setup.ts / global.teardown.ts for the whole run.
    // Per-test enable/disable below is intentional for the 403 denial path only. Disabling is
    // PUT-only, so the test polls for the 403; enabling waits for the flag to reach every node.

    apiTest(
      'returns not_started for every requested source id that has never been onboarded',
      async ({ apiClient, samlAuth }) => {
        const { cookieHeader } = await samlAuth.asStreamsAdmin();

        const sourceIds = [uuidv4(), uuidv4()];

        const response = await apiClient.post(BULK_STATUS_ENDPOINT, {
          headers: { ...COMMON_API_HEADERS, ...cookieHeader },
          body: { sourceIds },
          responseType: 'json',
        });

        expect(response.statusCode).toBe(200);
        // The response always contains an entry for every requested source id.
        expect(Object.keys(response.body).sort()).toStrictEqual([...sourceIds].sort());
        for (const sourceId of sourceIds) {
          expect(response.body[sourceId]).toStrictEqual({
            status: 'not_started',
            executionId: null,
          });
        }
      }
    );

    apiTest('rejects an empty sourceIds array', async ({ apiClient, samlAuth }) => {
      const { cookieHeader } = await samlAuth.asStreamsAdmin();

      const response = await apiClient.post(BULK_STATUS_ENDPOINT, {
        headers: { ...COMMON_API_HEADERS, ...cookieHeader },
        body: { sourceIds: [] },
        responseType: 'json',
      });

      expect(response.statusCode).toBe(400);
    });

    apiTest(
      'returns 403 when significant events is disabled',
      async ({ apiClient, samlAuth, apiServices, kbnClient }) => {
        apiTest.setTimeout(120_000);
        const { cookieHeader } = await samlAuth.asStreamsAdmin();
        const sourceIds = [uuidv4()];
        let spaceIdsPausedBeforeTest = new Set<string>();
        let disableAttempted = false;

        try {
          spaceIdsPausedBeforeTest = await listPausedSpaceIds(kbnClient);
          disableAttempted = true;
          await apiServices.significantEventsTest.disableSignificantEvents();

          await expect
            .poll(
              async () => {
                const response = await apiClient.post(BULK_STATUS_ENDPOINT, {
                  headers: { ...COMMON_API_HEADERS, ...cookieHeader },
                  body: { sourceIds },
                  responseType: 'json',
                });
                return response.statusCode;
              },
              {
                ...FLAG_PROPAGATION_POLL_OPTIONS,
                message: 'the bulk status endpoint is denied while the flag is off',
              }
            )
            .toBe(403);
        } finally {
          await apiServices.significantEventsTest.enableSignificantEvents();
          // Flag-off pauses every space and turning the flag back on does not resume.
          await resumeNewlyPausedSpaces({
            kbnClient,
            disableAttempted,
            spaceIdsPausedBeforeTest,
            resumeSignificantEvents: apiServices.significantEventsTest.resumeSignificantEvents,
          });
        }
      }
    );
  }
);
