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

import {
  assertOidcSession,
  getCallback,
  loginWithURLHash,
  OIDC_LABEL,
  OIDC_PROVIDER,
  setupMockProvider,
  startHandshake,
} from '../fixtures/oidc_helpers';

apiTest.describe(
  `OpenID Connect authentication (${OIDC_LABEL}): finishing handshake`,
  { tag: ['@local-stateful-classic'] },
  () => {
    let state: string;
    let handshakeCookie: Cookie;

    apiTest.beforeEach(async ({ apiClient }) => {
      let nonce: string;
      ({ cookie: handshakeCookie, state, nonce } = await startHandshake(apiClient));
      // Set the nonce in our mock OIDC Provider so that it can generate the ID Tokens
      await setupMockProvider(apiClient, nonce);
    });

    apiTest(
      'should fail if OpenID Connect response is not complemented with handshake cookie',
      async ({ apiClient }) => {
        const unauthenticatedResponse = await getCallback(apiClient, {
          code: 'thisisthecode',
          state,
          responseType: 'text',
        });

        expect(unauthenticatedResponse).toHaveStatusCode(401);
        expect(typeof unauthenticatedResponse.headers['content-security-policy']).toBe('string');
        expect(unauthenticatedResponse.body).toContain('<h1>Unauthenticated</h1>');
      }
    );

    apiTest('should fail if state is not matching', async ({ apiClient }) => {
      const unauthenticatedResponse = await getCallback(apiClient, {
        code: 'thisisthecode',
        state: 'someothervalue',
        cookie: handshakeCookie,
        responseType: 'text',
      });

      expect(unauthenticatedResponse).toHaveStatusCode(401);
      expect(typeof unauthenticatedResponse.headers['content-security-policy']).toBe('string');
      expect(unauthenticatedResponse.body).toContain('<h1>Unauthenticated</h1>');
    });

    apiTest(
      'should succeed if both the OpenID Connect response and the cookie are provided',
      async ({ apiClient }) => {
        const oidcAuthenticationResponse = await getCallback(apiClient, {
          code: 'code1',
          state,
          cookie: handshakeCookie,
        });

        expect(oidcAuthenticationResponse).toHaveStatusCode(302);
        // User should be redirected to the URL that initiated handshake.
        expect(oidcAuthenticationResponse.headers.location).toBe(
          '/abc/xyz/handshake?one=two+three#/workpad'
        );

        await assertOidcSession(
          apiClient,
          findSessionCookie(oidcAuthenticationResponse.headers['set-cookie']),
          { username: 'user1', realm: 'oidc1', provider: OIDC_PROVIDER }
        );
      }
    );

    apiTest(
      'should redirect user to the URL with an empty hash fragment',
      async ({ apiClient }) => {
        expect(await loginWithURLHash(apiClient, '')).toBe('/abc/xyz/handshake?one=two+three');
      }
    );

    for (const urlHash of ['some-fragment', '/some-path']) {
      apiTest(
        `should ignore URL hash fragment that does not start with "#" ("${urlHash}")`,
        async ({ apiClient }) => {
          expect(await loginWithURLHash(apiClient, urlHash)).toBe(
            '/abc/xyz/handshake?one=two+three'
          );
        }
      );
    }
  }
);
