/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { apiTest } from '@kbn/scout';
import { expect } from '@kbn/scout/api';

import { createAccessToken } from '../../../scout/api/fixtures/access_token';
import { INTERNAL_ORIGIN_HEADER } from '../fixtures/token_helpers';

apiTest.describe(
  'Bearer authentication: post-authentication failures',
  { tag: ['@local-stateful-classic'] },
  () => {
    let accessToken: string;

    apiTest.beforeAll(async ({ esClient, config }) => {
      ({ accessToken } = await createAccessToken(esClient, config));
    });

    apiTest.afterAll(async ({ esClient }) => {
      await esClient.security.invalidateToken({ token: accessToken });
    });

    apiTest('correctly handles unexpected post-authentication errors', async ({ apiClient }) => {
      const headers = { ...INTERNAL_ORIGIN_HEADER, Authorization: `Bearer ${accessToken}` };

      // Non-auth flow routes
      const notAuthFlow = await apiClient.get('/authentication/app/not_auth_flow', { headers });
      expect(notAuthFlow).toHaveStatusCode(200);

      const notAuthFlow400 = await apiClient.get(
        '/authentication/app/not_auth_flow?statusCode=400',
        { headers }
      );
      expect(notAuthFlow400).toHaveStatusCode(400);

      const notAuthFlow500 = await apiClient.get(
        '/authentication/app/not_auth_flow?statusCode=500',
        { headers, responseType: 'text' }
      );
      expect(notAuthFlow500).toHaveStatusCode(500);
      expect(notAuthFlow500.body).toBe(
        '{"statusCode":500,"error":"Internal Server Error","message":"500 response"}'
      );

      // Auth-flow routes
      const authFlow = await apiClient.get('/authentication/app/auth_flow', { headers });
      expect(authFlow).toHaveStatusCode(200);

      const authFlow401 = await apiClient.get('/authentication/app/auth_flow?statusCode=401', {
        headers,
        responseType: 'text',
      });
      expect(authFlow401).toHaveStatusCode(401);
      expect(authFlow401.body).toContain('<h1>Unauthenticated</h1>');
      expect(authFlow401.headers.refresh).toContain('url=/login');

      const authFlow500 = await apiClient.get('/authentication/app/auth_flow?statusCode=500', {
        headers,
        responseType: 'text',
      });
      expect(authFlow500).toHaveStatusCode(500);
      expect(authFlow500.body).toContain('<h1>Unauthenticated</h1>');
      expect(authFlow500.headers.refresh).toContain('url=/login');
    });
  }
);
