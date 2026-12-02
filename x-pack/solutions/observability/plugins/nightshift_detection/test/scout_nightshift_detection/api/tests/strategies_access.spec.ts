/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { tags } from '@kbn/scout-oblt';
import { expect } from '@kbn/scout-oblt/api';
import {
  apiTest,
  NIGHTSHIFT_NO_ACCESS_ROLE,
  readStrategies,
  setNightshiftEnabled,
} from '../fixtures';

// Apart from strategies.spec.ts so a rule or workflow setup failure there can't hide this check.
apiTest.describe(
  'GET /internal/nightshift/detection/strategies without Nightshift read',
  { tag: [...tags.stateful.classic, ...tags.serverless.observability.complete] },
  () => {
    // Left on afterwards, as global setup left it: turning it off would pause the background work.
    apiTest.beforeAll(async ({ apiServices, config }) => {
      if (!config.isCloud) {
        await setNightshiftEnabled(apiServices, true);
      }
    });

    apiTest('refuses a user without Nightshift read', async ({ apiClient, samlAuth }) => {
      const { cookieHeader } = await samlAuth.asInteractiveUser(NIGHTSHIFT_NO_ACCESS_ROLE);

      const response = await readStrategies(apiClient, cookieHeader);

      expect(response).toHaveStatusCode(403);
    });
  }
);
