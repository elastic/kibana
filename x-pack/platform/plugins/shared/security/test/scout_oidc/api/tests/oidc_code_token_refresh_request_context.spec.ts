/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Cookie } from 'tough-cookie';

import { apiTest } from '@kbn/scout';
import { expect } from '@kbn/scout/api';

import {
  refreshConcurrently,
  refreshWithSlowRequest,
} from '../../../scout/api/fixtures/token_refresh';
import {
  assertSessionCookie,
  getCurrentUser,
  loginWithCode,
  OIDC_LABEL,
} from '../fixtures/oidc_helpers';

const CLIENT = 'request-context';

apiTest.describe(
  `OpenID Connect authentication (${OIDC_LABEL}): token refresh in the post-authentication stage (${CLIENT} client)`,
  { tag: ['@local-stateful-classic'] },
  () => {
    let sessionCookie: Cookie;

    apiTest.beforeEach(async ({ apiClient }) => {
      ({ cookie: sessionCookie } = await loginWithCode(apiClient));
    });

    apiTest(
      `expired access token should be automatically refreshed by the ${CLIENT} client`,
      async ({ apiClient }) => {
        // Access token expiration is set to 15s for these tests. The test endpoint waits 30s after
        // authentication and then makes a request to Elasticsearch, which triggers token refresh logic.
        const { cookie: newSessionCookie } = await refreshWithSlowRequest(
          apiClient,
          sessionCookie,
          CLIENT
        );
        assertSessionCookie(newSessionCookie);
        expect(newSessionCookie.value).not.toBe(sessionCookie.value);

        // The new cookie with fresh pair of access and refresh tokens should work.
        expect(await getCurrentUser(apiClient, newSessionCookie)).toHaveStatusCode(200);
      }
    );

    apiTest(
      `expired access token should be automatically refreshed by the ${CLIENT} client even for multiple concurrent requests`,
      async ({ apiClient }) => {
        const responses = await refreshConcurrently(apiClient, sessionCookie, CLIENT);

        for (const response of responses) {
          expect(response).toHaveStatusCode(200);
        }
      }
    );
  }
);
