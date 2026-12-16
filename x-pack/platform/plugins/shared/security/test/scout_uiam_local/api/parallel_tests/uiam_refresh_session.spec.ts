/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { setTimeout as setTimeoutAsync } from 'timers/promises';
import { parse as parseCookie } from 'tough-cookie';

import { createSAMLResponse, createUiamSessionTokens } from '@kbn/mock-idp-utils';
import { apiTest, tags } from '@kbn/scout';
import { expect } from '@kbn/scout/api';

import { COMMON_HEADERS } from '../fixtures';

// These tests cannot be run on MKI because we cannot control the UIAM session lifetime to reduce it (it's 1h by default).
apiTest.describe('[NON-MKI] Refresh UIAM session', { tag: tags.serverless.all }, () => {
  let userSessionCookieFactory: (params: {
    lifetime: { accessToken: number; refreshToken?: number };
    username?: string;
  }) => Promise<string>;

  apiTest.beforeAll(async ({ apiClient, config: { organizationId, projectType } }) => {
    userSessionCookieFactory = async ({
      lifetime: { accessToken, refreshToken },
      username = '1234567890',
    }) =>
      parseCookie(
        (
          await apiClient.post('api/security/saml/callback', {
            body: `SAMLResponse=${encodeURIComponent(
              await createSAMLResponse({
                username,
                email: 'elastic_viewer@elastic.co',
                roles: ['viewer'],
                serverless: {
                  uiamEnabled: true,
                  organizationId: organizationId!,
                  projectType: projectType!,
                  accessTokenLifetimeSec: accessToken,
                  refreshTokenLifetimeSec: refreshToken,
                },
              })
            )}`,
          })
        ).headers['set-cookie'][0]
      )!.cookieString();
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
      });

      log.info('Waiting for the access token to expire (+6s)…');
      await setTimeoutAsync(6000);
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
    'should fail if both access and refresh tokens have expired',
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
      expect(response).toHaveStatusCode(401);
    }
  );
});
