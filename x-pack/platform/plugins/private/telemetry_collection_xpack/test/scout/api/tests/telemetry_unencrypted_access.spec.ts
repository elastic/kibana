/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { tags } from '@kbn/scout';
import { expect } from '@kbn/scout/api';
import { apiTest, postUsageStats } from '../fixtures';

type CookieHeader = Record<string, string>;

// Only users with a global Kibana privilege ("all" or "read") can read unencrypted telemetry.
apiTest.describe('Unencrypted telemetry access', { tag: tags.stateful.classic }, () => {
  let admin: CookieHeader;
  let globalRead: CookieHeader;
  let noGlobalPrivilege: CookieHeader;

  apiTest.beforeAll(async ({ samlAuth }) => {
    ({ cookieHeader: admin } = await samlAuth.asInteractiveUser('admin'));
    ({ cookieHeader: globalRead } = await samlAuth.asInteractiveUser('viewer'));
    ({ cookieHeader: noGlobalPrivilege } = await samlAuth.asInteractiveUser({
      elasticsearch: { cluster: [], indices: [] },
      kibana: [
        {
          spaces: ['*'],
          base: [],
          // It has access to many features specified individually but not a global one
          feature: {
            discover: ['all'],
            dashboard: ['all'],
            canvas: ['all'],
            maps: ['all'],
            ml: ['all'],
            visualize: ['all'],
            dev_tools: ['all'],
          },
        },
      ],
    }));
  });

  apiTest('returns unencrypted telemetry to an admin', async ({ apiClient }) => {
    const response = await postUsageStats(apiClient, { cookieHeader: admin, unencrypted: true });
    expect(response).toHaveStatusCode(200);
  });

  apiTest('returns encrypted telemetry to an admin', async ({ apiClient }) => {
    const response = await postUsageStats(apiClient, { cookieHeader: admin, unencrypted: false });
    expect(response).toHaveStatusCode(200);
  });

  apiTest('returns unencrypted telemetry to a global read user', async ({ apiClient }) => {
    const response = await postUsageStats(apiClient, {
      cookieHeader: globalRead,
      unencrypted: true,
    });
    expect(response).toHaveStatusCode(200);
  });

  apiTest('returns encrypted telemetry to a global read user', async ({ apiClient }) => {
    const response = await postUsageStats(apiClient, {
      cookieHeader: globalRead,
      unencrypted: false,
    });
    expect(response).toHaveStatusCode(200);
  });

  apiTest(
    'returns encrypted telemetry to a user without a global privilege',
    async ({ apiClient }) => {
      const response = await postUsageStats(apiClient, {
        cookieHeader: noGlobalPrivilege,
        unencrypted: false,
      });
      expect(response).toHaveStatusCode(200);
    }
  );

  apiTest(
    'rejects unencrypted telemetry for a user without a global privilege',
    async ({ apiClient }) => {
      const response = await postUsageStats(apiClient, {
        cookieHeader: noGlobalPrivilege,
        unencrypted: true,
      });
      expect(response).toHaveStatusCode(403);
    }
  );
});
