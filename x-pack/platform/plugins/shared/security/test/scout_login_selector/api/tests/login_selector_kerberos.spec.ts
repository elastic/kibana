/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { expect } from '@kbn/scout/api';
import { findSessionCookie } from '@kbn/security-api-integration-helpers';
import {
  getMutualAuthenticationResponseToken,
  getSPNEGOToken,
} from '@kbn/security-api-integration-helpers/kerberos/kerberos_tools';

import { apiTest } from '../../../scout/api/fixtures/client_certificate';
import {
  assertSession,
  createLoginClient,
  postProviderLogin,
} from '../fixtures/login_selector_helpers';

apiTest.describe('Login Selector: Kerberos', { tag: ['@local-stateful-classic'] }, () => {
  for (const withClientCertificate of [false, true]) {
    apiTest(
      `should be able to log in from Login Selector${
        withClientCertificate ? ' even if client provides certificate and PKI is enabled' : ''
      }`,
      async ({ apiClient, connectWithClientCertificate }) => {
        const client = await createLoginClient(
          { apiClient, connectWithClientCertificate },
          withClientCertificate
        );

        const spnegoResponse = await postProviderLogin(client, 'kerberos', 'kerberos1');

        expect(spnegoResponse.statusCode).toBe(401);
        expect(spnegoResponse.headers['set-cookie']).toBeUndefined();
        expect(spnegoResponse.headers['www-authenticate']).toBe('Negotiate');

        const authenticationResponse = await client.post(
          '/internal/security/login',
          {
            providerType: 'kerberos',
            providerName: 'kerberos1',
            currentURL: 'https://kibana.com/login?next=/abc/xyz/handshake?one=two%20three#/workpad',
          },
          { Authorization: `Negotiate ${getSPNEGOToken()}` }
        );

        expect(authenticationResponse.statusCode).toBe(200);

        // Verify that mutual authentication works.
        expect(authenticationResponse.headers['www-authenticate']).toBe(
          `Negotiate ${getMutualAuthenticationResponseToken()}`
        );

        await assertSession(
          apiClient,
          findSessionCookie(authenticationResponse.headers['set-cookie']),
          {
            username: 'tester@TEST.ELASTIC.CO',
            provider: { type: 'kerberos', name: 'kerberos1' },
            realm: { name: 'kerb1', type: 'kerberos' },
            authenticationType: 'token',
          }
        );
      }
    );
  }
});
