/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { expect } from '@kbn/scout/api';

import { apiTest } from '../../../scout/api/fixtures';
import { createSessionCookie, findSessionCookie } from '../fixtures/token_helpers';

apiTest.describe('Token authentication: logout', { tag: ['@local-stateful-classic'] }, () => {
  apiTest('redirects to login', async ({ apiClient, config }) => {
    const cookie = await createSessionCookie(apiClient, config);

    const response = await apiClient.get('/api/security/logout', {
      headers: { Cookie: cookie.cookieString() },
    });

    expect(response).toHaveStatusCode(302);
    expect(response.headers.location).toBe('/login?msg=LOGGED_OUT');
  });

  apiTest('unsets the session cookie', async ({ apiClient, config }) => {
    const cookie = await createSessionCookie(apiClient, config);

    const response = await apiClient.get('/api/security/logout', {
      headers: { Cookie: cookie.cookieString() },
    });

    const newCookie = findSessionCookie(response.headers['set-cookie']);
    expect(newCookie).toBeDefined();
    expect(newCookie?.value).toBe('');
  });

  apiTest(
    'invalidates the session cookie in case it is replayed',
    async ({ apiClient, apiServices, config }) => {
      const cookie = await createSessionCookie(apiClient, config);

      // destroy it
      await apiClient.get('/api/security/logout', { headers: { Cookie: cookie.cookieString() } });

      // verify that the cookie no longer works
      const response = await apiServices.security.getCurrentUser(cookie);
      expect(response).toHaveStatusCode(401);
    }
  );
});
