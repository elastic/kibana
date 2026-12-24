/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { Agent, fetch } from 'undici';

import { MOCK_IDP_UIAM_ORG_ADMIN_API_KEY, MOCK_IDP_UIAM_SERVICE_URL } from '@kbn/mock-idp-utils';
import type { ApiClientFixture } from '@kbn/scout';
import { apiTest, tags } from '@kbn/scout';
import { expect } from '@kbn/scout/api';

import { ES_CLIENT_AUTHENTICATION_HEADER } from '../../../../common/constants';
import { COMMON_UNSAFE_HEADERS } from '../fixtures';

const UIAM_AUTHENTICATE_URL = `${MOCK_IDP_UIAM_SERVICE_URL}/uiam/api/v1/authentication/_authenticate`;

// Presents no client certificate, so the only second factor UIAM can accept is the one in the
// headers under test.
const anonymousAgent = new Agent({ connect: { rejectUnauthorized: false } });

const authenticateAtUiam = (headers: Record<string, string>) =>
  fetch(UIAM_AUTHENTICATE_URL, {
    method: 'POST',
    headers: { 'User-Agent': 'Kibana-Scout/1.0 (IntegrationTest; Security)', ...headers },
    dispatcher: anonymousAgent,
  });

interface UiamAuthenticateResponse {
  type: string;
  credentials: { type: string; internal: boolean };
}

// These tests cannot be run on MKI because they talk to UIAM directly.
apiTest.describe(
  '[NON-MKI] UIAM ephemeral token headers through Core',
  { tag: tags.serverless.all },
  () => {
    const getEphemeralTokenHeaders = async (
      apiClient: ApiClientFixture,
      credentials: Record<string, string>
    ) => {
      const response = await apiClient.post('test_endpoints/uiam/ephemeral_token_headers', {
        headers: { ...COMMON_UNSAFE_HEADERS, ...credentials },
        responseType: 'json',
      });
      expect(response).toHaveStatusCode(200);

      const {
        authorization,
        [ES_CLIENT_AUTHENTICATION_HEADER]: clientAuthentication,
        ...otherHeaders
      } = response.body as Record<string, string>;
      expect(authorization).toMatch(/^Bearer essu_/);
      expect(clientAuthentication).toMatch(/^Assertion /);
      expect(otherHeaders).toStrictEqual({});

      return { authorization, clientAuthentication };
    };

    apiTest(
      'returns headers UIAM accepts for the token of a session',
      async ({ apiClient, samlAuth }) => {
        const { authorization, clientAuthentication } = await getEphemeralTokenHeaders(
          apiClient,
          await samlAuth.session.getApiCredentialsForRole('viewer')
        );

        const response = await authenticateAtUiam({
          Authorization: authorization,
          [ES_CLIENT_AUTHENTICATION_HEADER]: clientAuthentication,
        });
        expect(response.status).toBe(200);

        const body = (await response.json()) as UiamAuthenticateResponse;
        expect(body.type).toBe('user');
        expect(body.credentials.type).toBe('token');
        expect(body.credentials.internal).toBe(true);
      }
    );

    apiTest('returns headers UIAM accepts for a UIAM API key', async ({ apiClient }) => {
      const { authorization, clientAuthentication } = await getEphemeralTokenHeaders(apiClient, {
        Authorization: `ApiKey ${MOCK_IDP_UIAM_ORG_ADMIN_API_KEY}`,
      });

      const response = await authenticateAtUiam({
        Authorization: authorization,
        [ES_CLIENT_AUTHENTICATION_HEADER]: clientAuthentication,
      });
      expect(response.status).toBe(200);

      const body = (await response.json()) as UiamAuthenticateResponse;
      expect(body.type).toBe('api-key');
      expect(body.credentials.type).toBe('token');
      expect(body.credentials.internal).toBe(true);
    });

    apiTest('returns a new token on every call', async ({ apiClient }) => {
      const credentials = { Authorization: `ApiKey ${MOCK_IDP_UIAM_ORG_ADMIN_API_KEY}` };
      const first = await getEphemeralTokenHeaders(apiClient, credentials);
      const second = await getEphemeralTokenHeaders(apiClient, credentials);

      expect(second.authorization).not.toBe(first.authorization);
      expect(second.clientAuthentication).not.toBe(first.clientAuthentication);
    });

    apiTest(
      'returns a token UIAM rejects without its client authentication',
      async ({ apiClient }) => {
        const { authorization } = await getEphemeralTokenHeaders(apiClient, {
          Authorization: `ApiKey ${MOCK_IDP_UIAM_ORG_ADMIN_API_KEY}`,
        });

        expect((await authenticateAtUiam({ Authorization: authorization })).status).toBe(401);
      }
    );

    apiTest(
      'returns client authentication UIAM rejects for another token',
      async ({ apiClient }) => {
        const credentials = { Authorization: `ApiKey ${MOCK_IDP_UIAM_ORG_ADMIN_API_KEY}` };
        const first = await getEphemeralTokenHeaders(apiClient, credentials);
        const second = await getEphemeralTokenHeaders(apiClient, credentials);

        const response = await authenticateAtUiam({
          Authorization: first.authorization,
          [ES_CLIENT_AUTHENTICATION_HEADER]: second.clientAuthentication,
        });
        expect(response.status).toBe(401);
      }
    );
  }
);
