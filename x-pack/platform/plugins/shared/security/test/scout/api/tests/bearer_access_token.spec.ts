/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EsClient, ScoutTestConfig } from '@kbn/scout';
import { apiTest } from '@kbn/scout';
import { expect } from '@kbn/scout/api';

import { createAccessToken } from '../fixtures/access_token';

const API_HEADERS = { 'kbn-xsrf': 'scout', 'x-elastic-internal-origin': 'kibana' } as const;

// Tokens minted by the tests below, invalidated in `afterAll` so none outlive the suite.
const createdTokens: string[] = [];

async function createToken(esClient: EsClient, config: ScoutTestConfig) {
  const { accessToken, authentication } = await createAccessToken(esClient, config);
  createdTokens.push(accessToken);

  return {
    accessToken,
    expectedUser: {
      ...authentication,
      authentication_provider: { name: '__http__', type: 'http' },
      authentication_type: 'token',
      elastic_cloud_user: false,
    },
  };
}

apiTest.describe('Access token', { tag: ['@local-stateful-classic'] }, () => {
  apiTest.afterAll(async ({ esClient }) => {
    // Invalidating a token that is already invalidated is not an error.
    for (const token of createdTokens.splice(0)) {
      await esClient.security.invalidateToken({ token });
    }
  });

  apiTest(
    'accepts valid access token via authorization Bearer header',
    async ({ apiClient, esClient, config }) => {
      const { accessToken, expectedUser } = await createToken(esClient, config);

      const response = await apiClient.get('internal/security/me', {
        headers: { ...API_HEADERS, Authorization: `Bearer ${accessToken}` },
        responseType: 'json',
      });

      expect(response).toHaveStatusCode(200);
      expect(response.body).toMatchObject(expectedUser);

      // Make sure we don't automatically create a session
      expect(response.headers['set-cookie']).toBeUndefined();
    }
  );

  apiTest(
    'accepts multiple requests for a single valid access token',
    async ({ apiClient, esClient, config }) => {
      const { accessToken, expectedUser } = await createToken(esClient, config);
      const headers = { ...API_HEADERS, Authorization: `Bearer ${accessToken}` };

      // try it once
      const responseOne = await apiClient.get('internal/security/me', {
        headers,
        responseType: 'json',
      });
      expect(responseOne).toHaveStatusCode(200);
      expect(responseOne.body).toMatchObject(expectedUser);

      // try it again to verify it isn't invalidated after a single request
      const responseTwo = await apiClient.get('internal/security/me', {
        headers,
        responseType: 'json',
      });
      expect(responseTwo).toHaveStatusCode(200);
      expect(responseTwo.body).toMatchObject(expectedUser);
    }
  );

  apiTest('rejects invalid access token via authorization Bearer header', async ({ apiClient }) => {
    const response = await apiClient.get('internal/security/me', {
      headers: { ...API_HEADERS, Authorization: 'Bearer notreal' },
      responseType: 'json',
    });

    expect(response).toHaveStatusCode(401);
  });

  apiTest(
    'rejects invalidated access token via authorization Bearer header',
    async ({ apiClient, esClient, config }) => {
      const { accessToken } = await createToken(esClient, config);
      await esClient.security.invalidateToken({ token: accessToken });

      const response = await apiClient.get('internal/security/me', {
        headers: { ...API_HEADERS, Authorization: `Bearer ${accessToken}` },
        responseType: 'json',
      });

      expect(response).toHaveStatusCode(401);
    }
  );
});
