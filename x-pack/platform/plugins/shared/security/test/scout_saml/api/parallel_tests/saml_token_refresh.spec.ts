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
  assertNewSessionCookie,
  assertStandardSessionCookieProps,
  getCurrentUser,
  loginSPInitiated,
  SAML_PROTOCOL,
} from '../fixtures/saml_helpers';

apiTest.describe(
  `SAML authentication (${SAML_PROTOCOL}): API access with expired access token`,
  { tag: ['@local-stateful-classic'] },
  () => {
    let sessionCookie: Cookie;

    apiTest.beforeEach(async ({ apiClient, config }) => {
      ({ cookie: sessionCookie } = await loginSPInitiated(apiClient, config));
    });

    apiTest(
      'expired access token should be automatically refreshed',
      async ({ apiClient, config }) => {
        // Access token expiration is set to 15s for these tests.
        // Let's wait for 20s to make sure token expires.
        await setTimeoutAsync(20000);

        // This api call should succeed and automatically refresh token. Returned cookie will contain
        // the new access and refresh token pair.
        const firstResponse = await getCurrentUser(apiClient, sessionCookie);
        expect(firstResponse).toHaveStatusCode(200);

        const firstNewCookie = findSessionCookie(firstResponse.headers['set-cookie']);
        assertNewSessionCookie(firstNewCookie, sessionCookie);
        assertStandardSessionCookieProps(firstNewCookie, config);

        // Request with old cookie should reuse the same refresh token if within 60 seconds.
        // Returned cookie will contain the same new access and refresh token pairs as the first request
        const secondResponse = await getCurrentUser(apiClient, sessionCookie);
        expect(secondResponse).toHaveStatusCode(200);

        const secondNewCookie = findSessionCookie(secondResponse.headers['set-cookie']);
        assertNewSessionCookie(secondNewCookie, sessionCookie);
        assertStandardSessionCookieProps(secondNewCookie, config);

        expect(firstNewCookie.value).not.toBe(secondNewCookie.value);

        // The first new cookie with fresh pair of access and refresh tokens should work.
        expect(await getCurrentUser(apiClient, firstNewCookie)).toHaveStatusCode(200);

        // The second new cookie with fresh pair of access and refresh tokens should work.
        expect(await getCurrentUser(apiClient, secondNewCookie)).toHaveStatusCode(200);
      }
    );

    apiTest(
      'should refresh access token even if multiple concurrent requests try to refresh it',
      async ({ apiClient }) => {
        // Access token expiration is set to 15s for these tests.
        // Let's wait for 20s to make sure token expires.
        await setTimeoutAsync(20000);

        // Send 5 concurrent requests with a cookie that contains an expired access token.
        const responses = await Promise.all(
          Array.from({ length: 5 }).map((_, index) =>
            apiClient.get(`/internal/security/me?a=${index}`, {
              headers: {
                'kbn-xsrf': 'scout',
                'x-elastic-internal-origin': 'kibana',
                Cookie: sessionCookie.cookieString(),
              },
              responseType: 'json',
            })
          )
        );

        for (const response of responses) {
          expect(response).toHaveStatusCode(200);
        }
      }
    );
  }
);
