/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRole } from '@kbn/scout-oblt';
import { tags } from '@kbn/scout-oblt';
import { expect } from '@kbn/scout-oblt/api';
import type { StrategiesResponse } from '../../../../common/strategies';
import { apiTest, COMMON_HEADERS, setNightshiftEnabled } from '../fixtures';

const STRATEGIES_PATH = 'internal/nightshift/detection/strategies';

/** Opens Kibana without any Nightshift privilege; the role API needs some feature, so an unrelated one. */
const NIGHTSHIFT_NO_ACCESS_ROLE: KibanaRole = {
  elasticsearch: { cluster: [], indices: [] },
  kibana: [{ base: [], feature: { advancedSettings: ['read'] }, spaces: ['*'] }],
};

// Apart from strategies.spec.ts so a rule or workflow setup failure there can't hide this check.
apiTest.describe(
  'GET /internal/nightshift/detection/strategies without Nightshift read',
  { tag: [...tags.stateful.classic, ...tags.serverless.observability.complete] },
  () => {
    apiTest.beforeAll(async ({ apiServices, config }) => {
      if (!config.isCloud) {
        await setNightshiftEnabled(apiServices, true);
      }
    });

    apiTest.afterAll(async ({ apiServices, config }) => {
      if (!config.isCloud) {
        await setNightshiftEnabled(apiServices, null);
      }
    });

    apiTest('refuses a user without Nightshift read', async ({ apiClient, samlAuth }) => {
      const { cookieHeader } = await samlAuth.asInteractiveUser(NIGHTSHIFT_NO_ACCESS_ROLE);

      const response = await apiClient.get<StrategiesResponse>(STRATEGIES_PATH, {
        headers: { ...COMMON_HEADERS, ...cookieHeader },
        responseType: 'json',
      });

      expect(response).toHaveStatusCode(403);
    });
  }
);
