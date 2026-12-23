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
  basicSession,
  loginIdPInitiated,
  loginWithBasic,
  postSamlCallback,
  SAML_PROVIDERS,
  SAML_RELAY_STATE,
  samlSession,
  startSamlHandshake,
} from '../fixtures/login_selector_helpers';

// Only `saml2` follows the relay state of an IdP initiated login (`useRelayStateDeepLink`).
const RELAY_STATE_REDIRECTS = { saml1: '/', saml2: SAML_RELAY_STATE } as const;

apiTest.describe(
  'Login Selector: SAML IdP initiated login',
  { tag: ['@local-stateful-classic'] },
  () => {
    for (const providerName of SAML_PROVIDERS) {
      apiTest(
        `should be able to log in via IdP initiated login for ${providerName}`,
        async ({ apiClient, config, sessionClient }) => {
          const { response, cookie } = await loginIdPInitiated(apiClient, config, { providerName });

          // User should be redirected to the base URL.
          expect(response.headers.location).toBe('/');
          await assertSession(sessionClient, cookie, samlSession(providerName));
        }
      );

      apiTest(
        `should redirect to URL from relay state only for providers that explicitly enabled it: ${providerName}`,
        async ({ apiClient, config, sessionClient }) => {
          const { response, cookie } = await loginIdPInitiated(apiClient, config, {
            providerName,
            relayState: SAML_RELAY_STATE,
          });

          expect(response.headers.location).toBe(RELAY_STATE_REDIRECTS[providerName]);
          await assertSession(sessionClient, cookie, samlSession(providerName));
        }
      );

      apiTest(
        `should not redirect to URL from relay state if URL is not internal: ${providerName}`,
        async ({ apiClient, config, sessionClient }) => {
          const { response, cookie } = await loginIdPInitiated(apiClient, config, {
            providerName,
            relayState: 'http://www.elastic.co/app/kibana#/dashboards',
          });

          // User should be redirected to the base URL.
          expect(response.headers.location).toBe('/');
          await assertSession(sessionClient, cookie, samlSession(providerName));
        }
      );

      apiTest(
        `should be able to log in via IdP initiated login even if session with other provider type exists: ${providerName}`,
        async ({ apiClient, config, sessionClient }) => {
          const basicSessionCookie = await loginWithBasic(apiClient, config);
          await assertSession(
            sessionClient,
            basicSessionCookie,
            basicSession(config.auth.username)
          );

          const { response, cookie } = await loginIdPInitiated(apiClient, config, {
            providerName,
            cookie: basicSessionCookie,
          });

          expect(response.headers.location).toBe('/security/overwritten_session?next=%2F');
          await assertSession(sessionClient, cookie, samlSession(providerName));
        }
      );
    }

    apiTest(
      'should be able to log in via IdP initiated login even if session with other SAML provider exists',
      async ({ apiClient, config, sessionClient }) => {
        // First login with `saml1`.
        const { cookie: saml1SessionCookie } = await loginIdPInitiated(apiClient, config, {
          providerName: 'saml1',
        });
        await assertSession(sessionClient, saml1SessionCookie, samlSession('saml1'));

        // And now try to login with `saml2`.
        const { response, cookie: saml2SessionCookie } = await loginIdPInitiated(
          apiClient,
          config,
          {
            providerName: 'saml2',
            cookie: saml1SessionCookie,
          }
        );

        expect(response.headers.location).toBe('/security/overwritten_session?next=%2F');
        await assertSession(sessionClient, saml2SessionCookie, samlSession('saml2'));
      }
    );

    apiTest(
      'should redirect to URL from relay state even if session with other SAML provider exists',
      async ({ apiClient, config, sessionClient }) => {
        // First login with `saml1`.
        const { cookie: saml1SessionCookie } = await loginIdPInitiated(apiClient, config, {
          providerName: 'saml1',
        });
        await assertSession(sessionClient, saml1SessionCookie, samlSession('saml1'));

        // And now try to login with `saml2`.
        const { response, cookie: saml2SessionCookie } = await loginIdPInitiated(
          apiClient,
          config,
          {
            providerName: 'saml2',
            cookie: saml1SessionCookie,
            relayState: SAML_RELAY_STATE,
          }
        );

        expect(response.headers.location).toBe(
          '/security/overwritten_session?next=%2Fapp%2Fkibana%23%2Fdashboards'
        );
        await assertSession(sessionClient, saml2SessionCookie, samlSession('saml2'));
      }
    );

    // Ideally we should be able to abandon intermediate session and let user log in, but for the
    // time being we cannot distinguish errors coming from Elasticsearch for the case when SAML
    // response just doesn't correspond to request ID we have in intermediate cookie and the case
    // when something else has happened.
    apiTest(
      'should fail for IdP initiated login if intermediate session with other SAML provider exists',
      async ({ apiClient, config }) => {
        // First start authentication flow with `saml1`.
        const { cookie: saml1HandshakeCookie } = await startSamlHandshake(
          apiClient,
          'saml1',
          'https://kibana.com/login?next=/abc/xyz/handshake?one=two%20three#/workpad'
        );

        // And now try to login with `saml2`.
        const unauthenticatedResponse = await postSamlCallback(apiClient, config, {
          providerName: 'saml2',
          cookie: saml1HandshakeCookie,
          responseType: 'text',
        });

        expect(unauthenticatedResponse).toHaveStatusCode(401);
        expect(typeof unauthenticatedResponse.headers['content-security-policy']).toBe('string');
        expect(unauthenticatedResponse.headers.refresh).toBe(
          '0;url=/logout?msg=UNAUTHENTICATED&next=%2F'
        );
      }
    );
  }
);
