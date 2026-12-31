/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { expect } from '@kbn/scout/api';
import { findSessionCookie } from '@kbn/security-api-integration-helpers';

import {
  apiTest,
  assertSession,
  HANDSHAKE_URL,
  LOGIN_SELECTOR_REDIRECT,
  postProviderLogin,
} from '../fixtures/login_selector_helpers';

// The FTR suite ran Kibana over HTTP/1.1, and Kibana reads the client certificate from a different socket
// for each protocol. The PKI spec runs over HTTP/2, so this spec sends the same two requests over HTTP/1.1
// to the same server, which also serves HTTP/1.1 clients.
apiTest.describe('Login Selector: PKI over HTTP/1.1', { tag: ['@local-stateful-classic'] }, () => {
  apiTest(
    'should redirect user to a login selector even if client provides certificate',
    async ({ http1Client, sessionClient }) => {
      const response = await http1Client.get(HANDSHAKE_URL);

      expect(response.statusCode).toBe(302);
      expect(response.headers['set-cookie']).toBeUndefined();
      expect(response.headers.location).toBe(LOGIN_SELECTOR_REDIRECT);

      // The protocol makes no difference to where the user is redirected.
      const responseOverHttp2 = await sessionClient.get(HANDSHAKE_URL);
      expect(responseOverHttp2.headers.location).toBe(response.headers.location);
    }
  );

  apiTest('should be able to log in from Login Selector', async ({ http1Client }) => {
    const authenticationResponse = await postProviderLogin(http1Client, 'pki', 'pki1');

    expect(authenticationResponse.statusCode).toBe(200);
    await assertSession(
      http1Client,
      findSessionCookie(authenticationResponse.headers['set-cookie']),
      {
        username: 'first_client',
        provider: { type: 'pki', name: 'pki1' },
        realm: { name: 'pki1', type: 'pki' },
        authenticationType: 'token',
      }
    );
  });
});
