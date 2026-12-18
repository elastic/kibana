/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Cookie } from 'tough-cookie';

import type { ApiClientFixture, ApiClientResponse } from '@kbn/scout';

/**
 * Scout restricts internal APIs, which includes the routes the `test_endpoints` plugin registers.
 * Unlike `INTERNAL_API_HEADERS`, this does not send `kbn-xsrf`, which also marks a request as AJAX.
 */
export const INTERNAL_ORIGIN_HEADER = { 'x-elastic-internal-origin': 'kibana' } as const;

/** Headers for `internal/*` routes. The XSRF header also marks a request as AJAX. */
export const INTERNAL_API_HEADERS = { 'kbn-xsrf': 'scout', ...INTERNAL_ORIGIN_HEADER } as const;

/**
 * What a request authenticates with: a session cookie, or the headers of another scheme, such as
 * `Authorization: Bearer <token>`.
 */
export type SecurityApiCredentials = Cookie | { headers: Record<string, string> };

/** The Security API calls that the specs of every Security Scout module share. */
export interface SecurityApiService {
  /** Reads the current user (`/internal/security/me`). A request with a session cookie extends it. */
  getCurrentUser(credentials: SecurityApiCredentials): Promise<ApiClientResponse>;
  /** Reads the session (`/internal/security/session`) without extending it. */
  getSessionInfo(cookie: Cookie): Promise<ApiClientResponse>;
}

export const getSecurityApiService = (apiClient: ApiClientFixture): SecurityApiService => ({
  getCurrentUser(credentials) {
    const authHeaders =
      'headers' in credentials ? credentials.headers : { Cookie: credentials.cookieString() };

    return apiClient.get('/internal/security/me', {
      headers: { ...INTERNAL_API_HEADERS, ...authHeaders },
      responseType: 'json',
    });
  },

  getSessionInfo(cookie) {
    return apiClient.get('/internal/security/session', {
      headers: {
        ...INTERNAL_ORIGIN_HEADER,
        'kbn-system-request': 'true',
        Cookie: cookie.cookieString(),
      },
      responseType: 'json',
    });
  },
});
