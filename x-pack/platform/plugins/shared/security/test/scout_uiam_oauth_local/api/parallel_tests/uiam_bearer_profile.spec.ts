/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { randomInt } from 'node:crypto';
import { parse as parseCookie } from 'tough-cookie';
import { Agent, fetch } from 'undici';

import {
  deriveInternalCallerAttestation,
  deriveUiamAttestationKey,
  ES_CLIENT_AUTHENTICATION_HEADER,
  HTTPAuthorizationHeader,
  UIAM_INTERNAL_CALLER_ATTESTATION_HEADER,
} from '@kbn/core-security-server';
import {
  createSAMLResponse,
  createUiamOAuthAccessToken,
  MOCK_IDP_ATTRIBUTE_UIAM_ACCESS_TOKEN,
  MOCK_IDP_GATEWAY_SHARED_SECRET,
  MOCK_IDP_UIAM_KIBANA_ENCRYPTION_KEY,
  MOCK_IDP_UIAM_SERVICE_URL,
  MOCK_IDP_UIAM_SHARED_SECRET,
} from '@kbn/mock-idp-utils';
import { type ApiClientFixture, apiTest, tags } from '@kbn/scout';
import { expect } from '@kbn/scout/api';
import { timeoutSignal } from '@kbn/std';
import { lazySchema, z } from '@kbn/zod';

import { COMMON_HEADERS, COMMON_UNSAFE_HEADERS } from '../fixtures';
import { MCP_ENDPOINT } from '../fixtures/oauth_providers';

const OAUTH_PROFILE_PATH = 'internal/test_endpoints/self_client/oauth_current_profile';
const CURRENT_PROFILE_PATH = 'internal/test_endpoints/self_client/current_profile';
const USER_AGENT = 'Kibana-Scout/1.0 (IntegrationTest; Security)';

const grantedKeySchema = lazySchema(() => z.object({ id: z.string(), key: z.string() }));
const tokenResponseSchema = lazySchema(() => z.object({ token: z.string().min(1) }));

interface CurrentProfileResponse {
  profileId: string | null;
  profileUid: string | null;
}

interface SecurityMeResponse {
  profile_uid?: string;
}

/**
 * Generates a unique 16-digit numeric Elastic Cloud user ID strictly below `Number.MAX_SAFE_INTEGER`
 * so UIAM's JSON numeric `user_id` round-trips without precision loss and no pre-existing
 * Elasticsearch profile document exists on fresh or repeated runs.
 */
const createUniqueNumericUserId = () =>
  String(1_000_000_000_000_000 + (Date.now() % 10_000_000_000) * 100_000 + randomInt(100_000));

const extractAttributeValue = (xmlDocument: string, attributeName: string): string => {
  const [, attributeValue] =
    xmlDocument.match(
      new RegExp(
        `Name="${attributeName}"[\\s\\S]*?<saml:AttributeValue[^>]*>([\\s\\S]*?)<\\/saml:AttributeValue>`
      )
    ) ?? [];
  if (!attributeValue) {
    throw new Error(`Attribute ${attributeName} was not found in SAML response.`);
  }
  return attributeValue.trim();
};

const loginViaSaml = async (
  apiClient: ApiClientFixture,
  {
    username,
    organizationId,
    projectType,
  }: { username: string; organizationId: string; projectType: string }
): Promise<{ cookie: string; accessToken: string }> => {
  const samlResponse = await createSAMLResponse({
    username,
    email: `scout-bearer-profile-${username}@elastic.co`,
    roles: ['admin'],
    serverless: {
      uiamEnabled: true,
      organizationId,
      projectType,
    },
  });

  const decodedSamlResponse = Buffer.from(samlResponse, 'base64').toString('utf-8');
  const callbackResponse = await apiClient.post('api/security/saml/callback', {
    body: `SAMLResponse=${encodeURIComponent(samlResponse)}`,
  });
  const setCookieHeader = callbackResponse.headers['set-cookie']?.[0];
  const sessionCookie = setCookieHeader ? parseCookie(setCookieHeader) : undefined;
  if (!sessionCookie) {
    throw new Error('The SAML login did not set a session cookie.');
  }

  return {
    cookie: sessionCookie.cookieString(),
    accessToken: extractAttributeValue(decodedSamlResponse, MOCK_IDP_ATTRIBUTE_UIAM_ACCESS_TOKEN),
  };
};

