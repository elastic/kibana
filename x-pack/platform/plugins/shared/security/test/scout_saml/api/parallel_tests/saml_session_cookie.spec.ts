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

import {
  assertStandardSessionCookieProps,
  getCurrentUser,
  INTERNAL_API_HEADERS,
  loginIdPInitiated,
  SAML_PROTOCOL,
} from '../fixtures/saml_helpers';

apiTest.describe(
  `SAML authentication (${SAML_PROTOCOL}): API access with active session`,
  { tag: ['@local-stateful-classic'] },
  () => {
    let sessionCookie: Cookie;

    apiTest.beforeEach(async ({ apiClient, config }) => {
      // Imitate IdP initiated login.
      ({ cookie: sessionCookie } = await loginIdPInitiated(apiClient, config));
    });

    apiTest(
      'should extend cookie on every successful non-system API call',
      async ({ apiClient, config }) => {
        const apiResponseOne = await getCurrentUser(apiClient, sessionCookie);

        expect(apiResponseOne).toHaveStatusCode(200);
        expect(apiResponseOne.headers['set-cookie']).toBeDefined();
        const sessionCookieOne = findSessionCookie(apiResponseOne.headers['set-cookie']);

        expect(sessionCookieOne.value).not.toBe('');
        expect(sessionCookieOne.value).not.toBe(sessionCookie.value);
        assertStandardSessionCookieProps(sessionCookieOne, config);

        const apiResponseTwo = await getCurrentUser(apiClient, sessionCookie);

        expect(apiResponseTwo).toHaveStatusCode(200);
        expect(apiResponseTwo.headers['set-cookie']).toBeDefined();
        const sessionCookieTwo = findSessionCookie(apiResponseTwo.headers['set-cookie']);

        expect(sessionCookieTwo.value).not.toBe('');
        expect(sessionCookieTwo.value).not.toBe(sessionCookieOne.value);
        assertStandardSessionCookieProps(sessionCookieTwo, config);
      }
    );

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
