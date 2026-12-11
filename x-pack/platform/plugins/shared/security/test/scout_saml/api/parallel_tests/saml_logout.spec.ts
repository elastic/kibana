/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import queryString from 'query-string';
import type { Cookie } from 'tough-cookie';

import { apiTest } from '@kbn/scout';
import { expect } from '@kbn/scout/api';
import { findSessionCookie } from '@kbn/security-api-integration-helpers';

import {
  assertIdPRedirect,
  assertSessionCookieRemoved,
  createLogoutRequest,
  getCurrentUser,
  INTERNAL_API_HEADERS,
  loginSPInitiated,
  SAML_PROTOCOL,
} from '../fixtures/saml_helpers';

apiTest.describe(
  `SAML authentication (${SAML_PROTOCOL}): logging out`,
  { tag: ['@local-stateful-classic'] },
  () => {
    let sessionCookie: Cookie;
    let idpSessionIndex: string;

    apiTest.beforeEach(async ({ apiClient, config }) => {
      idpSessionIndex = String(Math.floor(Math.random() * 1000000));
      ({ cookie: sessionCookie } = await loginSPInitiated(apiClient, config, {
        sessionIndex: idpSessionIndex,
      }));
    });

    apiTest(
      'should redirect to IdP with SAML request to complete logout',
      async ({ apiClient, config }) => {
        const logoutResponse = await apiClient.get('/api/security/logout', {
          headers: { Cookie: sessionCookie.cookieString() },
        });

        expect(logoutResponse).toHaveStatusCode(302);
        assertSessionCookieRemoved(findSessionCookie(logoutResponse.headers['set-cookie']), config);
        assertIdPRedirect(
          logoutResponse.headers.location,
          'https://elastic.co/slo/saml',
          'SAMLRequest'
        );

        // Session should be invalidated and old session cookie should not allow API access.
        const apiResponse = await getCurrentUser(apiClient, sessionCookie);
        expect(apiResponse).toHaveStatusCode(401);
      }
    );

    apiTest(
      'should redirect to `logged_out` page if session cookie is not provided',
      async ({ apiClient }) => {
        const logoutResponse = await apiClient.get('/api/security/logout');

        expect(logoutResponse).toHaveStatusCode(302);
        expect(logoutResponse.headers['set-cookie']).toBeUndefined();
        expect(logoutResponse.headers.location).toBe('/security/logged_out?msg=LOGGED_OUT');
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

    apiTest(
      'should invalidate access token on IdP initiated logout',
      async ({ apiClient, config }) => {
        const logoutRequest = await createLogoutRequest(config, { sessionIndex: idpSessionIndex });
        const logoutResponse = await apiClient.get(
          `/api/security/logout?${queryString.stringify(logoutRequest, { sort: false })}`,
          { headers: { Cookie: sessionCookie.cookieString() } }
        );

        expect(logoutResponse).toHaveStatusCode(302);
        assertSessionCookieRemoved(findSessionCookie(logoutResponse.headers['set-cookie']), config);
        assertIdPRedirect(
          logoutResponse.headers.location,
          'https://elastic.co/slo/saml',
          'SAMLResponse'
        );

        // Session should be invalidated and old session cookie should not allow API access.
        const apiResponse = await getCurrentUser(apiClient, sessionCookie);
        expect(apiResponse).toHaveStatusCode(401);
      }
    );

    apiTest(
      'should invalidate access token on IdP initiated logout even if there is no Kibana session',
      async ({ apiClient, config }) => {
        const logoutRequest = await createLogoutRequest(config, { sessionIndex: idpSessionIndex });
        const logoutResponse = await apiClient.get(
          `/api/security/logout?${queryString.stringify(logoutRequest, { sort: false })}`
        );

        expect(logoutResponse).toHaveStatusCode(302);
        expect(logoutResponse.headers['set-cookie']).toBeUndefined();
        assertIdPRedirect(
          logoutResponse.headers.location,
          'https://elastic.co/slo/saml',
          'SAMLResponse'
        );

        // Elasticsearch should find and invalidate access and refresh tokens that correspond to provided
        // IdP session id (encoded in SAML LogoutRequest) even if Kibana doesn't provide them and session
        // cookie with these tokens should not allow API access.
        const apiResponse = await apiClient.get('/internal/security/me', {
          headers: { ...INTERNAL_API_HEADERS, Cookie: sessionCookie.cookieString() },
          responseType: 'json',
        });

        expect(apiResponse).toHaveStatusCode(400);
        expect(apiResponse.body).toStrictEqual({
          error: 'Bad Request',
          message: 'Both access and refresh tokens are expired.',
          statusCode: 400,
        });
      }
    );
  }
);
