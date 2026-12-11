/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { apiTest } from '@kbn/scout';
import { expect } from '@kbn/scout/api';

import { createAccessToken } from '../../../scout/api/fixtures/access_token';
import { authenticateWithBearer, INTERNAL_API_HEADERS } from '../fixtures/token_helpers';

// The access token lifetime is 15s in the `token_http` server config set. A request that only carries
// the token never refreshes it, so polling until the token is rejected cannot extend its life.
const EXPIRY_POLL = { timeout: 40000, intervals: [1000] };

apiTest.describe(
  'Bearer authentication: expired access token',
  { tag: ['@local-stateful-classic'] },
  () => {
    apiTest(
      'rejects expired access token via authorization Bearer header',
      async ({ apiClient, esClient, config }) => {
        const { accessToken } = await createAccessToken(esClient, config);
        const getCurrentUser = async () =>
          apiClient.get('internal/security/me', {
            headers: { ...INTERNAL_API_HEADERS, Authorization: `Bearer ${accessToken}` },
            responseType: 'json',
          });

        // The token works until its lifetime ends...
        expect(await getCurrentUser()).toHaveStatusCode(200);

        // ...and is rejected once it has expired.
        await expect.poll(async () => (await getCurrentUser()).statusCode, EXPIRY_POLL).toBe(401);
      }
    );

    // These tests verify that appropriate error details are included in the response when access token is rejected due
    // to expiration. This is important for Kibana to be able to distinguish between different failure scenarios and
    // react accordingly (e.g. trigger re-authentication).
    apiTest(
      'expired token error should include appropriate `reason`',
      async ({ esClient, config }) => {
        const { accessToken } = await createAccessToken(esClient, config);

        expect((await authenticateWithBearer(esClient, accessToken)).statusCode).toBe(200);

        await expect
          .poll(
            async () => (await authenticateWithBearer(esClient, accessToken)).statusCode,
            EXPIRY_POLL
          )
          .toBe(401);

        const errorResponse = await authenticateWithBearer(esClient, accessToken);
        expect(errorResponse.body).toMatchObject(
          expect.objectContaining({
            error: expect.objectContaining({ type: 'security_exception', reason: 'token expired' }),
            status: 401,
          })
        );
      }
    );
  }
);
