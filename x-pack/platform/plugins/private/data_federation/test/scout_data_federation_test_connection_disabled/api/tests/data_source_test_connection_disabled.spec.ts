/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { apiTest, tags } from '@kbn/scout';
import type { RoleSessionCredentials } from '@kbn/scout';
import { expect } from '@kbn/scout/api';
import {
  COMMON_HEADERS,
  CUSTOM_ROLES,
  DATA_SOURCE_TEST_API_PATH,
  DATA_SOURCE_TEST_SUPPORTED_API_PATH,
} from '../../../scout_data_federation/api/fixtures';

// This config set starts Elasticsearch with the `esql_data_source_test_connection` feature flag
// off, as release builds ship it, so `POST /_query/data_source/_test` does not exist. The
// `data_federation` config set covers the flag on. Stateful only: the flag behaves the same in
// serverless, and the flag-on suite already covers the serverless `_capabilities` call.
apiTest.describe(
  'ES|QL Data Federation — data source connection test API without the Elasticsearch feature flag',
  { tag: tags.stateful.classic },
  () => {
    let headers: Record<string, string>;

    apiTest.beforeAll(async ({ samlAuth }) => {
      const { cookieHeader }: RoleSessionCredentials = await samlAuth.asInteractiveUser(
        CUSTOM_ROLES.data_source_manager
      );
      headers = { ...COMMON_HEADERS, ...cookieHeader };
    });

    apiTest('reports the connection test as unsupported', async ({ apiClient }) => {
      const response = await apiClient.get(DATA_SOURCE_TEST_SUPPORTED_API_PATH, {
        headers,
        responseType: 'json',
      });

      expect(response).toHaveStatusCode(200);
      expect(response.body).toStrictEqual({ supported: false });
    });

    apiTest('testing returns the Elasticsearch rejection', async ({ apiClient }) => {
      const response = await apiClient.post(DATA_SOURCE_TEST_API_PATH, {
        headers,
        responseType: 'json',
        body: { type: 's3', settings: { auth: 'anonymous' } },
      });

      // Pins only that Elasticsearch rejected the path, not which handler it fell through to.
      expect(response.statusCode).toBeGreaterThanOrEqual(400);
      expect(response.statusCode).toBeLessThan(500);
      expect(response.body.message).toContain('/_query/data_source/_test');
    });
  }
);
