/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { apiTest } from '@kbn/scout';
import { expect } from '@kbn/scout/api';

import {
  assertIdPRedirect,
  assertIntermediateSessionCookieProps,
  getCurrentUser,
  HANDSHAKE_URL,
  SAML_PROTOCOL,
  startHandshake,
} from '../fixtures/saml_helpers';

apiTest.describe(
  `SAML authentication (${SAML_PROTOCOL}): initiating handshake`,
  { tag: ['@local-stateful-classic'] },
  () => {
    apiTest(
      'should redirect user to a page that would capture URL fragment',
      async ({ apiClient }) => {
        const handshakeResponse = await apiClient.get(HANDSHAKE_URL);

        expect(handshakeResponse).toHaveStatusCode(302);
        expect(handshakeResponse.headers['set-cookie']).toBeUndefined();
        expect(handshakeResponse.headers.location).toBe(
          '/internal/security/capture-url?next=%2Fabc%2Fxyz%2Fhandshake%3Fone%3Dtwo%2Bthree%26auth_provider_hint%3Dsaml'
        );
      }
    );

    apiTest(
      'should properly set cookie and redirect user to IdP',
      async ({ apiClient, config }) => {
        const { response, cookie: handshakeCookie } = await startHandshake(apiClient);

        expect(handshakeCookie.key).toBe('sid');
        expect(handshakeCookie.value).not.toBe('');
        expect(handshakeCookie.path).toBe('/');
        expect(handshakeCookie.httpOnly).toBe(true);
        assertIntermediateSessionCookieProps(handshakeCookie, config);

        assertIdPRedirect(response.headers.location, 'https://elastic.co/sso/saml', 'SAMLRequest');
      }
    );

    apiTest(
      'should not allow access to the API with the handshake cookie',
      async ({ apiClient }) => {
        const { cookie: handshakeCookie } = await startHandshake(apiClient);

        const response = await getCurrentUser(apiClient, handshakeCookie);

        expect(response).toHaveStatusCode(401);
      }
    );

    apiTest('AJAX requests should not initiate handshake', async ({ apiClient }) => {
      const ajaxResponse = await apiClient.get(HANDSHAKE_URL, {
        headers: { 'kbn-xsrf': 'scout' },
      });

      expect(ajaxResponse).toHaveStatusCode(401);
      expect(ajaxResponse.headers['set-cookie']).toBeUndefined();
    });
  }
);
