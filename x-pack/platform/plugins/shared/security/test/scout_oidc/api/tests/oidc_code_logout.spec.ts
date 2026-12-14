/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Cookie } from 'tough-cookie';

import { apiTest } from '@kbn/scout';
import { expect } from '@kbn/scout/api';
import { findSessionCookie } from '@kbn/security-api-integration-helpers';

import { getCurrentUser, loginWithCode, OIDC_LABEL, OP_ISSUER } from '../fixtures/oidc_helpers';

apiTest.describe(
  `OpenID Connect authentication (${OIDC_LABEL}): logging out`,
  { tag: ['@local-stateful-classic'] },
  () => {
    let sessionCookie: Cookie;

    apiTest.beforeEach(async ({ apiClient }) => {
      ({ cookie: sessionCookie } = await loginWithCode(apiClient));
    });

    apiTest(
      'should redirect to home page if session cookie is not provided',
      async ({ apiClient }) => {
        const logoutResponse = await apiClient.get('/api/security/logout');

        expect(logoutResponse).toHaveStatusCode(302);
        expect(logoutResponse.headers['set-cookie']).toBeUndefined();
        expect(logoutResponse.headers.location).toBe('/security/logged_out?msg=LOGGED_OUT');
      }
    );

    apiTest(
      'should redirect to the OPs endsession endpoint to complete logout',
      async ({ apiClient }) => {
        const logoutResponse = await apiClient.get('/api/security/logout', {
          headers: { Cookie: sessionCookie.cookieString() },
        });

        expect(logoutResponse).toHaveStatusCode(302);
        const logoutCookie = findSessionCookie(logoutResponse.headers['set-cookie']);
        expect(logoutCookie.key).toBe('sid');
        expect(logoutCookie.value).toBe('');
        expect(logoutCookie.path).toBe('/');
        expect(logoutCookie.httpOnly).toBe(true);
        expect(logoutCookie.maxAge).toBe(0);

        const redirectURL = new URL(logoutResponse.headers.location as string);
        expect(redirectURL.href.startsWith(`${OP_ISSUER}/oauth2/v1/endsession`)).toBe(true);
        expect(redirectURL.searchParams.get('id_token_hint')?.length ?? 0).toBeGreaterThan(0);

        // Session should be invalidated and old session cookie should not allow API access.
        const apiResponse = await getCurrentUser(apiClient, sessionCookie);
        expect(apiResponse).toHaveStatusCode(401);
      }
    );

    apiTest('should reject AJAX requests', async ({ apiClient }) => {
      const ajaxResponse = await apiClient.get('/api/security/logout', {
        headers: { 'kbn-xsrf': 'scout', Cookie: sessionCookie.cookieString() },
        responseType: 'json',
      });

      expect(ajaxResponse).toHaveStatusCode(400);
      expect(ajaxResponse.headers['set-cookie']).toBeUndefined();
      expect(ajaxResponse.body).toStrictEqual({
        error: 'Bad Request',
        message: 'Client should be able to process redirect response.',
        statusCode: 400,
      });
    });
  }
);
