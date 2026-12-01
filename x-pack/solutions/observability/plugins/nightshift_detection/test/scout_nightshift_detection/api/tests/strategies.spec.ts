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
import type { StrategiesResponse } from '../../../../common/strategies';
import { apiTest, COMMON_HEADERS, setNightshiftEnabled } from '../fixtures';

const STRATEGIES_PATH = 'internal/nightshift/detection/strategies';
const RULES_PATH = 'api/alerting/v2/rules';
const STRATEGY_ID = 'known_failures';
const RULE_NAME = 'Strategies spec rule';
const OTHER_SPACE_ID = 'nightshift-strategies-scout';

/** Nightshift read and no Alerting privilege, so the rules can only come through the account. */
const NIGHTSHIFT_READ_ROLE: KibanaRole = {
  elasticsearch: { cluster: [], indices: [] },
  kibana: [{ base: [], feature: { [NIGHTSHIFT_FEATURE_ID]: ['read'] }, spaces: ['*'] }],
};

/** Opens Kibana without any Nightshift privilege; the role API needs some feature, so an unrelated one. */
const NIGHTSHIFT_NO_ACCESS_ROLE: KibanaRole = {
  elasticsearch: { cluster: [], indices: [] },
  kibana: [{ base: [], feature: { advancedSettings: ['read'] }, spaces: ['*'] }],
};

const RECONCILE_WORKFLOW_PATH =
  'api/workflows/workflow/system-nightshift-detection-reconcile-default';
const WORKFLOWS_API_VERSION = { 'elastic-api-version': '2023-10-31' } as const;

/** Managed workflows can't be edited, only turned on and off. */
const setReconcileWorkflowEnabled = async ({
  apiClient,
  cookieHeader,
  enabled,
}: {
  apiClient: ApiClientFixture;
  cookieHeader: Record<string, string>;
  enabled: boolean;
}) => {
  const response = await apiClient.put(RECONCILE_WORKFLOW_PATH, {
    headers: { ...COMMON_HEADERS, ...cookieHeader, ...WORKFLOWS_API_VERSION },
    body: { enabled },
  });
  expect(response).toHaveStatusCode(200);
};

const readStrategies = (
  apiClient: ApiClientFixture,
  cookieHeader: Record<string, string>,
  spacePrefix = ''
) =>
  apiClient.get<StrategiesResponse>(`${spacePrefix}${STRATEGIES_PATH}`, {
    headers: { ...COMMON_HEADERS, ...cookieHeader },
    responseType: 'json',
  });

apiTest.describe(
  'GET /internal/nightshift/detection/strategies',
  { tag: [...tags.stateful.classic, ...tags.serverless.observability.complete] },
  () => {
    let adminCookie: Record<string, string>;
    let ruleId: string;

    // A managed rule of Known failures, which the space's detection account lists.
    apiTest.beforeAll(async ({ apiClient, apiServices, samlAuth, config }) => {
      if (!config.isCloud) {
        await setNightshiftEnabled(apiServices, true);
      }
      await apiServices.spaces.create({ id: OTHER_SPACE_ID, name: OTHER_SPACE_ID });
      ({ cookieHeader: adminCookie } = await samlAuth.asInteractiveUser('admin'));

      // A source change earlier in the suite starts the reconcile workflow, which deletes every
      // managed rule no strategy wants, this one included. Off, with any run it has pending cancelled.
      await setReconcileWorkflowEnabled({ apiClient, cookieHeader: adminCookie, enabled: false });
      const cancelled = await apiClient.post(`${RECONCILE_WORKFLOW_PATH}/executions/cancel`, {
        headers: { ...COMMON_HEADERS, ...adminCookie, ...WORKFLOWS_API_VERSION },
      });
      expect(cancelled).toHaveStatusCode(200);

      const created = await apiClient.post(RULES_PATH, {
        headers: { ...COMMON_HEADERS, ...adminCookie },
        responseType: 'json',
        body: {
          kind: 'signal',
          metadata: {
            name: RULE_NAME,
            tags: [
              'nightshift:detection_engine:managed',
              `nightshift:detection_engine:strategy:${STRATEGY_ID}`,
            ],
          },
          time_field: '@timestamp',
          schedule: { every: '5m', lookback: '5m' },
          query: { base: 'FROM logs-* | STATS count = COUNT(*)' },
        },
      });
      expect(created).toHaveStatusCode(201);
      ruleId = created.body.id;
    });

    apiTest.afterAll(async ({ apiClient, apiServices, config }) => {
      await apiClient.delete(`${RULES_PATH}/${ruleId}`, {
        headers: { ...COMMON_HEADERS, ...adminCookie },
      });
      await setReconcileWorkflowEnabled({ apiClient, cookieHeader: adminCookie, enabled: true });
      await apiServices.spaces.delete(OTHER_SPACE_ID);
      if (!config.isCloud) {
        await setNightshiftEnabled(apiServices, null);
      }
    });

    apiTest(
      'a Nightshift reader lists each strategy with the rules the detection account reads',
      async ({ apiClient, samlAuth }) => {
        const { cookieHeader } = await samlAuth.asInteractiveUser(NIGHTSHIFT_READ_ROLE);

        const response = await readStrategies(apiClient, cookieHeader);

        expect(response).toHaveStatusCode(200);
        expect(response.body.rules_unavailable_reason).toBeUndefined();
        const knownFailures = response.body.strategies.find(({ id }) => id === STRATEGY_ID);
        expect(knownFailures?.rules?.find(({ id }) => id === ruleId)).toStrictEqual({
          id: ruleId,
          name: RULE_NAME,
          enabled: true,
          source_id: null,
        });
        expect(knownFailures?.health.id).toBe(STRATEGY_ID);
      }
    );

    apiTest(
      'a space without the detection account lists the strategies without rules',
      async ({ apiClient, samlAuth }) => {
        const { cookieHeader } = await samlAuth.asInteractiveUser(NIGHTSHIFT_READ_ROLE);

        const response = await readStrategies(apiClient, cookieHeader, `s/${OTHER_SPACE_ID}/`);

        expect(response).toHaveStatusCode(200);
        expect(response.body.rules_unavailable_reason).toBe('not_set_up');
        expect(response.body.strategies.map(({ id }) => id)).toContain(STRATEGY_ID);
        expect(response.body.strategies.filter(({ rules }) => rules !== null)).toStrictEqual([]);
      }
    );

    apiTest('refuses a user without Nightshift read', async ({ apiClient, samlAuth }) => {
      const { cookieHeader } = await samlAuth.asInteractiveUser(NIGHTSHIFT_NO_ACCESS_ROLE);

      const response = await readStrategies(apiClient, cookieHeader);

      expect(response).toHaveStatusCode(403);
    });
  }
);
