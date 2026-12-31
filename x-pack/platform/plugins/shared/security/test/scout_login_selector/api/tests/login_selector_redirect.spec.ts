/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { apiTest } from '@kbn/scout';
import { expect } from '@kbn/scout/api';

import {
  HANDSHAKE_URL,
  LOGIN_SELECTOR_REDIRECT,
  startSamlHandshake,
} from '../fixtures/login_selector_helpers';

apiTest.describe('Login Selector: redirect', { tag: ['@local-stateful-classic'] }, () => {
  apiTest('should redirect user to a login selector', async ({ apiClient }) => {
    const response = await apiClient.get(HANDSHAKE_URL);

    expect(response).toHaveStatusCode(302);
    expect(response.headers['set-cookie']).toBeUndefined();
    expect(response.headers.location).toBe(LOGIN_SELECTOR_REDIRECT);
  });

  apiTest(
    'should allow access to login selector with intermediate authentication cookie',
    async ({ apiClient }) => {
      // The cookie that includes some state of the in-progress authentication, that doesn't allow
      // to fully authenticate user yet.
      const { cookie: intermediateAuthCookie } = await startSamlHandshake(
        apiClient,
        'saml1',
        'https://kibana.com/'
      );

      // When login page is accessed directly.
      const loginPageResponse = await apiClient.get('/login', {
        headers: { Cookie: intermediateAuthCookie.cookieString() },
        responseType: 'text',
      });
      expect(loginPageResponse).toHaveStatusCode(200);

      // When user tries to access any other page in Kibana.
      const response = await apiClient.get(HANDSHAKE_URL, {
        headers: { Cookie: intermediateAuthCookie.cookieString() },
      });
      expect(response).toHaveStatusCode(302);
      expect(response.headers['set-cookie']).toBeUndefined();
      expect(response.headers.location).toBe(LOGIN_SELECTOR_REDIRECT);
    }
  );

  apiTest(
    'preserves auth_provider_hint when accessing Kibana with intermediate authentication cookie',
    async ({ apiClient }) => {
      const { cookie: intermediateAuthCookie } = await startSamlHandshake(
        apiClient,
        'saml1',
        'https://kibana.com/'
      );

      // When user tries to access any other page in Kibana.
      const response = await apiClient.get(`${HANDSHAKE_URL}&auth_provider_hint=saml1`, {
        headers: { Cookie: intermediateAuthCookie.cookieString() },
      });
      expect(response).toHaveStatusCode(302);
      expect(response.headers['set-cookie']).toBeUndefined();
      expect(response.headers.location).toBe(
        '/login?next=%2Fabc%2Fxyz%2Fhandshake%3Fone%3Dtwo%2520three%26auth_provider_hint%3Dsaml1&auth_provider_hint=saml1'
      );
    }
  );
});
