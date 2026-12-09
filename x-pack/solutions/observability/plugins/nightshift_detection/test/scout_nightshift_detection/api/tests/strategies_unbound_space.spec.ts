/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { randomUUID } from 'crypto';
import { tags } from '@kbn/scout-oblt';
import { expect } from '@kbn/scout-oblt/api';
import { apiTest, NIGHTSHIFT_READ_ROLE, readStrategies, setNightshiftEnabled } from '../fixtures';

const STRATEGY_ID = 'known_failures';
// Unique per run, so a space a failed run left behind can't fail the setup with a 409.
const SPACE_ID = `nightshift-strategies-${randomUUID()}`;

// Apart from strategies.spec.ts so a failure of its rule or workflow setup can't hide this check.
apiTest.describe(
  'GET /internal/nightshift/detection/strategies in a space without the detection account',
  { tag: [...tags.stateful.classic, ...tags.serverless.observability.complete] },
  () => {
    // Left on afterwards, as global setup left it: turning it off would pause the background work.
    apiTest.beforeAll(async ({ apiServices, config }) => {
      if (!config.isCloud) {
        await setNightshiftEnabled(apiServices, true);
      }
      await apiServices.spaces.create({ id: SPACE_ID, name: SPACE_ID });
    });

    apiTest.afterAll(async ({ apiServices }) => {
      await apiServices.spaces.delete(SPACE_ID);
    });

    apiTest('lists the strategies without rules', async ({ apiClient, samlAuth }) => {
      const { cookieHeader } = await samlAuth.asInteractiveUser(NIGHTSHIFT_READ_ROLE);

      const response = await readStrategies(apiClient, cookieHeader, `s/${SPACE_ID}/`);

      expect(response).toHaveStatusCode(200);
      expect(response.body.rules_unavailable_reason).toBe('not_set_up');
      expect(response.body.strategies.map(({ id }) => id)).toContain(STRATEGY_ID);
      expect(response.body.strategies.filter(({ rules }) => rules !== null)).toStrictEqual([]);
    });
  }
);
