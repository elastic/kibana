/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { setTimeout as setTimeoutAsync } from 'timers/promises';
import type { Cookie } from 'tough-cookie';

import { expect } from '@kbn/scout/api';

import { apiTest } from '../../../scout/api/fixtures';
import { createSessionCookie, requireSessionCookie } from '../fixtures/token_helpers';

const expectNewSessionCookie = (originalCookie: Cookie, newCookie: Cookie) => {
  expect(newCookie.httpOnly).toBe(true);
  expect(newCookie.value).not.toBe(originalCookie.value);
};

apiTest.describe(
  'Token authentication: API access with expired access token',
  { tag: ['@local-stateful-classic'] },
  () => {
    apiTest(
      'expired access token should be automatically refreshed',
      async ({ apiClient, apiServices, config }) => {
        const originalCookie = await createSessionCookie(apiClient, config);

        // Access token expiration is set to 15s for these tests.
        // Let's wait for 20s to make sure token expires.
        await setTimeoutAsync(20000);

        // This api call should succeed and automatically refresh token. Returned cookie will contain
        // the new access and refresh token pair.
        const firstResponse = await apiServices.security.getCurrentUser(originalCookie);
        expect(firstResponse).toHaveStatusCode(200);

        const firstNewCookie = requireSessionCookie(firstResponse.headers['set-cookie']);
        expectNewSessionCookie(originalCookie, firstNewCookie);

        // Request with old cookie should return another valid cookie we can use to authenticate requests
        // if it happens within 60 seconds of the refresh token being used
        const secondResponse = await apiServices.security.getCurrentUser(originalCookie);
        expect(secondResponse).toHaveStatusCode(200);

        const secondNewCookie = requireSessionCookie(secondResponse.headers['set-cookie']);
        expectNewSessionCookie(originalCookie, secondNewCookie);
        expect(secondNewCookie.value).not.toBe(firstNewCookie.value);

        // The first new cookie should authenticate a subsequent request
        expect(await apiServices.security.getCurrentUser(firstNewCookie)).toHaveStatusCode(200);

        // The second new cookie should authenticate a subsequent request
        expect(await apiServices.security.getCurrentUser(secondNewCookie)).toHaveStatusCode(200);
      }
    );
  }
);
