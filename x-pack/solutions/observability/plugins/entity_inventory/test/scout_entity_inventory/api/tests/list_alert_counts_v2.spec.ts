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
import type { PlannedV2Alerts } from '../fixtures';
import {
  apiTest,
  buildDisabledRule,
  cleanV2Alerts,
  INTERNAL_HEADERS,
  listPath,
  planV2Alerts,
  seedV2Alerts,
} from '../fixtures';

// Unique per run, so setup and teardown touch only the space this run created.
const SPACE_ID = `entity-inventory-v2-alert-counts-${randomUUID()}`;

// The archive writes every deployment at 10:00:00 and 10:01:00 on 2026-11-01.
const WINDOW = { from: '2026-11-01T09:00:00.000Z', to: '2026-11-01T11:00:00.000Z' };
const CART_API_ID = 'k8s.deployment:scout-cluster/checkout/cart-api';

// Of the alerts planned in the test space, two of the kept rule are active and count. The others
// must not: one is recovered, one groups by the deployment name only, one belongs to a rule that
// was deleted, two belong to rules that carry the entity's values in their rows without grouping by
// them, and one is in the default space; see `fixtures/v2_alerts.ts`.
const TEST_SPACE_COUNT = 2;

const RULES_PATH = 'api/alerting/v2/rules';

type AlertCountsErrors = Array<{
  indexPattern: string;
  kind: string;
  status: number | null;
  reason: string;
}>;

interface AlertCounts {
  byEntityId: Record<string, number>;
  inMaintenanceByEntityId: Record<string, number>;
  errors: AlertCountsErrors;
}

interface AlertCountsDiagnostic {
  query: { indexPattern: string; esql: string; rowCount: number; error: unknown } | null;
  errors: AlertCountsErrors;
}

interface AlertCountsResponse {
  alertCounts?: AlertCounts;
  alertCountsBySystem?: { classic: AlertCountsDiagnostic; v2?: AlertCountsDiagnostic };
}

apiTest.describe(
  'POST /internal/entity_inventory/entities/{type}/_list with includeAlertCounts, alerting v2',
  { tag: [...tags.stateful.classic, ...tags.serverless.observability.complete] },
  () => {
    let adminCookieHeader: Record<string, string>;
    let planned: PlannedV2Alerts | undefined;

    apiTest.beforeAll(async ({ samlAuth, apiServices, apiClient, esClient }) => {
      // Internal routes are called by the browser with a session cookie, not an API key.
      ({ cookieHeader: adminCookieHeader } = await samlAuth.asInteractiveUser('admin'));
      await apiServices.spaces.create({ id: SPACE_ID });
      // Planned before any write, so teardown can remove the events even if a write fails part way.
      planned = planV2Alerts(SPACE_ID);

      const headers = { ...INTERNAL_HEADERS, ...adminCookieHeader };
      for (const rule of planned.rules) {
        const created = await apiClient.post(`s/${SPACE_ID}/${RULES_PATH}`, {
          headers,
          body: buildDisabledRule(rule),
          responseType: 'json',
        });
        expect(created).toHaveStatusCode(201);
      }
      await seedV2Alerts(esClient, planned);
      // The events of the removed rule stay in `.rule-events`, as they do when a rule is deleted.
      const removed = await apiClient.delete(
        `s/${SPACE_ID}/${RULES_PATH}/${planned.removedRuleId}`,
        { headers }
      );
      expect(removed).toHaveStatusCode(204);
    });

    apiTest.afterAll(async ({ apiServices, apiClient, esClient }) => {
      try {
        if (planned) {
          await cleanV2Alerts(esClient, planned);
          // The removed rule is already gone; deleting the others is part of the cleanup. The
          // space is deleted with them in the `finally`, so a failure here only leaves rules in it.
          for (const ruleId of planned.ruleIds.filter((id) => id !== planned?.removedRuleId)) {
            await apiClient.delete(`s/${SPACE_ID}/${RULES_PATH}/${ruleId}`, {
              headers: { ...INTERNAL_HEADERS, ...adminCookieHeader },
            });
          }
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
      'counts the active alerts of the rules that exist in the request space, for an entity whose identity they reproduce',
      async ({ apiClient }) => {
        const response = await postList(apiClient, `s/${SPACE_ID}/`, {
          ...WINDOW,
          includeAlertCounts: true,
        });

        expect(response).toHaveStatusCode(200);
        const { alertCounts, alertCountsBySystem }: AlertCountsResponse = response.body;
        // The one count of the response adds both systems. The classic count sees none of these
        // alerts, so it is the v2 count here.
        expect(alertCounts?.byEntityId[CART_API_ID]).toBe(TEST_SPACE_COUNT);
        expect(alertCounts?.inMaintenanceByEntityId).toStrictEqual({});
        expect(alertCounts?.errors).toStrictEqual([]);
        expect(alertCounts && 'query' in alertCounts).toBe(false);
        // Each system reports its own query and errors, without counts.
        expect(alertCountsBySystem?.v2?.query?.indexPattern).toBe('.rule-events');
        expect(alertCountsBySystem?.v2?.query?.error).toBeNull();
        expect(alertCountsBySystem?.v2?.errors).toStrictEqual([]);
        expect(alertCountsBySystem?.classic.query?.error).toBeNull();
        expect(alertCountsBySystem?.classic.errors).toStrictEqual([]);
        expect(Object.keys(alertCountsBySystem?.v2 ?? {}).sort()).toStrictEqual([
          'errors',
          'query',
        ]);
      }
    );

    apiTest('returns no alert counts without includeAlertCounts', async ({ apiClient }) => {
      const response = await postList(apiClient, `s/${SPACE_ID}/`, WINDOW);

      expect(response).toHaveStatusCode(200);
      expect('alertCounts' in response.body).toBe(false);
      expect('alertCountsBySystem' in response.body).toBe(false);
    });
  }
);
