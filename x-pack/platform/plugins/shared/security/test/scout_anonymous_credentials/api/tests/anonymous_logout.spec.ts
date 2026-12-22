/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { apiTest } from '@kbn/scout';
import { expect } from '@kbn/scout/api';
import { findSessionCookie } from '@kbn/security-api-integration-helpers';

import {
  assertCookieIsCleared,
  createAnonymousUser,
  deleteAnonymousUser,
  getCurrentUser,
  startAnonymousSession,
} from '../fixtures/anonymous_helpers';

apiTest.describe(
  'Anonymous authentication: logging out',
  { tag: ['@local-stateful-classic'] },
  () => {
    apiTest.beforeAll(async ({ esClient }) => {
      await createAnonymousUser(esClient);
    });

    apiTest.afterAll(async ({ esClient }) => {
      await deleteAnonymousUser(esClient);
    });

    apiTest(
      'should redirect to `logged_out` page after successful logout',
      async ({ apiClient }) => {
        // First authenticate user to retrieve session cookie.
        const sessionCookie = await startAnonymousSession(apiClient);

        // And then log user out.
        const logoutResponse = await apiClient.get('/api/security/logout', {
          headers: { Cookie: sessionCookie.cookieString() },
        });

        expect(logoutResponse).toHaveStatusCode(302);
        assertCookieIsCleared(findSessionCookie(logoutResponse.headers['set-cookie']));
        expect(logoutResponse.headers.location).toBe('/security/logged_out?msg=LOGGED_OUT');

        // Old cookie should be invalidated and not allow API access.
        const apiResponse = await getCurrentUser(apiClient, sessionCookie);

        expect(apiResponse).toHaveStatusCode(401);
        // If Kibana detects cookie with invalid token it tries to clear it.
        assertCookieIsCleared(findSessionCookie(apiResponse.headers['set-cookie']));
      }
    );

    apiTest(
      'should redirect to logged out page if session cookie is not provided',
      async ({ apiClient }) => {
        const logoutResponse = await apiClient.get('/api/security/logout');

        expect(logoutResponse).toHaveStatusCode(302);
        expect(logoutResponse.headers['set-cookie']).toBeUndefined();
        expect(logoutResponse.headers.location).toBe('/security/logged_out?msg=LOGGED_OUT');
      }
    );
  }
);
