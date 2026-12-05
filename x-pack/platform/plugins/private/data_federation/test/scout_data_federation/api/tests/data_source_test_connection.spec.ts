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
} from '../fixtures';

const ANONYMOUS_S3 = { type: 's3', settings: { auth: 'anonymous' } } as const;

// This config set starts Elasticsearch with the `esql_data_source_test_connection` feature flag
// on. The `data_federation_test_connection_disabled` config set covers the flag off.
apiTest.describe(
  'ES|QL Data Federation — data source connection test API',
  { tag: tags.deploymentAgnostic },
  () => {
    let managerCookie: RoleSessionCredentials['cookieHeader'];
    let unprivilegedCookie: RoleSessionCredentials['cookieHeader'];

    apiTest.beforeAll(async ({ samlAuth }) => {
      ({ cookieHeader: managerCookie } = await samlAuth.asInteractiveUser(
        CUSTOM_ROLES.data_source_manager
      ));
      // A built-in role: Scout keeps a single custom role, so a second one would replace the first.
      ({ cookieHeader: unprivilegedCookie } = await samlAuth.asInteractiveUser('viewer'));
    });

    apiTest('reports the connection test as supported', async ({ apiClient }) => {
      const response = await apiClient.get(DATA_SOURCE_TEST_SUPPORTED_API_PATH, {
        headers: { ...COMMON_HEADERS, ...managerCookie },
        responseType: 'json',
      });

      expect(response).toHaveStatusCode(200);
      expect(response.body).toStrictEqual({ supported: true });
    });

    apiTest('reports anonymous S3 credentials as untestable', async ({ apiClient }) => {
      // Elasticsearch does not probe anonymous credentials, so this needs no network access.
      const response = await apiClient.post(DATA_SOURCE_TEST_API_PATH, {
        headers: { ...COMMON_HEADERS, ...managerCookie },
        responseType: 'json',
        body: ANONYMOUS_S3,
      });

      expect(response).toHaveStatusCode(200);
      expect(response.body).toMatchObject({ status: 'untestable' });
    });

    apiTest(
      'returns the Elasticsearch reason for incomplete credentials',
      async ({ apiClient }) => {
        const response = await apiClient.post(DATA_SOURCE_TEST_API_PATH, {
          headers: { ...COMMON_HEADERS, ...managerCookie },
          responseType: 'json',
          body: {
            type: 's3',
            settings: { auth: 'static_credentials', access_key: 'AKIAIOSFODNN7EXAMPLE' },
          },
        });

        expect(response).toHaveStatusCode(400);
        expect(response.body.message.length).toBeGreaterThan(0);
      }
    );

    apiTest('rejects a name, which only the save route accepts', async ({ apiClient }) => {
      const response = await apiClient.post(DATA_SOURCE_TEST_API_PATH, {
        headers: { ...COMMON_HEADERS, ...managerCookie },
        responseType: 'json',
        body: { ...ANONYMOUS_S3, name: 'scout-test-connection' },
      });

      expect(response).toHaveStatusCode(400);
    });

    apiTest('a user without the manage privilege cannot test', async ({ apiClient }) => {
      const headers = { ...COMMON_HEADERS, ...unprivilegedCookie };

      await apiTest.step('support does not depend on the user', async () => {
        const response = await apiClient.get(DATA_SOURCE_TEST_SUPPORTED_API_PATH, {
          headers,
          responseType: 'json',
        });

        expect(response).toHaveStatusCode(200);
        expect(response.body).toStrictEqual({ supported: true });
      });

      await apiTest.step('testing keeps the Elasticsearch 403', async () => {
        const response = await apiClient.post(DATA_SOURCE_TEST_API_PATH, {
          headers,
          responseType: 'json',
          body: ANONYMOUS_S3,
        });

        expect(response).toHaveStatusCode(403);
      });
    });
  }
);
