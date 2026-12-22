/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Cookie } from 'tough-cookie';

import { apiTest } from '@kbn/scout';
import { expect } from '@kbn/scout/api';

import {
  createAnonymousUser,
  deleteAnonymousUser,
  getCurrentUser,
  INTERNAL_API_HEADERS,
  startAnonymousSession,
} from '../fixtures/anonymous_helpers';

apiTest.describe(
  'Anonymous authentication: API access with active session',
  { tag: ['@local-stateful-classic'] },
  () => {
    let sessionCookie: Cookie;

    apiTest.beforeAll(async ({ esClient }) => {
      await createAnonymousUser(esClient);
    });

    apiTest.beforeEach(async ({ apiClient }) => {
      sessionCookie = await startAnonymousSession(apiClient);
    });

    apiTest.afterAll(async ({ esClient }) => {
      await deleteAnonymousUser(esClient);
    });

    apiTest(
      'should not extend cookie for system AND non-system API calls',
      async ({ apiClient }) => {
        const apiResponseOne = await getCurrentUser(apiClient, sessionCookie);

        expect(apiResponseOne).toHaveStatusCode(200);
        expect(apiResponseOne.headers['set-cookie']).toBeUndefined();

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
      }
    );

    apiTest(
      'should fail and preserve session cookie if unsupported authentication schema is used',
      async ({ apiClient }) => {
        const apiResponse = await apiClient.get('/internal/security/me', {
          headers: {
            ...INTERNAL_API_HEADERS,
            Authorization: 'Basic ZHVtbXlfaGFja2VyOnBhc3M=',
            Cookie: sessionCookie.cookieString(),
          },
          responseType: 'json',
        });

        expect(apiResponse).toHaveStatusCode(401);
        expect(apiResponse.body.statusCode).toBe(401);
        expect(apiResponse.body.error).toBe('Unauthorized');
        expect(apiResponse.body.message).toContain(
          'unable to authenticate user [dummy_hacker] for REST request [/_security/_authenticate]'
        );
        expect(apiResponse.headers['set-cookie']).toBeUndefined();
      }
    );
  }
);
