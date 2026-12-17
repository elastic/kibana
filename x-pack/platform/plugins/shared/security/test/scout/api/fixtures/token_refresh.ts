/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Cookie } from 'tough-cookie';

import type { ApiClientFixture } from '@kbn/scout';
import { expect } from '@kbn/scout/api';
import { findSessionCookie } from '@kbn/security-api-integration-helpers';

/**
 * The clients that the `test_endpoints` plugin's `slow/me` route can use to call Elasticsearch after
 * authentication, each through a different Kibana token refresh code path.
 */
export const SLOW_REFRESH_CLIENTS = ['start-contract', 'request-context', 'custom'] as const;
export type SlowRefreshClient = (typeof SLOW_REFRESH_CLIENTS)[number];

const SLOW_ME_HEADERS = { 'kbn-xsrf': 'scout', 'x-elastic-internal-origin': 'kibana' } as const;

/**
 * Posts to `slow/me` with a session whose access token expires while the route waits. The route
 * waits 30 s after authentication and then calls Elasticsearch, which triggers the token refresh.
 * Returns the response and the refreshed session cookie.
 */
export async function refreshWithSlowRequest(
  apiClient: ApiClientFixture,
  sessionCookie: Cookie,
  client: SlowRefreshClient
) {
  const response = await apiClient.post('/authentication/slow/me', {
    headers: { ...SLOW_ME_HEADERS, Cookie: sessionCookie.cookieString() },
    body: { duration: '30s', client },
  });
  expect(response).toHaveStatusCode(200);

  return { response, cookie: findSessionCookie(response.headers['set-cookie']) };
}

/** Sends 5 concurrent `slow/me` requests that all try to refresh the same expired access token. */
export async function refreshConcurrently(
  apiClient: ApiClientFixture,
  sessionCookie: Cookie,
  client: SlowRefreshClient
) {
  return Promise.all(
    Array.from({ length: 5 }).map((_, index) =>
      apiClient.post(`/authentication/slow/me?a=${index}`, {
        headers: { ...SLOW_ME_HEADERS, Cookie: sessionCookie.cookieString() },
        body: { duration: '30s', client },
      })
    )
  );
}
