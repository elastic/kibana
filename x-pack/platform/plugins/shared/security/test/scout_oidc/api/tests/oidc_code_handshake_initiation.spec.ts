/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { expect } from '@kbn/scout/api';

import {
  apiTest,
  assertAuthorizeRedirect,
  assertSessionCookie,
  HANDSHAKE_URL,
  OIDC_LABEL,
  OIDC_PROVIDER,
  OP_ISSUER,
} from '../fixtures';

apiTest.describe(
  `OpenID Connect authentication (${OIDC_LABEL}): initiating handshake`,
  { tag: ['@local-stateful-classic'] },
  () => {
    apiTest(
      'should redirect user to a page that would capture URL fragment',
      async ({ apiClient }) => {
        const handshakeResponse = await apiClient.get(HANDSHAKE_URL);

        expect(handshakeResponse).toHaveStatusCode(302);
        expect(handshakeResponse.headers['set-cookie']).toBeUndefined();
        expect(handshakeResponse.headers.location).toBe(
          `/internal/security/capture-url?next=%2Fabc%2Fxyz%2Fhandshake%3Fone%3Dtwo%2Bthree%26auth_provider_hint%3D${OIDC_PROVIDER}`
        );
      }
    );

    apiTest(
      'should properly set cookie, return all parameters and redirect user',
      async ({ oidc }) => {
        const { response, cookie: handshakeCookie } = await oidc.startHandshake();

        assertSessionCookie(handshakeCookie);
        assertAuthorizeRedirect(response.headers.location, OP_ISSUER);
      }
    );

    apiTest('should not allow access to the API with the handshake cookie', async ({ oidc }) => {
      const { cookie: handshakeCookie } = await oidc.startHandshake();

      const response = await oidc.getCurrentUser(handshakeCookie);

      expect(response).toHaveStatusCode(401);
    });

    apiTest('AJAX requests should not initiate handshake', async ({ apiClient }) => {
      const ajaxResponse = await apiClient.get(HANDSHAKE_URL, {
        headers: { 'kbn-xsrf': 'scout' },
      });

      expect(ajaxResponse).toHaveStatusCode(401);
      expect(ajaxResponse.headers['set-cookie']).toBeUndefined();
    });
  }
);
