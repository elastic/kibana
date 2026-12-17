/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { apiTest } from '@kbn/scout';
import { expect } from '@kbn/scout/api';

import {
  ANONYMOUS_USERNAME,
  createAnonymousUser,
  deleteAnonymousUser,
  getCurrentUser,
  INTERNAL_ORIGIN_HEADER,
  startAnonymousSession,
} from '../fixtures/anonymous_helpers';

apiTest.describe(
  'Anonymous authentication: minimal authentication',
  { tag: ['@local-stateful-classic'] },
  () => {
    apiTest.beforeAll(async ({ esClient }) => {
      await createAnonymousUser(esClient);
    });

    apiTest.afterAll(async ({ esClient }) => {
      await deleteAnonymousUser(esClient);
    });

    apiTest('should support minimal authentication', async ({ apiClient }) => {
      // Anonymous provider automatically authenticates when accessing a page.
      const sessionCookie = await startAnonymousSession(apiClient);

      // Access the minimal and default auth endpoint with the session cookie.
      const minimalResponse = await apiClient.get('/authentication/fast/me', {
        headers: { ...INTERNAL_ORIGIN_HEADER, Cookie: sessionCookie.cookieString() },
        responseType: 'json',
      });
      expect(minimalResponse).toHaveStatusCode(200);
      const defaultResponse = await getCurrentUser(apiClient, sessionCookie);
      expect(defaultResponse).toHaveStatusCode(200);

      expect(minimalResponse.body.principal.username).toBe(defaultResponse.body.username);
      expect(minimalResponse.body.principal.username).toBe(ANONYMOUS_USERNAME);

      expect(minimalResponse.body.principal.authentication_provider).toStrictEqual(
        defaultResponse.body.authentication_provider
      );
      expect(minimalResponse.body.principal.authentication_provider).toStrictEqual({
        type: 'anonymous',
        name: 'anonymous1',
      });

      // In minimal authentication mode, unlike when in default authentication mode, we don't call ES Authenticate API,
      // so we don't have `authentication_realm` information available.
      expect(Object.keys(minimalResponse.body.principal)).not.toContain('authentication_realm');
      expect(Object.keys(defaultResponse.body)).toContain('authentication_realm');
    });
  }
);
