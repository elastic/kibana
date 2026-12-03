/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { apiTest } from '@kbn/scout';
import { expect } from '@kbn/scout/api';
import { findSessionCookie } from '@kbn/security-api-integration-helpers';

import {
  ANONYMOUS_USERNAME,
  assertCookieIsSet,
  createAnonymousUser,
  deleteAnonymousUser,
  getCurrentUser,
  INTERNAL_API_HEADERS,
  startAnonymousSession,
} from '../fixtures/anonymous_helpers';

apiTest.describe('Anonymous authentication', { tag: ['@local-stateful-classic'] }, () => {
  apiTest.beforeAll(async ({ esClient }) => {
    await createAnonymousUser(esClient);
  });

  apiTest.afterAll(async ({ esClient }) => {
    await deleteAnonymousUser(esClient);
  });

  apiTest('should reject API requests if client is not authenticated', async ({ apiClient }) => {
    const response = await apiClient.get('/internal/security/me', {
      headers: INTERNAL_API_HEADERS,
      responseType: 'json',
    });

    expect(response).toHaveStatusCode(401);
  });

  apiTest('does not prevent basic login', async ({ apiClient, config }) => {
    const response = await apiClient.post('/internal/security/login', {
      headers: INTERNAL_API_HEADERS,
      body: {
        providerType: 'basic',
        providerName: 'basic1',
        currentURL: '/',
        params: { username: config.auth.username, password: config.auth.password },
      },
    });
    expect(response).toHaveStatusCode(200);

    const cookie = findSessionCookie(response.headers['set-cookie']);
    assertCookieIsSet(cookie);

    const userResponse = await getCurrentUser(apiClient, cookie);
    expect(userResponse).toHaveStatusCode(200);
    expect(userResponse.body.username).toBe(config.auth.username);
    expect(userResponse.body.authentication_provider).toStrictEqual({
      type: 'basic',
      name: 'basic1',
    });
    expect(userResponse.body.authentication_type).toBe('realm');
    // Do not assert on the `authentication_realm`, as the value differs for on-prem vs cloud
  });

  apiTest('should properly set cookie and authenticate user', async ({ apiClient }) => {
    const sessionCookie = await startAnonymousSession(apiClient);

    const userResponse = await getCurrentUser(apiClient, sessionCookie);

    expect(userResponse).toHaveStatusCode(200);
    expect(userResponse.body.username).toBe(ANONYMOUS_USERNAME);
    expect(userResponse.body.authentication_provider).toStrictEqual({
      type: 'anonymous',
      name: 'anonymous1',
    });
    // The anonymous provider signs in with a username and password here, so this is a realm user.
    expect(userResponse.body.authentication_type).toBe('realm');
    // Do not assert on the `authentication_realm`, as the value differs for on-prem vs cloud
  });

  apiTest(
    'should fail if `Authorization` header is present, but not valid',
    async ({ apiClient }) => {
      const unauthenticatedResponse = await apiClient.get('/security/account', {
        headers: { Authorization: 'Basic wow' },
        responseType: 'text',
      });

      expect(unauthenticatedResponse).toHaveStatusCode(401);
      expect(unauthenticatedResponse.headers['set-cookie']).toBeUndefined();
      expect(typeof unauthenticatedResponse.headers['content-security-policy']).toBe('string');
      expect(unauthenticatedResponse.body).toContain('<h1>Unauthenticated</h1>');
    }
  );
});
