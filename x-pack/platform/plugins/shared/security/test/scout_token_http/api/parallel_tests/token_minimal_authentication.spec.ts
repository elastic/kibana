/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { expect } from '@kbn/scout/api';

import { apiTest } from '../../../scout/api/fixtures';
import { createSessionCookie, INTERNAL_ORIGIN_HEADER } from '../fixtures/token_helpers';

apiTest.describe(
  'Token authentication: minimal authentication',
  { tag: ['@local-stateful-classic'] },
  () => {
    apiTest('should support minimal authentication', async ({ apiClient, apiServices, config }) => {
      const sessionCookie = await createSessionCookie(apiClient, config);

      // Access the minimal and default auth endpoint with the session cookie.
      const minimalResponse = await apiClient.get('/authentication/fast/me', {
        headers: { ...INTERNAL_ORIGIN_HEADER, Cookie: sessionCookie.cookieString() },
        responseType: 'json',
      });
      expect(minimalResponse).toHaveStatusCode(200);
      const defaultResponse = await apiServices.security.getCurrentUser(sessionCookie);
      expect(defaultResponse).toHaveStatusCode(200);

      expect(minimalResponse.body.principal.username).toBe(defaultResponse.body.username);
      expect(minimalResponse.body.principal.username).toBe(config.auth.username);

      expect(minimalResponse.body.principal.authentication_provider).toStrictEqual(
        defaultResponse.body.authentication_provider
      );
      expect(minimalResponse.body.principal.authentication_provider).toStrictEqual({
        type: 'token',
        name: 'token',
      });

      // In minimal authentication mode, unlike when in default authentication mode, we don't call ES Authenticate API,
      // so we don't have `authentication_realm` information available.
      expect(Object.keys(minimalResponse.body.principal)).not.toContain('authentication_realm');
      expect(Object.keys(defaultResponse.body)).toContain('authentication_realm');
      expect(minimalResponse.headers['set-cookie']).toBeUndefined();
    });

    apiTest(
      'should support minimal authentication with `kbn-auth-full` header forcing full authentication',
      async ({ apiClient, config }) => {
        const sessionCookie = await createSessionCookie(apiClient, config);

        // Access the minimal auth endpoint with the `kbn-auth-full` header set to `true` to force
        // full authentication even on a route that otherwise supports the minimal authentication mode.
        const fullAuthResponse = await apiClient.get('/authentication/fast/me', {
          headers: {
            ...INTERNAL_ORIGIN_HEADER,
            'kbn-auth-full': 'true',
            Cookie: sessionCookie.cookieString(),
          },
          responseType: 'json',
        });

        expect(fullAuthResponse).toHaveStatusCode(200);
        expect(fullAuthResponse.body.principal.username).toBe(config.auth.username);
        expect(fullAuthResponse.body.principal.authentication_provider).toStrictEqual({
          type: 'token',
          name: 'token',
        });

        // When `kbn-auth-full` header is set, Kibana calls ES `_authenticate` API, so full user
        // information (including `authentication_realm`) should be available.
        expect(Object.keys(fullAuthResponse.body.principal)).toContain('authentication_realm');
      }
    );
  }
);
