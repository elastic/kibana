/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Cookie } from 'tough-cookie';

import type { ApiClientFixture } from '@kbn/scout';
import { apiTest } from '@kbn/scout';
import { expect } from '@kbn/scout/api';
import { findSessionCookie } from '@kbn/security-api-integration-helpers';
import {
  createTokens,
  getStateAndNonce,
} from '@kbn/security-api-integration-helpers/oidc/oidc_tools';

import { assertOidcSession, INTERNAL_API_HEADERS, OIDC_LABEL } from '../fixtures/oidc_helpers';

// The implicit-flow realm has its own issuer: Elasticsearch finds a realm by issuer for third party
// initiated login, so it cannot share one with the authorization code realm.
const IMPLICIT_ISSUER = 'https://test-op-implicit.elastic.co';

apiTest.describe(
  `OpenID Connect Implicit Flow authentication (${OIDC_LABEL})`,
  { tag: ['@local-stateful-classic'] },
  () => {
    let stateAndNonce: ReturnType<typeof getStateAndNonce>;
    let handshakeCookie: Cookie;

    apiTest.beforeEach(async ({ apiClient }) => {
      const handshakeResponse = await apiClient.post('/internal/security/login', {
        headers: INTERNAL_API_HEADERS,
        body: {
          providerType: 'oidc',
          providerName: 'oidc_implicit',
          currentURL:
            'https://kibana.com/internal/security/capture-url?next=%2Fabc%2Fxyz%2Fhandshake%3Fone%3Dtwo%2520three&providerType=oidc&providerName=oidc_implicit#/workpad',
        },
        responseType: 'json',
      });
      expect(handshakeResponse).toHaveStatusCode(200);

      handshakeCookie = findSessionCookie(handshakeResponse.headers['set-cookie']);
      stateAndNonce = getStateAndNonce(handshakeResponse.body.location);
    });

    const getCallback = (
      apiClient: ApiClientFixture,
      options: { state: string; cookie?: Cookie; responseType?: 'text' }
    ) => {
      const { idToken, accessToken } = createTokens('1', stateAndNonce.nonce, IMPLICIT_ISSUER);
      const authenticationResponse = `https://kibana.com/api/security/oidc/implicit#id_token=${idToken}&state=${options.state}&token_type=bearer&access_token=${accessToken}`;

      return apiClient.get(
        `/api/security/oidc/callback?authenticationResponseURI=${encodeURIComponent(
          authenticationResponse
        )}`,
        {
          headers: options.cookie ? { Cookie: options.cookie.cookieString() } : {},
          responseType: options.responseType,
        }
      );
    };

    apiTest(
      'should fail if OpenID Connect response is not complemented with handshake cookie',
      async ({ apiClient }) => {
        const unauthenticatedResponse = await getCallback(apiClient, {
          state: stateAndNonce.state,
          responseType: 'text',
        });

        expect(unauthenticatedResponse).toHaveStatusCode(401);
        expect(typeof unauthenticatedResponse.headers['content-security-policy']).toBe('string');
        expect(unauthenticatedResponse.body).toContain('<h1>Unauthenticated</h1>');
      }
    );

    apiTest('should fail if state is not matching', async ({ apiClient }) => {
      const unauthenticatedResponse = await getCallback(apiClient, {
        state: '$someothervalue',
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
          state: stateAndNonce.state,
          cookie: handshakeCookie,
        });

        expect(oidcAuthenticationResponse).toHaveStatusCode(302);
        // User should be redirected to the URL that initiated handshake.
        expect(oidcAuthenticationResponse.headers.location).toBe(
          '/abc/xyz/handshake?one=two%20three#/workpad'
        );

        await assertOidcSession(
          apiClient,
          findSessionCookie(oidcAuthenticationResponse.headers['set-cookie']),
          { username: 'user1', realm: 'oidc_implicit', provider: 'oidc_implicit' }
        );
      }
    );
  }
);
