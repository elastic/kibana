/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { setTimeout as setTimeoutAsync } from 'timers/promises';
import type { Cookie } from 'tough-cookie';

import { apiTest } from '@kbn/scout';
import { expect } from '@kbn/scout/api';
import { findSessionCookie } from '@kbn/security-api-integration-helpers';

import {
  assertSessionCookie,
  getCurrentUser,
  loginWithCode,
  OIDC_LABEL,
} from '../fixtures/oidc_helpers';

// The mock OpenID Connect provider keeps one global nonce, so every spec of this module runs in one
// worker and logs in one at a time.
apiTest.describe(
  `OpenID Connect authentication (${OIDC_LABEL}): API access with expired access token`,
  { tag: ['@local-stateful-classic'] },
  () => {
    let sessionCookie: Cookie;

    apiTest.beforeEach(async ({ apiClient }) => {
      ({ cookie: sessionCookie } = await loginWithCode(apiClient));
    });

    apiTest('expired access token should be automatically refreshed', async ({ apiClient }) => {
      // Access token expiration is set to 15s for these tests.
      // Let's wait for 20s to make sure token expires.
      await setTimeoutAsync(20000);

      // This api call should succeed and automatically refresh token. Returned cookie will contain
      // the new access and refresh token pair.
      const firstResponse = await getCurrentUser(apiClient, sessionCookie);
      expect(firstResponse).toHaveStatusCode(200);

      const firstNewCookie = findSessionCookie(firstResponse.headers['set-cookie']);
      assertSessionCookie(firstNewCookie);
      expect(firstNewCookie.value).not.toBe(sessionCookie.value);

      // Request with old cookie should reuse the same refresh token if within 60 seconds.
      // Returned cookie will contain the same new access and refresh token pairs as the first request
      const secondResponse = await getCurrentUser(apiClient, sessionCookie);
      expect(secondResponse).toHaveStatusCode(200);

      const secondNewCookie = findSessionCookie(secondResponse.headers['set-cookie']);
      assertSessionCookie(secondNewCookie);
      expect(secondNewCookie.value).not.toBe(sessionCookie.value);

      expect(firstNewCookie.value).not.toBe(secondNewCookie.value);

      // The first new cookie with fresh pair of access and refresh tokens should work.
      expect(await getCurrentUser(apiClient, firstNewCookie)).toHaveStatusCode(200);

      // The second new cookie with fresh pair of access and refresh tokens should work.
      expect(await getCurrentUser(apiClient, secondNewCookie)).toHaveStatusCode(200);
    });
  }
);
