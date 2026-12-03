/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  deriveInternalCallerAttestation,
  HTTPAuthorizationHeader,
  UIAM_INTERNAL_CALLER_ATTESTATION_HEADER,
} from '@kbn/core-security-server';
import {
  createSAMLResponse,
  MOCK_IDP_ATTRIBUTE_UIAM_ACCESS_TOKEN,
  MOCK_IDP_UIAM_SHARED_SECRET,
} from '@kbn/mock-idp-utils';
import { apiTest, tags } from '@kbn/scout';
import type { ApiClientFixture, CookieHeader, ScoutTestConfig } from '@kbn/scout';
import { expect } from '@kbn/scout/api';

import { COMMON_HEADERS } from '../../../scout/api/fixtures/constants';

// Registered by the security `test_endpoints` plugin (`server/background_profile.ts`): a rule type
// that fires on every run, and a connector that records the profile ID Actions resolves for it.
const PROFILE_RULE_TYPE = 'test.securityTestEndpoints.profile';
const PROFILE_CONNECTOR_TYPE = 'test.security-profile-recorder';
const PROFILE_FEATURE_ID = 'securityTestEndpointsProfile';

const RULE_RUN_TIMEOUT_MS = 90_000;
const TEST_TIMEOUT_MS = 180_000;

/** Logs a user in through the Mock IdP and returns the UIAM access token of the session. */
const getUserAccessToken = async ({
  organizationId,
  projectType,
}: Pick<ScoutTestConfig, 'organizationId' | 'projectType'>): Promise<string> => {
  if (!organizationId || !projectType) {
    throw new Error('The UIAM local stack needs an organization id and a project type');
  }

  const samlResponse = await createSAMLResponse({
    username: '1234567890',
    email: 'elastic_admin@elastic.co',
    roles: ['admin'],
    serverless: { uiamEnabled: true, organizationId, projectType },
  });
  const [, accessToken] =
    Buffer.from(samlResponse, 'base64')
      .toString('utf-8')
      .match(
        new RegExp(
          `Name="${MOCK_IDP_ATTRIBUTE_UIAM_ACCESS_TOKEN}"[\\s\\S]*?<saml:AttributeValue[^>]*>([\\s\\S]*?)<\\/saml:AttributeValue>`
        )
      ) ?? [];
  if (!accessToken) {
    throw new Error('The SAML response has no UIAM access token');
  }
  return accessToken.trim();
};

/** Headers that authenticate a real request with an internal key, as Kibana's loopback callers do. */
const internalKeyHeaders = (apiKey: string): Record<string, string> => {
  const credential = new HTTPAuthorizationHeader('ApiKey', apiKey);
  return {
    Authorization: credential.toString(),
    [UIAM_INTERNAL_CALLER_ATTESTATION_HEADER]: deriveInternalCallerAttestation(
      MOCK_IDP_UIAM_SHARED_SECRET,
      credential
    ),
  };
};

/** The profile ID a request authenticated by the key resolves to. */
const getKeyProfileId = async (apiClient: ApiClientFixture, apiKey: string): Promise<string> => {
  const response = await apiClient.post('test_endpoints/self_client/fake_request_profile', {
    headers: COMMON_HEADERS,
    responseType: 'json',
    body: { apiKey },
  });
  expect(response).toHaveStatusCode(200);
  const { profileId }: { profileId: unknown } = response.body.inProcess;
  if (typeof profileId !== 'string') {
    throw new Error('The key resolves to no profile ID');
  }
  return profileId;
};

