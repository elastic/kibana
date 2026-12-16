/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Cookie } from 'tough-cookie';

import type { ApiClientFixture, ApiClientResponse } from '@kbn/scout';
import { expect } from '@kbn/scout/api';

/**
 * Scout restricts internal APIs, which includes the routes the `test_endpoints` plugin registers.
 * Unlike `INTERNAL_API_HEADERS`, this does not send `kbn-xsrf`, which also marks a request as AJAX.
 */
export const INTERNAL_ORIGIN_HEADER = { 'x-elastic-internal-origin': 'kibana' } as const;

/** Headers for `internal/*` routes. The XSRF header also marks a request as AJAX. */
export const INTERNAL_API_HEADERS = { 'kbn-xsrf': 'scout', ...INTERNAL_ORIGIN_HEADER } as const;

/** The Security API calls that the specs of every Security Scout module share. */
export interface SecurityApiService {
  /** Reads the current user (`/internal/security/me`). The request extends the session. */
  getCurrentUser(cookie: Cookie): Promise<ApiClientResponse>;
  /** Reads the session (`/internal/security/session`) without extending it, and returns its body. */
  getSessionInfo(cookie: Cookie): Promise<any>;
}

export const getSecurityApiService = (apiClient: ApiClientFixture): SecurityApiService => ({
  getCurrentUser(cookie) {
    return apiClient.get('/internal/security/me', {
      headers: { ...INTERNAL_API_HEADERS, Cookie: cookie.cookieString() },
      responseType: 'json',
    });
  },

  async getSessionInfo(cookie) {
    const response = await apiClient.get('/internal/security/session', {
      headers: {
        ...INTERNAL_ORIGIN_HEADER,
        'kbn-system-request': 'true',
        Cookie: cookie.cookieString(),
      },
      responseType: 'json',
    });
    expect(response).toHaveStatusCode(200);
    return response.body;
  },
});
