/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Cookie } from 'tough-cookie';

import { apiTest } from '@kbn/scout';
import { expect } from '@kbn/scout/api';
import { findSessionCookie } from '@kbn/security-api-integration-helpers';

import { deleteTokenDocumentsCreatedSince } from '../../../scout/api/fixtures/security_tokens';
import {
  assertIdPInitiatedLoginOverwritesSession,
  assertIdPInitiatedLoginRenewsSession,
  assertSessionCookieRemoved,
  HANDSHAKE_URL,
  loginSPInitiated,
  SAML_PROTOCOL,
} from '../fixtures/saml_helpers';

// Elasticsearch removes expired token documents after some period of time. These specs delete them
// to imitate that, which would log out every other spec that is signed in, so they run on their own.
apiTest.describe(
  `SAML authentication (${SAML_PROTOCOL}): API access with missing access token document`,
  { tag: ['@local-stateful-classic'] },
  () => {
    let sessionCookie: Cookie;

    apiTest.beforeEach(async ({ apiClient, config, esClient }) => {
      const createdSince = Date.now();
      ({ cookie: sessionCookie } = await loginSPInitiated(apiClient, config));

      await deleteTokenDocumentsCreatedSince(esClient, config, createdSince);
    });

    apiTest(
      'should redirect user to a page that would capture URL fragment',
      async ({ apiClient, config }) => {
        const handshakeResponse = await apiClient.get(HANDSHAKE_URL, {
          headers: { Cookie: sessionCookie.cookieString() },
        });

        expect(handshakeResponse).toHaveStatusCode(302);
        assertSessionCookieRemoved(
          findSessionCookie(handshakeResponse.headers['set-cookie']),
          config
        );
        expect(handshakeResponse.headers.location).toBe(
          '/internal/security/capture-url?next=%2Fabc%2Fxyz%2Fhandshake%3Fone%3Dtwo%2Bthree%26auth_provider_hint%3Dsaml'
        );
      }
    );

    apiTest(
      'should start new SAML handshake even if multiple concurrent requests try to refresh access token',
      async ({ apiClient }) => {
        // Issue 5 concurrent requests with a cookie that contains access/refresh token pair without
        // a corresponding document in Elasticsearch.
        const responses = await Promise.all(
          Array.from({ length: 5 }).map((_, index) =>
            apiClient.get(`${HANDSHAKE_URL}&a=${index}`, {
              headers: { Cookie: sessionCookie.cookieString() },
            })
          )
        );

        for (const response of responses) {
          expect(response).toHaveStatusCode(302);
        }
      }
    );

    apiTest(
      'should renew session and redirect to the home page if login is for the same user when access token document is missing',
      async ({ apiClient, config }) => {
        await assertIdPInitiatedLoginRenewsSession(apiClient, config, sessionCookie);
      }
    );

    apiTest(
      'should create a new session and redirect to the `overwritten_session` if login is for another user when access token document is missing',
      async ({ apiClient, config }) => {
        await assertIdPInitiatedLoginOverwritesSession(apiClient, config, sessionCookie);
      }
    );
  }
);
