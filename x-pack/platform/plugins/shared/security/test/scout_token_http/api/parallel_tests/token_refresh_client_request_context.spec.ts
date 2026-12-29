/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { expect } from '@kbn/scout/api';

import { apiTest } from '../../../scout/api/fixtures';
import {
  refreshConcurrently,
  refreshWithSlowRequest,
} from '../../../scout/api/fixtures/token_refresh';
import { createSessionCookie } from '../fixtures/token_helpers';

const CLIENT = 'request-context';

// One spec per client, so that the 30 s the slow requests wait run in different workers.
apiTest.describe(
  `Token authentication: token refresh in the post-authentication stage (${CLIENT} client)`,
  { tag: ['@local-stateful-classic'] },
  () => {
    apiTest(
      `expired access token should be automatically refreshed by the ${CLIENT} client`,
      async ({ apiClient, apiServices, config }) => {
        const sessionCookie = await createSessionCookie(apiClient, config);

        // Access token expiration is set to 15s for these tests. The test endpoint waits 30s after
        // authentication and then makes a request to Elasticsearch, which triggers token refresh logic.
        const { cookie: newSessionCookie } = await refreshWithSlowRequest(
          apiClient,
          sessionCookie,
          CLIENT
        );
        expect(newSessionCookie.httpOnly).toBe(true);
        expect(newSessionCookie.value).not.toBe(sessionCookie.value);

        // The new cookie with fresh pair of access and refresh tokens should work.
        expect(await apiServices.security.getCurrentUser(newSessionCookie)).toHaveStatusCode(200);
      }
    );

    apiTest(
      `expired access token should be automatically refreshed by the ${CLIENT} client even for multiple concurrent requests`,
      async ({ apiClient, config }) => {
        const sessionCookie = await createSessionCookie(apiClient, config);

        const responses = await refreshConcurrently(apiClient, sessionCookie, CLIENT);

        for (const response of responses) {
          expect(response).toHaveStatusCode(200);
        }
      }
    );
  }
);
