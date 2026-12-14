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
  OP_2_ISSUER,
  OP_ISSUER,
  setupMockProvider,
} from '../fixtures/oidc_helpers';

apiTest.describe(
  `OpenID Connect authentication (${OIDC_LABEL}): with multiple OIDC realms configured`,
  { tag: ['@local-stateful-classic'] },
  () => {
    // Each realm is served by the provider that is named after it.
    const realms = [
      { title: 'first', issuer: OP_ISSUER, realm: 'oidc1', provider: OIDC_PROVIDER },
      { title: 'second', issuer: OP_2_ISSUER, realm: 'oidc2', provider: 'oidc2' },
    ];

    for (const { title, issuer, realm, provider } of realms) {
      apiTest(`should successfully authenticate to the ${title} realm`, async ({ apiClient }) => {
        const handshakeResponse = await apiClient.post('/api/security/oidc/initiate_login', {
          body: { iss: issuer },
        });
        expect(handshakeResponse).toHaveStatusCode(302);

        const handshakeCookie = findSessionCookie(handshakeResponse.headers['set-cookie']);
        assertSessionCookie(handshakeCookie);
        assertAuthorizeRedirect(handshakeResponse.headers.location, issuer);

        const { state, nonce } = getStateAndNonce(handshakeResponse.headers.location as string);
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
          { username: 'user2', realm, provider }
        );
      });
    }
  }
);
