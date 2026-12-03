/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { expect } from '@kbn/scout/api';
import { findSessionCookie } from '@kbn/security-api-integration-helpers';

import { apiTest } from '../../../scout/api/fixtures/client_certificate';
import {
  assertSession,
  CLIENT_CERTIFICATE,
  HANDSHAKE_URL,
  LOGIN_SELECTOR_REDIRECT,
  postProviderLogin,
  withCertificate,
} from '../fixtures/login_selector_helpers';

apiTest.describe('Login Selector: PKI', { tag: ['@local-stateful-classic'] }, () => {
  apiTest(
    'should redirect user to a login selector even if client provides certificate',
    async ({ apiClient, connectWithClientCertificate }) => {
      const client = await connectWithClientCertificate(CLIENT_CERTIFICATE);

      const response = await client.get(HANDSHAKE_URL);

      expect(response.statusCode).toBe(302);
      expect(response.headers['set-cookie']).toBeUndefined();
      expect(response.headers.location).toBe(LOGIN_SELECTOR_REDIRECT);

      // The certificate makes no difference to where the user is redirected.
      const responseWithoutCertificate = await apiClient.get(HANDSHAKE_URL);
      expect(responseWithoutCertificate.headers.location).toBe(response.headers.location);
    }
  );

  apiTest(
    'should be able to log in from Login Selector',
    async ({ apiClient, connectWithClientCertificate }) => {
      const client = withCertificate(await connectWithClientCertificate(CLIENT_CERTIFICATE));

      const authenticationResponse = await postProviderLogin(client, 'pki', 'pki1');

      expect(authenticationResponse.statusCode).toBe(200);
      // The session is tied to the certificate that created it, so it is read through the same connection.
      await assertSession(
        apiClient,
        findSessionCookie(authenticationResponse.headers['set-cookie']),
        {
          username: 'first_client',
          provider: { type: 'pki', name: 'pki1' },
          realm: { name: 'pki1', type: 'pki' },
          authenticationType: 'token',
        },
        client
      );
    }
  );
});