const getSessionProfileUid = async (
  apiClient: ApiClientFixture,
  cookie: string
): Promise<string> => {
  const meResponse = await apiClient.get<SecurityMeResponse>('internal/security/me', {
    headers: { ...COMMON_HEADERS, Cookie: cookie },
    responseType: 'json',
  });
  expect(meResponse).toHaveStatusCode(200);
  const sessionProfileUid = meResponse.body.profile_uid;
  expect(typeof sessionProfileUid).toBe('string');
  if (typeof sessionProfileUid !== 'string' || !sessionProfileUid.startsWith('u_')) {
    throw new Error(`Expected a Cloud profile UID starting with "u_", got: ${sessionProfileUid}`);
  }
  return sessionProfileUid;
};

const exchangeOAuthForEphemeralToken = async (
  oauthAccessToken: string,
  audience: string
): Promise<string> => {
  const url = new URL('/uiam/api/v1/authentication/_authenticate', MOCK_IDP_UIAM_SERVICE_URL);
  url.searchParams.set('include_token', 'true');
  url.searchParams.set('audience', audience);

  const dispatcher = new Agent({ connect: { rejectUnauthorized: false } });
  try {
    const deadline = timeoutSignal(30_000);
    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${oauthAccessToken}`,
          'User-Agent': USER_AGENT,
        },
        dispatcher,
        signal: deadline,
      });

      const body: unknown = await response.json();
      if (!response.ok) {
        throw new Error(
          `Failed to exchange OAuth token for ephemeral token: ${response.status} ${JSON.stringify(body)}`
        );
      }
      return tokenResponseSchema.parse(body).token;
    } finally {
      deadline.dispose();
    }
  } finally {
    await dispatcher.close();
  }
};

const grantUiamApiKey = async (accessToken: string) => {
  const dispatcher = new Agent({ connect: { rejectUnauthorized: false } });
  try {
    const deadline = timeoutSignal(30_000);
    try {
      const response = await fetch(`${MOCK_IDP_UIAM_SERVICE_URL}/uiam/api/v1/api-keys/_grant`, {
        method: 'POST',
        headers: {
          'User-Agent': USER_AGENT,
          'Content-Type': 'application/json',
          [ES_CLIENT_AUTHENTICATION_HEADER]: MOCK_IDP_UIAM_SHARED_SECRET,
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({
          description: 'scout bearer profile parity test key',
          internal: true,
          role_assignments: { limit: { access: ['application'], resource: ['project'] } },
        }),
        dispatcher,
        signal: deadline,
      });

      const body: unknown = await response.json();
      if (!response.ok) {
        throw new Error(
          `Failed to grant a UIAM API key: ${response.status} ${JSON.stringify(body)}`
        );
      }
      return grantedKeySchema.parse(body);
    } finally {
      deadline.dispose();
    }
  } finally {
    await dispatcher.close();
  }
};

const invalidateKey = async (apiClient: ApiClientFixture, key: { id: string; key: string }) => {
  const response = await apiClient.post('test_endpoints/uiam/api_keys/_invalidate', {
    headers: { ...COMMON_UNSAFE_HEADERS },
    responseType: 'json',
    body: { id: key.id, authcScheme: 'ApiKey', credential: key.key },
  });
  expect(response).toHaveStatusCode(200);
};

apiTest.describe(
  '[NON-MKI] User profile resolution for UIAM Bearer requests',
  { tag: [...tags.serverless.security.complete] },
  () => {
    let organizationId: string;
    let projectType: string;
    let oauthAudience: string;

    apiTest.beforeAll(async ({ kbnUrl, config }) => {
      if (!config.organizationId || !config.projectType) {
        throw new Error('The UIAM organization and project type are not configured.');
      }

      organizationId = config.organizationId;
      projectType = config.projectType;
      oauthAudience = `${new URL(kbnUrl.get()).origin}/${MCP_ENDPOINT}`;
    });

    apiTest(
      'resolves a derived profile ID for a UIAM OAuth Bearer user before login and the full profile after login',
      async ({ apiClient }) => {
        const freshUserId = createUniqueNumericUserId();
        const oauthAccessToken = await createUiamOAuthAccessToken({
          username: freshUserId,
          organizationId,
          projectType,
          roles: ['admin'],
          email: `scout-bearer-profile-${freshUserId}@elastic.co`,
          audience: oauthAudience,
        });

        const beforeLoginResponse = await apiClient.get<CurrentProfileResponse>(
          OAUTH_PROFILE_PATH,
          {
            headers: {
              ...COMMON_HEADERS,
              Authorization: `Bearer ${oauthAccessToken}`,
            },
            responseType: 'json',
          }
        );

        expect(beforeLoginResponse).toHaveStatusCode(200);
        const derivedProfileIdBeforeLogin = beforeLoginResponse.body.profileId;
        expect(typeof derivedProfileIdBeforeLogin).toBe('string');
        expect(derivedProfileIdBeforeLogin).toMatch(/^u_/);
        expect(beforeLoginResponse.body.profileUid).toBeNull();

        const { cookie } = await loginViaSaml(apiClient, {
          username: freshUserId,
          organizationId,
          projectType,
        });
        const sessionProfileUid = await getSessionProfileUid(apiClient, cookie);
        expect(derivedProfileIdBeforeLogin).toBe(sessionProfileUid);

        const afterLoginResponse = await apiClient.get<CurrentProfileResponse>(OAUTH_PROFILE_PATH, {
          headers: {
            ...COMMON_HEADERS,
            Authorization: `Bearer ${oauthAccessToken}`,
          },
          responseType: 'json',
        });

        expect(afterLoginResponse).toHaveStatusCode(200);
        expect(afterLoginResponse.body).toStrictEqual({
          profileId: sessionProfileUid,
          profileUid: sessionProfileUid,
        });
      }
    );

    apiTest(
      'resolves the same profile across session, UIAM API key, OAuth Bearer, and direct UIAM Bearer',
      async ({ apiClient }) => {
        const userId = createUniqueNumericUserId();
        const { cookie, accessToken: samlAccessToken } = await loginViaSaml(apiClient, {
          username: userId,
          organizationId,
          projectType,
        });

        const sessionProfileUid = await getSessionProfileUid(apiClient, cookie);
        const expectedProfile: CurrentProfileResponse = {
          profileId: sessionProfileUid,
          profileUid: sessionProfileUid,
        };

        const grantedKey = await grantUiamApiKey(samlAccessToken);
        try {
          const apiKeyCredential = new HTTPAuthorizationHeader('ApiKey', grantedKey.key);
          const apiKeyResponse = await apiClient.get<CurrentProfileResponse>(CURRENT_PROFILE_PATH, {
            headers: {
              ...COMMON_HEADERS,
              Authorization: apiKeyCredential.toString(),
              [UIAM_INTERNAL_CALLER_ATTESTATION_HEADER]: deriveInternalCallerAttestation(
                deriveUiamAttestationKey(MOCK_IDP_UIAM_KIBANA_ENCRYPTION_KEY),
                apiKeyCredential
              ),
            },
            responseType: 'json',
          });
          expect(apiKeyResponse).toHaveStatusCode(200);
          expect(apiKeyResponse.body).toStrictEqual(expectedProfile);
        } finally {
          await invalidateKey(apiClient, grantedKey);
        }

        const oauthAccessToken = await createUiamOAuthAccessToken({
          username: userId,
          organizationId,
          projectType,
          roles: ['admin'],
          email: `scout-bearer-profile-${userId}@elastic.co`,
          audience: oauthAudience,
        });
        const oauthResponse = await apiClient.get<CurrentProfileResponse>(OAUTH_PROFILE_PATH, {
          headers: {
            ...COMMON_HEADERS,
            Authorization: `Bearer ${oauthAccessToken}`,
          },
          responseType: 'json',
        });
        expect(oauthResponse).toHaveStatusCode(200);
        expect(oauthResponse.body).toStrictEqual(expectedProfile);

        const ephemeralToken = await exchangeOAuthForEphemeralToken(
          oauthAccessToken,
          oauthAudience
        );
        const ephemeralBearerResponse = await apiClient.get<CurrentProfileResponse>(
          CURRENT_PROFILE_PATH,
          {
            headers: {
              ...COMMON_HEADERS,
              Authorization: `Bearer ${ephemeralToken}`,
              [ES_CLIENT_AUTHENTICATION_HEADER]: MOCK_IDP_GATEWAY_SHARED_SECRET,
            },
            responseType: 'json',
          }
        );
        expect(ephemeralBearerResponse).toHaveStatusCode(200);
        expect(ephemeralBearerResponse.body).toStrictEqual(expectedProfile);

        const samlBearerResponse = await apiClient.get<CurrentProfileResponse>(
          CURRENT_PROFILE_PATH,
          {
            headers: {
              ...COMMON_HEADERS,
              Authorization: `Bearer ${samlAccessToken}`,
              [ES_CLIENT_AUTHENTICATION_HEADER]: MOCK_IDP_UIAM_SHARED_SECRET,
            },
            responseType: 'json',
          }
        );
        expect(samlBearerResponse).toHaveStatusCode(200);
        expect(samlBearerResponse.body).toStrictEqual(expectedProfile);
      }
    );
  }
);
