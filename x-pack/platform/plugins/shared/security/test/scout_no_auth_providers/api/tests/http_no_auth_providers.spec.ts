/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { apiTest } from '@kbn/scout';
import { expect } from '@kbn/scout/api';

const INTERNAL_API_HEADERS = {
  'kbn-xsrf': 'scout',
  'x-elastic-internal-origin': 'kibana',
} as const;

// The server config set has no enabled authentication provider and lists `basic` in
// `xpack.security.authc.http.schemes`, so the `__http__` provider is what serves `Authorization: Basic`
// requests.
apiTest.describe(
  'HTTP authentication without providers',
  { tag: ['@local-stateful-classic'] },
  () => {
    apiTest('fail request without authorization request header', async ({ apiClient }) => {
      const response = await apiClient.get('/internal/security/me', {
        headers: INTERNAL_API_HEADERS,
        responseType: 'json',
      });

      expect(response).toHaveStatusCode(401);
    });

    apiTest('accept request with authorization request header', async ({ apiClient, config }) => {
      const credentials = Buffer.from(`${config.auth.username}:${config.auth.password}`).toString(
        'base64'
      );

      const response = await apiClient.get('/internal/security/me', {
        headers: { ...INTERNAL_API_HEADERS, Authorization: `Basic ${credentials}` },
        responseType: 'json',
      });

      expect(response).toHaveStatusCode(200);
      expect(response.body.username).toBe(config.auth.username);
      expect(response.body.authentication_provider).toStrictEqual({
        type: 'http',
        name: '__http__',
      });
      expect(response.body.authentication_type).toBe('realm');

      // Make sure we don't automatically create a session
      expect(response.headers['set-cookie']).toBeUndefined();
    });
  }
);
