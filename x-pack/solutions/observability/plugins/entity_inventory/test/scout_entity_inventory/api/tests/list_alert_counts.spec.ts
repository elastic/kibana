/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { randomUUID } from 'crypto';
import type { ApiClientFixture } from '@kbn/scout-oblt';
import { tags } from '@kbn/scout-oblt';
import { expect } from '@kbn/scout-oblt/api';
import type { PlannedEntityAlerts } from '../fixtures';
import {
  apiTest,
  cleanEntityAlerts,
  INTERNAL_HEADERS,
  listPath,
  planEntityAlerts,
  seedEntityAlerts,
} from '../fixtures';

// Unique per run, so setup and teardown touch only the space this run created.
const SPACE_ID = `entity-inventory-alert-counts-${randomUUID()}`;

// The archive writes every deployment at 10:00:00 and 10:01:00 on 2026-11-01.
const WINDOW = { from: '2026-11-01T09:00:00.000Z', to: '2026-11-01T11:00:00.000Z' };
const CART_API_ID = 'k8s.deployment:checkout/cart-api';

// The alerts are seeded as one active and one recovered alert in the test space, and two active alerts
// in the default space, so each space has a different count; see `fixtures/alerts.ts`.
const TEST_SPACE_COUNT = 1;
const DEFAULT_SPACE_COUNT = 2;

interface AlertCountsResponse {
  alertCounts?: {
    byEntityId: Record<string, number>;
    errors: Array<{ indexPattern: string; kind: string; status: number | null; reason: string }>;
  };
}

apiTest.describe(
  'POST /internal/entity_inventory/entities/{type}/_list with includeAlertCounts',
  { tag: [...tags.stateful.classic, ...tags.serverless.observability.complete] },
  () => {
    let adminCookieHeader: Record<string, string>;
    let plannedAlerts: PlannedEntityAlerts | undefined;

    apiTest.beforeAll(async ({ samlAuth, apiServices, esClient }) => {
      // Internal routes are called by the browser with a session cookie, not an API key.
      ({ cookieHeader: adminCookieHeader } = await samlAuth.asInteractiveUser('admin'));
      await apiServices.spaces.create({ id: SPACE_ID });
      // Planned before the write, so teardown can remove the alerts even if the write fails part way.
      plannedAlerts = planEntityAlerts(SPACE_ID);
      await seedEntityAlerts(esClient, plannedAlerts);
    });

    apiTest.afterAll(async ({ apiServices, esClient }) => {
      try {
        if (plannedAlerts) {
          await cleanEntityAlerts(esClient, plannedAlerts);
        }
      } finally {
        await apiServices.spaces.delete(SPACE_ID);
      }
    });

    const postList = (apiClient: ApiClientFixture, spacePrefix: string, body: object) =>
      apiClient.post(`${spacePrefix}${listPath('k8s.deployment')}`, {
        headers: { ...INTERNAL_HEADERS, ...adminCookieHeader },
        body,
        responseType: 'json',
      });

    apiTest(
      "counts only the active alerts of the request's space for an entity whose identity they reproduce",
      async ({ apiClient }) => {
        const response = await postList(apiClient, `s/${SPACE_ID}/`, {
          ...WINDOW,
          includeAlertCounts: true,
        });

        expect(response).toHaveStatusCode(200);
        const { alertCounts }: AlertCountsResponse = response.body;
        expect(alertCounts?.byEntityId[CART_API_ID]).toBe(TEST_SPACE_COUNT);
        expect(alertCounts?.errors).toStrictEqual([]);
      }
    );

    apiTest(
      'counts the alerts of the default space when it is the request space',
      async ({ apiClient }) => {
        const response = await postList(apiClient, '', { ...WINDOW, includeAlertCounts: true });

        expect(response).toHaveStatusCode(200);
        const { alertCounts }: AlertCountsResponse = response.body;
        expect(alertCounts?.byEntityId[CART_API_ID]).toBe(DEFAULT_SPACE_COUNT);
        expect(alertCounts?.errors).toStrictEqual([]);
      }
    );

    apiTest('returns no alert counts without includeAlertCounts', async ({ apiClient }) => {
      const response = await postList(apiClient, `s/${SPACE_ID}/`, WINDOW);

      expect(response).toHaveStatusCode(200);
      expect('alertCounts' in response.body).toBe(false);
    });
  }
);
