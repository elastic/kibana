/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { expect } from '@kbn/scout/api';
import { findSessionCookie } from '@kbn/security-api-integration-helpers';
import { getStateAndNonce } from '@kbn/security-api-integration-helpers/oidc/oidc_tools';

import {
  apiTest,
  assertSession,
  getOidcCallback,
  OP_ISSUER,
  setupMockOidcProvider,
  startOidcHandshake,
} from '../fixtures/login_selector_helpers';

const INITIATE_LOGIN_URL = `/api/security/oidc/initiate_login?iss=${OP_ISSUER}`;

apiTest.describe('Login Selector: OpenID Connect', { tag: ['@local-stateful-classic'] }, () => {
  apiTest(
    'should be able to log in via IdP initiated login',
    async ({ apiClient, sessionClient }) => {
      const handshakeResponse = await apiClient.get(INITIATE_LOGIN_URL);
      expect(handshakeResponse).toHaveStatusCode(302);
      const handshakeCookie = findSessionCookie(handshakeResponse.headers['set-cookie']);

      // Set the nonce in our mock OIDC Provider so that it can generate the ID Tokens
      const { state, nonce } = getStateAndNonce(handshakeResponse.headers.location as string);
      await setupMockOidcProvider(apiClient, nonce);

      const authenticationResponse = await getOidcCallback(apiClient, {
        code: 'code2',
        state,
        cookie: handshakeCookie,
      });

      // User should be redirected to the base URL.
      expect(authenticationResponse).toHaveStatusCode(302);
      expect(authenticationResponse.headers.location).toBe('/');

      await assertSession(
        sessionClient,
        findSessionCookie(authenticationResponse.headers['set-cookie']),
        {
          username: 'user2',
          provider: { type: 'oidc', name: 'oidc1' },
          realm: { name: 'oidc1', type: 'oidc' },
          authenticationType: 'token',
        }
      );
    }
  );

  apiTest('should fail IdP initiated login if state is not matching', async ({ apiClient }) => {
    const handshakeResponse = await apiClient.get(INITIATE_LOGIN_URL);
    expect(handshakeResponse).toHaveStatusCode(302);
    const handshakeCookie = findSessionCookie(handshakeResponse.headers['set-cookie']);

    const unauthenticatedResponse = await getOidcCallback(apiClient, {
      code: 'code2',
      state: 'someothervalue',
      cookie: handshakeCookie,
      responseType: 'text',
    });

    expect(unauthenticatedResponse).toHaveStatusCode(401);
    expect(typeof unauthenticatedResponse.headers['content-security-policy']).toBe('string');
    expect(unauthenticatedResponse.headers.refresh).toBe(
      '0;url=/logout?msg=UNAUTHENTICATED&next=%2F'
    );
  });

  apiTest('should fail IdP initiated login if issuer is not known', async ({ apiClient }) => {
    const unauthenticatedResponse = await apiClient.get(
      '/api/security/oidc/initiate_login?iss=https://dummy.hacker.co',
      { responseType: 'text' }
    );

    expect(unauthenticatedResponse).toHaveStatusCode(401);
    expect(typeof unauthenticatedResponse.headers['content-security-policy']).toBe('string');
    expect(unauthenticatedResponse.headers.refresh).toBe(
      '0;url=/login?msg=UNAUTHENTICATED&next=%2F'
    );
  });

  apiTest(
    'should be able to log in via SP initiated login',
    async ({ apiClient, sessionClient }) => {
      const {
        cookie: handshakeCookie,
        location,
        state,
      } = await startOidcHandshake(
        apiClient,
        'https://kibana.com/login?next=/abc/xyz/handshake?one=two%20three'
      );

      const redirectURL = new URL(location);
      expect(location.startsWith(`${OP_ISSUER}/oauth2/v1/authorize`)).toBe(true);
      for (const parameter of [
        'scope',
        'response_type',
        'client_id',
        'redirect_uri',
        'state',
        'nonce',
      ]) {
        expect(redirectURL.searchParams.get(parameter)?.length ?? 0).toBeGreaterThan(0);
      }

      const authenticationResponse = await getOidcCallback(apiClient, {
        code: 'code1',
        state,
        cookie: handshakeCookie,
      });

      // User should be redirected to the URL that initiated handshake.
      expect(authenticationResponse).toHaveStatusCode(302);
      expect(authenticationResponse.headers.location).toBe('/abc/xyz/handshake?one=two three');

      await assertSession(
        sessionClient,
        findSessionCookie(authenticationResponse.headers['set-cookie']),
        {
          username: 'user1',
          provider: { type: 'oidc', name: 'oidc1' },
          realm: { name: 'oidc1', type: 'oidc' },
          authenticationType: 'token',
        }
      );
    }
  );
});
