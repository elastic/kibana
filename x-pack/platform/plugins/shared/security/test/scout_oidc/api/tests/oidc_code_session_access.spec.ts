/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Cookie } from 'tough-cookie';

import { expect } from '@kbn/scout/api';
import { findSessionCookie } from '@kbn/security-api-integration-helpers';

import { apiTest, INTERNAL_API_HEADERS, OIDC_LABEL } from '../fixtures';

apiTest.describe(
  `OpenID Connect authentication (${OIDC_LABEL}): API access with active session`,
  { tag: ['@local-stateful-classic'] },
  () => {
    let sessionCookie: Cookie;

    apiTest.beforeEach(async ({ oidc }) => {
      ({ cookie: sessionCookie } = await oidc.loginWithCode());
    });

    apiTest('should extend cookie on every successful non-system API call', async ({ oidc }) => {
      const apiResponseOne = await oidc.getCurrentUser(sessionCookie);

      expect(apiResponseOne).toHaveStatusCode(200);
      expect(apiResponseOne.headers['set-cookie']).toBeDefined();
      const sessionCookieOne = findSessionCookie(apiResponseOne.headers['set-cookie']);

      expect(sessionCookieOne.value).not.toBe('');
      expect(sessionCookieOne.value).not.toBe(sessionCookie.value);

      const apiResponseTwo = await oidc.getCurrentUser(sessionCookie);

      expect(apiResponseTwo).toHaveStatusCode(200);
      expect(apiResponseTwo.headers['set-cookie']).toBeDefined();
      const sessionCookieTwo = findSessionCookie(apiResponseTwo.headers['set-cookie']);

      expect(sessionCookieTwo.value).not.toBe('');
      expect(sessionCookieTwo.value).not.toBe(sessionCookieOne.value);
    });

    apiTest('should not extend cookie for system API calls', async ({ apiClient }) => {
      const systemAPIResponse = await apiClient.get('/internal/security/me', {
        headers: {
          ...INTERNAL_API_HEADERS,
          'kbn-system-request': 'true',
          Cookie: sessionCookie.cookieString(),
        },
        responseType: 'json',
      });

      expect(systemAPIResponse).toHaveStatusCode(200);
      expect(systemAPIResponse.headers['set-cookie']).toBeUndefined();
    });

    apiTest(
      'should fail and preserve session cookie if unsupported authentication schema is used',
      async ({ apiClient }) => {
        const apiResponse = await apiClient.get('/internal/security/me', {
          headers: {
            ...INTERNAL_API_HEADERS,
            Authorization: 'Basic AbCdEf',
            Cookie: sessionCookie.cookieString(),
          },
          responseType: 'json',
        });

        expect(apiResponse).toHaveStatusCode(401);
        expect(apiResponse.headers['set-cookie']).toBeUndefined();
      }
    );
  }
);
