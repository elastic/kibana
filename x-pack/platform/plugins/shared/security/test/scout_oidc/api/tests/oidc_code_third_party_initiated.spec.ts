/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { apiTest } from '@kbn/scout';
import { expect } from '@kbn/scout/api';
import { findSessionCookie } from '@kbn/security-api-integration-helpers';
import { getStateAndNonce } from '@kbn/security-api-integration-helpers/oidc/oidc_tools';

import {
  assertAuthorizeRedirect,
  assertOidcSession,
  assertSessionCookie,
  getCallback,
  OIDC_LABEL,
  OIDC_PROVIDER,
  OP_ISSUER,
  setupMockProvider,
} from '../fixtures/oidc_helpers';

apiTest.describe(
  `OpenID Connect authentication (${OIDC_LABEL}): third party initiated`,
  { tag: ['@local-stateful-classic'] },
  () => {
    apiTest(
      'should properly set cookie, return all parameters and redirect user for Third Party initiated',
      async ({ apiClient }) => {
        const handshakeResponse = await apiClient.post('/api/security/oidc/initiate_login', {
          body: { iss: OP_ISSUER },
        });

        expect(handshakeResponse).toHaveStatusCode(302);
        assertSessionCookie(findSessionCookie(handshakeResponse.headers['set-cookie']));
        assertAuthorizeRedirect(handshakeResponse.headers.location, OP_ISSUER);
      }
    );

    apiTest(
      'should authenticate a user when a third party initiates the authentication',
      async ({ apiClient }) => {
        const handshakeResponse = await apiClient.get(
          `/api/security/oidc/initiate_login?iss=${OP_ISSUER}`
        );
        expect(handshakeResponse).toHaveStatusCode(302);
        const handshakeCookie = findSessionCookie(handshakeResponse.headers['set-cookie']);
        const { state, nonce } = getStateAndNonce(handshakeResponse.headers.location as string);

        // Set the nonce in our mock OIDC Provider so that it can generate the ID Tokens
        await setupMockProvider(apiClient, nonce);

        const oidcAuthenticationResponse = await getCallback(apiClient, {
          code: 'code2',
          state,
          cookie: handshakeCookie,
        });
        expect(oidcAuthenticationResponse).toHaveStatusCode(302);

        await assertOidcSession(
          apiClient,
          findSessionCookie(oidcAuthenticationResponse.headers['set-cookie']),
          { username: 'user2', realm: 'oidc1', provider: OIDC_PROVIDER }
        );
      }
    );
  }
);
