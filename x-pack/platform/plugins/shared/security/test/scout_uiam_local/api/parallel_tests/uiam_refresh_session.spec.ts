/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { setTimeout as setTimeoutAsync } from 'timers/promises';
import { parse as parseCookie } from 'tough-cookie';
import { Agent, fetch } from 'undici';

import {
  createSAMLResponse,
  createUiamSessionTokens,
  MOCK_IDP_ATTRIBUTE_UIAM_ACCESS_TOKEN,
  MOCK_IDP_ATTRIBUTE_UIAM_REFRESH_TOKEN,
  MOCK_IDP_UIAM_SERVICE_URL,
  MOCK_IDP_UIAM_SHARED_SECRET,
} from '@kbn/mock-idp-utils';
import { apiTest, tags } from '@kbn/scout';
import { expect } from '@kbn/scout/api';

import {
  ES_CLIENT_AUTHENTICATION_HEADER,
  SESSION_ERROR_REASON_HEADER,
} from '../../../../common/constants';
import { COMMON_HEADERS, COMMON_UNSAFE_HEADERS, extractAttributeValue } from '../fixtures';

// These tests cannot be run on MKI because we cannot control the UIAM session lifetime to reduce it (it's 1h by default).
apiTest.describe('[NON-MKI] Refresh UIAM session', { tag: tags.serverless.all }, () => {
  let userSessionFactory: (params: {
    lifetime?: { accessToken?: number; refreshToken?: number };
    username?: string;
  }) => Promise<{ cookie: string; tokens: { accessToken: string; refreshToken: string } }>;
  let userSessionCookieFactory: (
    params: Parameters<typeof userSessionFactory>[0]
  ) => Promise<string>;

  apiTest.beforeAll(async ({ apiClient, config: { organizationId, projectType } }) => {
    userSessionFactory = async ({
      lifetime: { accessToken, refreshToken } = {},
      username = '1234567890',
    }) => {
      const samlResponse = await createSAMLResponse({
        username,
        email: 'elastic_viewer@elastic.co',
        full_name: 'Elastic Viewer',
        roles: ['viewer'],
        serverless: {
          uiamEnabled: true,
          organizationId: organizationId!,
          projectType: projectType!,
          accessTokenLifetimeSec: accessToken,
          refreshTokenLifetimeSec: refreshToken,
        },
      });

      const decodedSamlResponse = Buffer.from(samlResponse, 'base64').toString('utf-8');
      return {
        cookie: parseCookie(
          (
            await apiClient.post('api/security/saml/callback', {
              body: `SAMLResponse=${encodeURIComponent(samlResponse)}`,
            })
          ).headers['set-cookie'][0]
        )!.cookieString(),
        tokens: {
          accessToken: extractAttributeValue(
            decodedSamlResponse,
            MOCK_IDP_ATTRIBUTE_UIAM_ACCESS_TOKEN
          ),
          refreshToken: extractAttributeValue(
            decodedSamlResponse,
            MOCK_IDP_ATTRIBUTE_UIAM_REFRESH_TOKEN
          ),
        },
      };
    };

    userSessionCookieFactory = async (params) => (await userSessionFactory(params)).cookie;
  });

  apiTest(
    'should be able to authenticate as UIAM user even if the access token has expired',
    async ({ apiClient, log }) => {
      const userSessionCookie = await userSessionCookieFactory({ lifetime: { accessToken: 2 } });
      let response = await apiClient.post('authentication/slow/me', {
        headers: { ...COMMON_HEADERS, Cookie: userSessionCookie },
        responseType: 'json',
        body: { duration: 0, client: 'request-context' },
      });
      expect(response).toHaveStatusCode(200);
      expect(response.body).toStrictEqual(expect.objectContaining({ username: '1234567890' }));

      log.info('Waiting for the UIAM session to expire (+5s)…');
      await setTimeoutAsync(5000);
      log.info('Session expiration wait time is over, making the request again.');

      response = await apiClient.post('authentication/slow/me', {
        headers: { ...COMMON_HEADERS, Cookie: userSessionCookie },
        responseType: 'json',
        body: { duration: 0, client: 'request-context' },
      });
      expect(response).toHaveStatusCode(200);
      expect(response.body).toStrictEqual(expect.objectContaining({ username: '1234567890' }));
    }
  );

  apiTest(
    'should be able to authenticate as UIAM user when the tokens are refreshed concurrently',
    async ({ apiClient, log }) => {
      const userSessionCookie = await userSessionCookieFactory({ lifetime: { accessToken: 2 } });
      const response = await apiClient.post('authentication/slow/me', {
        headers: { ...COMMON_HEADERS, Cookie: userSessionCookie },
        responseType: 'json',
        body: { duration: 0, client: 'request-context' },
      });
      expect(response).toHaveStatusCode(200);
      expect(response.body).toStrictEqual(expect.objectContaining({ username: '1234567890' }));

      log.info('Waiting for the UIAM session to expire (+5s)…');
      await setTimeoutAsync(5000);
      log.info('Session expiration wait time is over, making the request again.');

      const responses = await Promise.all(
        Array.from({ length: 10 }, () =>
          apiClient.post('authentication/slow/me', {
            headers: { ...COMMON_HEADERS, Cookie: userSessionCookie },
            responseType: 'json',
            body: { duration: 0, client: 'request-context' },
          })
        )
      );
      for (const res of responses) {
        expect(res).toHaveStatusCode(200);
        expect(res.body).toStrictEqual(expect.objectContaining({ username: '1234567890' }));
      }
    }
  );

  apiTest(
    'should not activate the user profile again on refresh if the user data has not changed',
    async ({ apiClient, esClient, log }) => {
      const userSessionCookie = await userSessionCookieFactory({
        lifetime: { accessToken: 5 },
        username: '3141592653',
      });
      const meResponse = await apiClient.get('internal/security/me', {
        headers: { ...COMMON_HEADERS, Cookie: userSessionCookie },
        responseType: 'json',
      });
      expect(meResponse).toHaveStatusCode(200);

      const getLastSynchronized = async () =>
        (await esClient.security.getUserProfile({ uid: meResponse.body.profile_uid })).profiles[0]
          .last_synchronized;
      const lastSynchronizedAtLogin = await getLastSynchronized();

      log.info(
        'Waiting for the access token to expire and the profile sync window to pass (+35s)…'
      );
      await setTimeoutAsync(35000);
      log.info('Wait time is over, making the request again.');

      const response = await apiClient.post('authentication/slow/me', {
        headers: { ...COMMON_HEADERS, Cookie: userSessionCookie },
        responseType: 'json',
        body: { duration: 0, client: 'request-context' },
      });
      expect(response).toHaveStatusCode(200);
      expect(response.body).toStrictEqual(expect.objectContaining({ username: '3141592653' }));

      expect(await getLastSynchronized()).toBe(lastSynchronizedAtLogin);
    }
  );

  apiTest(
    'should activate the user profile again on refresh if the user roles have changed',
    async ({ apiClient, esClient, log, config: { organizationId, projectType } }) => {
      const userSessionCookie = await userSessionCookieFactory({
        lifetime: { accessToken: 5 },
        username: '2718281828',
      });
      const meResponse = await apiClient.get('internal/security/me', {
        headers: { ...COMMON_HEADERS, Cookie: userSessionCookie },
        responseType: 'json',
      });
      expect(meResponse).toHaveStatusCode(200);

      const getProfileRoles = async () =>
        (await esClient.security.getUserProfile({ uid: meResponse.body.profile_uid })).profiles[0]
          .user.roles;
      expect(await getProfileRoles()).not.toContain('editor');

      await createUiamSessionTokens({
        username: '2718281828',
        organizationId: organizationId!,
        projectType: projectType!,
        roles: ['viewer', 'editor'],
        email: 'elastic_viewer@elastic.co',
        fullName: 'Elastic Viewer',
      });

      log.info('Waiting for the access token to expire (+10s)…');
      await setTimeoutAsync(10000);
      log.info('Wait time is over, making the request again.');

      const response = await apiClient.post('authentication/slow/me', {
        headers: { ...COMMON_HEADERS, Cookie: userSessionCookie },
        responseType: 'json',
        body: { duration: 0, client: 'request-context' },
      });
      expect(response).toHaveStatusCode(200);
      expect(response.body).toStrictEqual(expect.objectContaining({ username: '2718281828' }));

      expect(await getProfileRoles()).toContain('editor');
    }
  );

  apiTest(
    'should fail as an expired session for AJAX requests if both access and refresh tokens have expired',
    async ({ apiClient, log }) => {
      const userSessionCookie = await userSessionCookieFactory({
        lifetime: { accessToken: 2, refreshToken: 2 },
      });
      let response = await apiClient.get('internal/security/me', {
        headers: { ...COMMON_UNSAFE_HEADERS, Cookie: userSessionCookie },
        responseType: 'json',
      });
      expect(response).toHaveStatusCode(200);
      expect(response.body).toStrictEqual(expect.objectContaining({ username: '1234567890' }));

      log.info('Waiting for the UIAM session to expire (+5s)…');
      await setTimeoutAsync(5000);
      log.info('Session expiration wait time is over, making the request again.');

      response = await apiClient.get('internal/security/me', {
        headers: { ...COMMON_UNSAFE_HEADERS, Cookie: userSessionCookie },
        responseType: 'json',
      });
      expect(response).toHaveStatusCode(401);
      expect(response.headers[SESSION_ERROR_REASON_HEADER]).toBe('SESSION_EXPIRED');

      // The cookie still points at the session, but Kibana has invalidated it.
      response = await apiClient.get('internal/security/me', {
        headers: { ...COMMON_UNSAFE_HEADERS, Cookie: userSessionCookie },
        responseType: 'json',
      });
      expect(response).toHaveStatusCode(401);
      expect(response.headers[SESSION_ERROR_REASON_HEADER]).toBe('UNEXPECTED_SESSION_ERROR');
    }
  );

  apiTest(
    'should re-initiate the handshake for page requests if both access and refresh tokens have expired',
    async ({ apiClient, log }) => {
      const userSessionCookie = await userSessionCookieFactory({
        lifetime: { accessToken: 2, refreshToken: 2 },
      });
      let response = await apiClient.post('authentication/slow/me', {
        headers: { ...COMMON_HEADERS, Cookie: userSessionCookie },
        responseType: 'json',
        body: { duration: 0, client: 'request-context' },
      });
      expect(response).toHaveStatusCode(200);
      expect(response.body).toStrictEqual(expect.objectContaining({ username: '1234567890' }));

      log.info('Waiting for the UIAM session to expire (+5s)…');
      await setTimeoutAsync(5000);
      log.info('Session expiration wait time is over, making the request again.');

      response = await apiClient.post('authentication/slow/me', {
        headers: { ...COMMON_HEADERS, Cookie: userSessionCookie },
        responseType: 'json',
        body: { duration: 0, client: 'request-context' },
      });
      expect(response).toHaveStatusCode(302);
      expect(response.headers.location).toContain(
        `/internal/security/capture-url?next=${encodeURIComponent('/authentication/slow/me')}`
      );
    }
  );

  apiTest(
    'should fail as an expired session for AJAX requests if the UIAM tokens have been invalidated',
    async ({ apiClient, log }) => {
      const {
        cookie: userSessionCookie,
        tokens: { accessToken, refreshToken },
      } = await userSessionFactory({});
      let response = await apiClient.get('internal/security/me', {
        headers: { ...COMMON_UNSAFE_HEADERS, Cookie: userSessionCookie },
        responseType: 'json',
      });
      expect(response).toHaveStatusCode(200);
      expect(response.body).toStrictEqual(expect.objectContaining({ username: '1234567890' }));

      // Invalidate the tokens in UIAM directly, so the Kibana session still holds them. The access
      // token hasn't expired yet, so UIAM rejects it only because it was invalidated.
      expect((await invalidateUiamTokens(accessToken, refreshToken)).ok).toBe(true);

      log.info('Waiting for the UIAM refresh 3s grace period to lapse (+5s)…');
      await setTimeoutAsync(5000);
      log.info('UIAM refresh grace period wait time is over, making the request again.');

      response = await apiClient.get('internal/security/me', {
        headers: { ...COMMON_UNSAFE_HEADERS, Cookie: userSessionCookie },
        responseType: 'json',
      });
      expect(response).toHaveStatusCode(401);
      expect(response.headers[SESSION_ERROR_REASON_HEADER]).toBe('SESSION_EXPIRED');

      // The cookie still points at the session, but Kibana has invalidated it.
      response = await apiClient.get('internal/security/me', {
        headers: { ...COMMON_UNSAFE_HEADERS, Cookie: userSessionCookie },
        responseType: 'json',
      });
      expect(response).toHaveStatusCode(401);
      expect(response.headers[SESSION_ERROR_REASON_HEADER]).toBe('UNEXPECTED_SESSION_ERROR');
    }
  );
});

const invalidateUiamTokens = async (accessToken: string, refreshToken: string) =>
  await fetch(`${MOCK_IDP_UIAM_SERVICE_URL}/uiam/api/v1/tokens/_invalidate`, {
    method: 'POST',
    headers: {
      'User-Agent': 'Kibana-Scout/1.0 (IntegrationTest; Security; build/2025.12.30)',
      'Content-Type': 'application/json',
      [ES_CLIENT_AUTHENTICATION_HEADER]: MOCK_IDP_UIAM_SHARED_SECRET,
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({ tokens: [accessToken, refreshToken] }),
    dispatcher: new Agent({ connect: { rejectUnauthorized: false } }),
  });
