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
  ANONYMOUS_USERNAME,
  assertSession,
  createAnonymousUser,
  createLoginClient,
  deleteAnonymousUser,
  postProviderLogin,
} from '../fixtures/login_selector_helpers';

apiTest.describe('Login Selector: anonymous', { tag: ['@local-stateful-classic'] }, () => {
  apiTest.beforeAll(async ({ esClient }) => {
    await createAnonymousUser(esClient);
  });

  apiTest.afterAll(async ({ esClient }) => {
    await deleteAnonymousUser(esClient);
  });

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

        const authenticationResponse = await postProviderLogin(client, 'anonymous', 'anonymous1');

        expect(authenticationResponse.statusCode).toBe(200);
        await assertSession(
          apiClient,
          findSessionCookie(authenticationResponse.headers['set-cookie']),
          {
            username: ANONYMOUS_USERNAME,
            provider: { type: 'anonymous', name: 'anonymous1' },
            realm: { name: 'native1', type: 'native' },
            authenticationType: 'realm',
          }
        );
      }
    );
  }
});
