/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { expect } from '@kbn/scout-oblt/api';
import { tags, type KibanaRole } from '@kbn/scout-oblt';
import { NIGHTSHIFT_ENABLED_FLAG, NIGHTSHIFT_FEATURE_ID } from '@kbn/nightshift-shared';
import type { NightshiftHealth } from '../../../../common/health';
import {
  apiTest,
  COMMON_HEADERS,
  NIGHTSHIFT_NO_ACCESS_ROLE,
  NIGHTSHIFT_READ_ROLE,
  uniqueId,
} from '../fixtures';

const MANAGE_ROLE: KibanaRole = {
  elasticsearch: { cluster: ['manage_security'], indices: [] },
  kibana: [
    {
      base: [],
      feature: {
        [NIGHTSHIFT_FEATURE_ID]: ['all'],
        agentBuilder: ['all'],
        workflowsManagement: ['all'],
        actions: ['read'],
      },
      spaces: ['*'],
    },
  ],
};
const HEALTH_PATH = 'internal/nightshift/health';
const AUTOMATIONS_PATH = 'internal/nightshift/automations';

apiTest.describe(
  'GET /internal/nightshift/health',
  { tag: [...tags.stateful.classic, ...tags.serverless.observability.complete] },
  () => {
    let automationId: string | undefined;

    apiTest.beforeAll(async ({ apiServices }) => {
      await apiServices.core.settings({
        'feature_flags.overrides': { [NIGHTSHIFT_ENABLED_FLAG]: true },
      });
    });

    apiTest.afterAll(async ({ apiClient, apiServices, samlAuth }) => {
      if (automationId) {
        const { cookieHeader } = await samlAuth.asInteractiveUser(MANAGE_ROLE);
        await apiClient.delete(`${AUTOMATIONS_PATH}/${automationId}`, {
          headers: { ...COMMON_HEADERS, ...cookieHeader },
        });
      }
      await apiServices.core.settings({
        'feature_flags.overrides': { [NIGHTSHIFT_ENABLED_FLAG]: null },
      });
    });

    apiTest('returns 403 without the read privilege', async ({ apiClient, samlAuth }) => {
      const { cookieHeader } = await samlAuth.asInteractiveUser(NIGHTSHIFT_NO_ACCESS_ROLE);
      const response = await apiClient.get(HEALTH_PATH, {
        headers: { ...COMMON_HEADERS, ...cookieHeader },
      });
      expect(response).toHaveStatusCode(403);
    });

    apiTest('returns a status and checks to a reader', async ({ apiClient, samlAuth }) => {
      const { cookieHeader } = await samlAuth.asInteractiveUser(NIGHTSHIFT_READ_ROLE);
      const response = await apiClient.get(HEALTH_PATH, {
        headers: { ...COMMON_HEADERS, ...cookieHeader },
        responseType: 'json',
      });
      expect(response).toHaveStatusCode(200);
      const { status, checks } = response.body as NightshiftHealth;
      expect(['healthy', 'warning', 'error', 'unverified']).toContain(status);
      expect(Array.isArray(checks)).toBe(true);
    });

    apiTest(
      'reports an enabled automation whose workflow was deleted as an error with the repair fix',
      async ({ apiClient, samlAuth }) => {
        const { cookieHeader } = await samlAuth.asInteractiveUser(MANAGE_ROLE);
        const headers = { ...COMMON_HEADERS, ...cookieHeader };
        const later = new Date(Date.now() + 12 * 60 * 60 * 1000);
        const name = uniqueId('scout-health');
        const created = await apiClient.post(AUTOMATIONS_PATH, {
          headers,
          responseType: 'json',
          body: {
            name,
            isEnabled: true,
            trigger: {
              rows: [
                {
                  kind: 'schedule',
                  schedulePreset: 'daily',
                  time: later.toISOString().slice(11, 16),
                  timezone: 'UTC',
                },
              ],
            },
            execution: { promptTemplate: 'Review health.' },
            completions: [],
            runtime: { dailyDispatchLimit: 3 },
          },
        });
        expect(created).toHaveStatusCode(200);
        const { id, workflowId } = created.body as { id: string; workflowId: string };
        automationId = id;
        await apiClient.delete('api/workflows', {
          headers: { ...headers, 'elastic-api-version': '2023-10-31' },
          body: { ids: [workflowId] },
        });

        const response = await apiClient.get(HEALTH_PATH, { headers, responseType: 'json' });
        expect(response).toHaveStatusCode(200);
        const health = response.body as NightshiftHealth;
        expect(health.status).toBe('error');
        expect(health.checks.find(({ item }) => item === name)).toMatchObject({
          area: 'automations',
          status: 'error',
          fix: 'repair',
        });
      }
    );
  }
);
