/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { apiTest } from '@kbn/scout';
import { expect } from '@kbn/scout/api';
import { findSessionCookie } from '@kbn/security-api-integration-helpers';

// The `anonymous_authc` server config set has Elasticsearch serve anonymous access (the deprecated
// `elasticsearch_anonymous_user` credentials). The `anonymous_credentials` set covers the rest of the
// anonymous provider with a username and password, and this smoke test is the one login flow whose result
// differs between the two modes: the authentication type is `anonymous` instead of `realm`.
// `anonymous_es_capabilities.spec.ts` covers the capabilities route in this mode.
apiTest.describe(
  'Anonymous authentication with Elasticsearch anonymous access',
  { tag: ['@local-stateful-classic'] },
  () => {
    apiTest('should properly set cookie and authenticate user', async ({ apiClient }) => {
      const response = await apiClient.get('/security/account');
      expect(response).toHaveStatusCode(200);

      const sessionCookie = findSessionCookie(response.headers['set-cookie']);
      expect(sessionCookie.value).not.toBe('');
      expect(sessionCookie.key).toBe('sid');
      expect(sessionCookie.path).toBe('/');
      expect(sessionCookie.httpOnly).toBe(true);
      expect(sessionCookie.maxAge).toBeNull();

      const userResponse = await apiClient.get('/internal/security/me', {
        headers: {
          'kbn-xsrf': 'scout',
          'x-elastic-internal-origin': 'kibana',
          Cookie: sessionCookie.cookieString(),
        },
        responseType: 'json',
      });

      expect(userResponse).toHaveStatusCode(200);
      expect(userResponse.body.username).toBe('anonymous_user');
      expect(userResponse.body.authentication_provider).toStrictEqual({
        type: 'anonymous',
        name: 'anonymous1',
      });
      expect(userResponse.body.authentication_type).toBe('anonymous');
      // Do not assert on the `authentication_realm`, as the value differs for on-prem vs cloud
    });
  }
);
