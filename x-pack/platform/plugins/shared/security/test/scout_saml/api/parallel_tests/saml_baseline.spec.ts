/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { apiTest } from '@kbn/scout';
import { expect } from '@kbn/scout/api';
import { findSessionCookie } from '@kbn/security-api-integration-helpers';

import {
  assertRunsOverTitledProtocol,
  getCurrentUser,
  INTERNAL_API_HEADERS,
  SAML_PROTOCOL,
} from '../fixtures/saml_helpers';

apiTest.describe(
  `SAML authentication (${SAML_PROTOCOL})`,
  { tag: ['@local-stateful-classic'] },
  () => {
    apiTest('should reject API requests if client is not authenticated', async ({ apiClient }) => {
      const response = await apiClient.get('/internal/security/me', {
        headers: INTERNAL_API_HEADERS,
        responseType: 'json',
      });

      expect(response).toHaveStatusCode(401);
      expect(response.body).toStrictEqual({
        statusCode: 401,
        error: 'Unauthorized',
        message: 'Unauthorized',
      });
    });

    apiTest(
      'should reach Kibana over the protocol that the test titles name',
      async ({ apiClient, config }) => {
        const response = await apiClient.get('/internal/security/me', {
          headers: INTERNAL_API_HEADERS,
        });

        expect(response).toHaveStatusCode(401);
        assertRunsOverTitledProtocol(config);
      }
    );

    apiTest('does not prevent basic login', async ({ apiClient, config }) => {
      const loginResponse = await apiClient.post('/internal/security/login', {
        headers: INTERNAL_API_HEADERS,
        body: {
          providerType: 'basic',
          providerName: 'basic',
          currentURL: '/',
          params: { username: config.auth.username, password: config.auth.password },
        },
      });
      expect(loginResponse).toHaveStatusCode(200);

      const userResponse = await getCurrentUser(
        apiClient,
        findSessionCookie(loginResponse.headers['set-cookie'])
      );
      expect(userResponse).toHaveStatusCode(200);
      expect(userResponse.body.username).toBe(config.auth.username);
      expect(userResponse.body.authentication_provider).toStrictEqual({
        type: 'basic',
        name: 'basic',
      });
      expect(userResponse.body.authentication_type).toBe('realm');
      // Do not assert on the `authentication_realm`, as the value differs for on-prem vs cloud
    });
  }
);
