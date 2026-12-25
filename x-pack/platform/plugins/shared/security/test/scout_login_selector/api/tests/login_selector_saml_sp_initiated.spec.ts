/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { expect } from '@kbn/scout/api';

import {
  apiTest,
  assertSession,
  finishSamlHandshake,
  postSamlCallback,
  SAML_PROVIDERS,
  samlSession,
  startSamlHandshake,
} from '../fixtures/login_selector_helpers';

apiTest.describe(
  'Login Selector: SAML SP initiated login',
  { tag: ['@local-stateful-classic'] },
  () => {
    apiTest('should fail if SAML response is not valid', async ({ apiClient, config }) => {
      const unauthenticatedResponse = await postSamlCallback(apiClient, config, {
        providerName: 'saml1',
        inResponseTo: 'some-invalid-request-id',
        responseType: 'text',
      });

      expect(unauthenticatedResponse).toHaveStatusCode(401);
      expect(typeof unauthenticatedResponse.headers['content-security-policy']).toBe('string');
      expect(unauthenticatedResponse.headers.refresh).toBe(
        '0;url=/login?msg=UNAUTHENTICATED&next=%2F'
      );
    });

    for (const providerName of SAML_PROVIDERS) {
      apiTest(
        `should be able to log in via SP initiated login with ${providerName}`,
        async ({ apiClient, config, sessionClient }) => {
          const handshake = await startSamlHandshake(
            apiClient,
            providerName,
            'https://kibana.com/login?next=/abc/xyz/handshake?one=two%20three#/workpad'
          );

          const { response, cookie } = await finishSamlHandshake(
            apiClient,
            config,
            handshake,
            providerName
          );

          // User should be redirected to the URL that initiated handshake.
          expect(response.headers.location).toBe('/abc/xyz/handshake?one=two three#/workpad');
          await assertSession(sessionClient, cookie, samlSession(providerName));
        }
      );
    }

    apiTest(
      'should be able to log in via SP initiated login even if intermediate session with other SAML provider exists',
      async ({ apiClient, config, sessionClient }) => {
        // First start authentication flow with `saml1`.
        const saml1Handshake = await startSamlHandshake(
          apiClient,
          'saml1',
          'https://kibana.com/login?next=/abc/xyz/handshake?one=two%20three#/saml1'
        );

        // And now try to login with `saml2`.
        const saml2Handshake = await startSamlHandshake(
          apiClient,
          'saml2',
          'https://kibana.com/login?next=/abc/xyz/handshake?one=two%20three#/saml2',
          saml1Handshake.cookie
        );

        const { response, cookie } = await finishSamlHandshake(
          apiClient,
          config,
          saml2Handshake,
          'saml2'
        );

        expect(response.headers.location).toBe('/abc/xyz/handshake?one=two three#/saml2');
        await assertSession(sessionClient, cookie, samlSession('saml2'));
      }
    );
  }
);
