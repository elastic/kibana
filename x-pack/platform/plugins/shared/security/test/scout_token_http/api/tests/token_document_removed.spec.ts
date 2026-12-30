/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { apiTest } from '@kbn/scout';
import { expect } from '@kbn/scout/api';

import { createAccessToken } from '../../../scout/api/fixtures/access_token';
import { deleteTokenDocumentsCreatedSince } from '../../../scout/api/fixtures/security_tokens';
import {
  authenticateWithBearer,
  createSessionCookie,
  requireSessionCookie,
} from '../fixtures/token_helpers';

// Elasticsearch removes expired token documents after some period of time. These specs delete them
// to imitate that, which would log out every other spec that is signed in, so they run on their own.
apiTest.describe(
  'Token authentication: missing access token document',
  { tag: ['@local-stateful-classic'] },
  () => {
    apiTest(
      'should clear cookie and redirect to login',
      async ({ apiClient, config, esClient }) => {
        const createdSince = Date.now();
        const sessionCookie = await createSessionCookie(apiClient, config);

        await deleteTokenDocumentsCreatedSince(esClient, config, createdSince);

        const response = await apiClient.get('/abc/xyz/', {
          headers: { Cookie: sessionCookie.cookieString() },
        });

        expect(response).toHaveStatusCode(302);
        expect(response.headers.location).toBe('/login?next=%2Fabc%2Fxyz%2F');

        const cookie = requireSessionCookie(response.headers['set-cookie']);
        expect(cookie.key).toBe('sid');
        expect(cookie.value).toBe('');
        expect(cookie.path).toBe('/');
        expect(cookie.httpOnly).toBe(true);
      }
    );

    // This verifies that appropriate error details are included in the response when access token is rejected
    // because it is missing from the index. This is important for Kibana to be able to distinguish between
    // different failure scenarios and react accordingly (e.g. trigger re-authentication).
    apiTest(
      'missing token error should include appropriate `additional_unsuccessful_credentials`',
      async ({ config, esClient }) => {
        const createdSince = Date.now();
        const { accessToken } = await createAccessToken(esClient, config);

        await deleteTokenDocumentsCreatedSince(esClient, config, createdSince);

        const errorResponse = await authenticateWithBearer(esClient, accessToken);

        expect(errorResponse.statusCode).toBe(401);
        expect(errorResponse.body).toMatchObject(
          expect.objectContaining({
            error: expect.objectContaining({
              type: 'security_exception',
              additional_unsuccessful_credentials: 'oauth2 token: invalid token',
            }),
            status: 401,
          })
        );
      }
    );
  }
);
