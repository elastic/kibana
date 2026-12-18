/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { setTimeout as setTimeoutAsync } from 'timers/promises';
import type { Cookie } from 'tough-cookie';

import type { ApiClientFixture } from '@kbn/scout';
import { apiTest } from '@kbn/scout';
import { expect } from '@kbn/scout/api';

import {
  getCurrentUser,
  INTERNAL_ORIGIN_HEADER,
  loginIdPInitiated,
  SAML_PROTOCOL,
  SAML_USERNAME,
} from '../fixtures/saml_helpers';

const getMinimalUser = (
  apiClient: ApiClientFixture,
  cookie: Cookie,
  headers: Record<string, string> = {}
) =>
  apiClient.get('/authentication/fast/me', {
    headers: { ...INTERNAL_ORIGIN_HEADER, ...headers, Cookie: cookie.cookieString() },
    responseType: 'json',
  });

apiTest.describe(
  `SAML authentication (${SAML_PROTOCOL}): minimal authentication`,
  { tag: ['@local-stateful-classic'] },
  () => {
    apiTest('should support minimal authentication', async ({ apiClient, config }) => {
      // Authenticate via IdP initiated SAML login.
      const { cookie: sessionCookie } = await loginIdPInitiated(apiClient, config);

      // Access the minimal and default auth endpoint with the session cookie.
      const minimalResponse = await getMinimalUser(apiClient, sessionCookie);
      expect(minimalResponse).toHaveStatusCode(200);
      const defaultResponse = await getCurrentUser(apiClient, sessionCookie);
      expect(defaultResponse).toHaveStatusCode(200);

      expect(minimalResponse.body.principal.username).toBe(defaultResponse.body.username);
      expect(minimalResponse.body.principal.username).toBe(SAML_USERNAME);

      expect(minimalResponse.body.principal.authentication_provider).toStrictEqual(
        defaultResponse.body.authentication_provider
      );
      expect(minimalResponse.body.principal.authentication_provider).toStrictEqual({
        type: 'saml',
        name: 'saml',
      });

      // In minimal authentication mode, unlike when in default authentication mode, we don't call ES Authenticate API,
      // so we don't have `authentication_realm` information available.
      expect(Object.keys(minimalResponse.body.principal)).not.toContain('authentication_realm');
      expect(Object.keys(defaultResponse.body)).toContain('authentication_realm');
    });

    apiTest(
      'should support minimal authentication even when access token is expired',
      async ({ apiClient, config }) => {
        // Authenticate via IdP initiated SAML login.
        const { cookie: sessionCookie } = await loginIdPInitiated(apiClient, config);

        // Access token expiration is set to 15s for these tests.
        // Let's wait for 20s to make sure token expires.
        await setTimeoutAsync(20000);

        // Access the minimal auth endpoint with the session cookie. The minimal route relies on
        // Elasticsearch for credentials validation (e.g., via `_has_privileges` call), so the
        // expired access token must be transparently refreshed via the re-authentication flow.
        const minimalResponse = await getMinimalUser(apiClient, sessionCookie);

        expect(minimalResponse).toHaveStatusCode(200);
        expect(minimalResponse.body.principal.username).toBe(SAML_USERNAME);
        expect(minimalResponse.body.principal.authentication_provider).toStrictEqual({
          type: 'saml',
          name: 'saml',
        });
      }
    );

    apiTest(
      'should support minimal authentication with `kbn-auth-full` header forcing full authentication',
      async ({ apiClient, config }) => {
        // Authenticate via IdP initiated SAML login.
        const { cookie: sessionCookie } = await loginIdPInitiated(apiClient, config);

        // Access the minimal auth endpoint with the `kbn-auth-full` header set to `true` to force
        // full authentication even on a route that otherwise supports the minimal authentication mode.
        const fullAuthResponse = await getMinimalUser(apiClient, sessionCookie, {
          'kbn-auth-full': 'true',
        });

        expect(fullAuthResponse).toHaveStatusCode(200);
        expect(fullAuthResponse.body.principal.username).toBe(SAML_USERNAME);
        expect(fullAuthResponse.body.principal.authentication_provider).toStrictEqual({
          type: 'saml',
          name: 'saml',
        });

        // When `kbn-auth-full` header is set, Kibana calls ES `_authenticate` API, so full user
        // information (including `authentication_realm`) should be available.
        expect(fullAuthResponse.body.principal.authentication_realm).toStrictEqual({
          name: 'saml1',
          type: 'saml',
        });
      }
    );
  }
);