// These tests cannot be run on MKI because they rely on the Mock IdP UIAM setup.
apiTest.describe(
  '[NON-MKI] Profile ID of rule actions',
  { tag: tags.serverless.observability.complete },
  () => {
    let cookieHeader: CookieHeader;
    let sessionProfileId: string;
    let sourceKey: { id: string; apiKey: string };
    let sourceKeyProfileId: string;
    const ruleIds: string[] = [];
    const connectorIds: string[] = [];

    /** Creates a rule with a recorder action and returns the profile ID its action resolved. */
    const createRuleAndWaitForAction = async (
      apiClient: ApiClientFixture,
      headers: Record<string, string>
    ): Promise<unknown> => {
      const connector = await apiClient.post('api/actions/connector', {
        headers: { ...COMMON_HEADERS, ...cookieHeader },
        responseType: 'json',
        body: {
          name: 'scout-profile-recorder',
          connector_type_id: PROFILE_CONNECTOR_TYPE,
          config: {},
          secrets: {},
        },
      });
      expect(connector).toHaveStatusCode(200);
      connectorIds.push(connector.body.id);

      const key = `rule-${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
      const rule = await apiClient.post('api/alerting/rule', {
        headers: { ...COMMON_HEADERS, ...headers },
        responseType: 'json',
        body: {
          name: 'scout-profile-rule',
          rule_type_id: PROFILE_RULE_TYPE,
          consumer: PROFILE_FEATURE_ID,
          schedule: { interval: '1m' },
          params: {},
          actions: [
            {
              group: 'default',
              id: connector.body.id,
              params: { key },
              frequency: { summary: false, notify_when: 'onActiveAlert', throttle: null },
            },
          ],
        },
      });
      expect(rule).toHaveStatusCode(200);
      ruleIds.push(rule.body.id);

      let recorded: { recorded: boolean; profileId: unknown } = {
        recorded: false,
        profileId: null,
      };
      await expect
        .poll(
          async () => {
            const response = await apiClient.get(`internal/test_endpoints/profile/actions/${key}`, {
              headers: { ...COMMON_HEADERS, ...cookieHeader },
              responseType: 'json',
            });
            recorded = response.body;
            return recorded.recorded;
          },
          { timeout: RULE_RUN_TIMEOUT_MS, message: 'the rule action did not run' }
        )
        .toBe(true);
      return recorded.profileId;
    };

    apiTest.beforeAll(async ({ apiClient, samlAuth, config }) => {
      ({ cookieHeader } = await samlAuth.asInteractiveUser('admin'));
      const me = await apiClient.get('internal/security/me', {
        headers: { ...COMMON_HEADERS, ...cookieHeader },
        responseType: 'json',
      });
      expect(me).toHaveStatusCode(200);
      sessionProfileId = me.body.profile_uid;
      expect(typeof sessionProfileId).toBe('string');

      // An internal key granted from a user's session, so the key is created by that user.
      const granted = await apiClient.post('test_endpoints/uiam/api_keys/_grant', {
        headers: COMMON_HEADERS,
        responseType: 'json',
        body: {
          name: 'scout-rule-action-profile-source-key',
          authcScheme: 'Bearer',
          credential: await getUserAccessToken(config),
        },
      });
      expect(granted).toHaveStatusCode(200);
      sourceKey = { id: granted.body.id, apiKey: granted.body.api_key };
      sourceKeyProfileId = await getKeyProfileId(apiClient, sourceKey.apiKey);
    });

    // Every test waits for a rule run and its action, which does not fit in the default 60s budget
    // on a loaded stack.
    apiTest.beforeEach(() => {
      apiTest.setTimeout(TEST_TIMEOUT_MS);
    });

    apiTest.afterAll(async ({ apiClient }) => {
      await Promise.allSettled([
        ...ruleIds.map((ruleId) =>
          apiClient.delete(`api/alerting/rule/${ruleId}`, {
            headers: { ...COMMON_HEADERS, ...cookieHeader },
          })
        ),
        ...connectorIds.map((connectorId) =>
          apiClient.delete(`api/actions/connector/${connectorId}`, {
            headers: { ...COMMON_HEADERS, ...cookieHeader },
          })
        ),
      ]);
      if (sourceKey) {
        const invalidated = await apiClient.post('test_endpoints/uiam/api_keys/_invalidate', {
          headers: COMMON_HEADERS,
          responseType: 'json',
          body: { id: sourceKey.id, authcScheme: 'ApiKey', credential: sourceKey.apiKey },
        });
        expect(invalidated).toHaveStatusCode(200);
      }
    });

    apiTest(
      'the action of a rule created from a session resolves the session profile ID',
      async ({ apiClient }) => {
        expect(await createRuleAndWaitForAction(apiClient, cookieHeader)).toBe(sessionProfileId);
      }
    );

    apiTest(
      'the action of a rule created with a copy of an internal key resolves the key creator profile ID',
      async ({ apiClient }) => {
        expect(
          await createRuleAndWaitForAction(apiClient, {
            ...internalKeyHeaders(sourceKey.apiKey),
            'x-kbn-alerting-clone-api-key': 'true',
          })
        ).toBe(sourceKeyProfileId);
      }
    );
  }
);
