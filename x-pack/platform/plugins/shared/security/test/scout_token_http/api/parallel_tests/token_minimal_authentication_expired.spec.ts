/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { setTimeout as setTimeoutAsync } from 'timers/promises';
import type { Cookie } from 'tough-cookie';

import type { ApiClientFixture } from '@kbn/scout';
import { expect } from '@kbn/scout/api';

import { apiTest } from '../../../scout/api/fixtures';
import {
  createSessionCookie,
  INTERNAL_ORIGIN_HEADER,
  requireSessionCookie,
} from '../fixtures/token_helpers';

const getMinimalUser = (apiClient: ApiClientFixture, cookie: Cookie) =>
  apiClient.get('/authentication/fast/me', {
    headers: { ...INTERNAL_ORIGIN_HEADER, Cookie: cookie.cookieString() },
    responseType: 'json',
  });

apiTest.describe(
  'Token authentication: minimal authentication with an expired access token',
  { tag: ['@local-stateful-classic'] },
  () => {
    apiTest(
      'should support minimal authentication even when access token is expired',
      async ({ apiClient, apiServices, config }) => {
        const sessionCookie = await createSessionCookie(apiClient, config);

        // Access token expiration is set to 15s for these tests.
        // Let's wait for 20s to make sure token expires.
        const initialSession = await apiServices.security.getSessionInfo(sessionCookie);
        expect(initialSession).toHaveStatusCode(200);
        await setTimeoutAsync(20000);

        // Access the minimal auth endpoint with the session cookie. The minimal route relies on
        // Elasticsearch for credentials validation (e.g., via `_has_privileges` call), so the
        // expired access token must be transparently refreshed via the re-authentication flow.
        const minimalResponse = await getMinimalUser(apiClient, sessionCookie);

        expect(minimalResponse).toHaveStatusCode(200);
        expect(minimalResponse.body.principal.username).toBe(config.auth.username);
        expect(minimalResponse.body.principal.authentication_provider).toStrictEqual({
          type: 'token',
          name: 'token',
        });

        expect(minimalResponse.headers['set-cookie']).toBeDefined();
        const refreshedSessionCookie = requireSessionCookie(minimalResponse.headers['set-cookie']);

        const refreshedSession = await apiServices.security.getSessionInfo(refreshedSessionCookie);
        expect(refreshedSession).toHaveStatusCode(200);
        expect(refreshedSession.body.expiresInMs).toBeLessThan(
          initialSession.body.expiresInMs - 15000
        );

        // Wait for the refreshed access token to expire. A second successful request with the
        // original session cookie proves that the refreshed token pair was persisted in the session.
        await setTimeoutAsync(20000);

        const secondMinimalResponse = await getMinimalUser(apiClient, sessionCookie);

        expect(secondMinimalResponse).toHaveStatusCode(200);
        expect(secondMinimalResponse.body.principal.username).toBe(config.auth.username);
        expect(secondMinimalResponse.body.principal.authentication_provider).toStrictEqual({
          type: 'token',
          name: 'token',
        });
        const secondRefreshedSessionCookie = requireSessionCookie(
          secondMinimalResponse.headers['set-cookie']
        );
        const secondRefreshedSession = await apiServices.security.getSessionInfo(
          secondRefreshedSessionCookie
        );
        expect(secondRefreshedSession).toHaveStatusCode(200);
        expect(secondRefreshedSession.body.expiresInMs).toBeLessThan(
          refreshedSession.body.expiresInMs - 15000
        );
      }
    );
  }
);
