/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { apiTest } from '@kbn/scout';
import { expect } from '@kbn/scout/api';
import { findSessionCookie } from '@kbn/security-api-integration-helpers';

import { deleteTokenDocumentsCreatedSince } from '../../../scout/api/fixtures/security_tokens';
import {
  assertAuthorizeRedirect,
  assertSessionCookie,
  HANDSHAKE_URL_WITH_HINT,
  loginWithCode,
  OIDC_LABEL,
  OP_ISSUER,
} from '../fixtures/oidc_helpers';

// Elasticsearch removes expired token documents after some period of time. This spec deletes them
// to imitate that, which would log out every other spec that is signed in, so it runs on its own.
apiTest.describe(
  `OpenID Connect authentication (${OIDC_LABEL}): API access with missing access token document`,
  { tag: ['@local-stateful-classic'] },
  () => {
    apiTest(
      'should properly set cookie and start new OIDC handshake',
      async ({ apiClient, config, esClient }) => {
        const createdSince = Date.now();
        const { cookie: sessionCookie } = await loginWithCode(apiClient);

        await deleteTokenDocumentsCreatedSince(esClient, config, createdSince);

        const handshakeResponse = await apiClient.get(HANDSHAKE_URL_WITH_HINT, {
          headers: { Cookie: sessionCookie.cookieString() },
        });

        expect(handshakeResponse).toHaveStatusCode(302);
        assertSessionCookie(findSessionCookie(handshakeResponse.headers['set-cookie']));
        assertAuthorizeRedirect(handshakeResponse.headers.location, OP_ISSUER);
      }
    );
  }
);
