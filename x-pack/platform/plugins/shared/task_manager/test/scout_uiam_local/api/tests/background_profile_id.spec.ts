/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Client } from '@elastic/elasticsearch';
import {
  deriveInternalCallerAttestation,
  HTTPAuthorizationHeader,
  UIAM_INTERNAL_CALLER_ATTESTATION_HEADER,
} from '@kbn/core-security-server';
import {
  createSAMLResponse,
  MOCK_IDP_ATTRIBUTE_UIAM_ACCESS_TOKEN,
  MOCK_IDP_UIAM_ORG_ADMIN_API_KEY,
  MOCK_IDP_UIAM_SHARED_SECRET,
} from '@kbn/mock-idp-utils';
import { tags } from '@kbn/scout';
import type { ApiClientFixture, CookieHeader, ScoutTestConfig } from '@kbn/scout';
import { expect } from '@kbn/scout/api';

import { apiTest } from '../fixtures';
import { COMMON_HEADERS } from '../fixtures/constants';
import {
  deleteTaskManagerTaskSilently,
  parseTaskState,
  readTaskAttributes,
  taskDocId,
} from '../lib/helpers';

// Registered by the security `test_endpoints` plugin (`server/background_profile.ts`).
const PROFILE_RULE_TYPE = 'test.securityTestEndpoints.profile';
const PROFILE_CONNECTOR_TYPE = 'test.security-profile-recorder';
const PROFILE_FEATURE_ID = 'securityTestEndpointsProfile';

const RUN_TIMEOUT_MS = 30_000;
const RULE_RUN_TIMEOUT_MS = 90_000;
const EXTERNAL_KEY_HEADERS = { Authorization: `ApiKey ${MOCK_IDP_UIAM_ORG_ADMIN_API_KEY}` };

interface SourceKey {
  id: string;
  apiKey: string;
}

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

/** The profile ID a request authenticated by the key resolves to, as the API key rows expect. */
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

/** The profile ID a real request authenticated by the headers resolves to. */
const getRequestProfileId = async (
  apiClient: ApiClientFixture,
  headers: Record<string, string>
): Promise<string> => {
  const response = await apiClient.get('internal/test_endpoints/self_client/current_profile', {
    headers: { ...COMMON_HEADERS, ...headers },
    responseType: 'json',
  });
  expect(response).toHaveStatusCode(200);
  const { profileId }: { profileId: unknown } = response.body;
  if (typeof profileId !== 'string') {
    throw new Error('The request resolves to no profile ID');
  }
  return profileId;
};

/** Schedules a profile recorder task from a request with the given headers. */
const scheduleProfileTask = async (
  apiClient: ApiClientFixture,
  headers: Record<string, string>,
  body: { cloneApiKey?: boolean; scheduleChild?: boolean } = {}
): Promise<string> => {
  const response = await apiClient.post('internal/test_endpoints/profile/tasks', {
    headers: { ...COMMON_HEADERS, ...headers },
    responseType: 'json',
    body,
  });
  expect(response).toHaveStatusCode(200);
  const { id }: { id: string } = response.body;
  return id;
};

/** Returns the child a profile recorder task scheduled during its run. */
const getChildTaskId = ({ childTaskId }: Record<string, unknown>): string => {
  if (typeof childTaskId !== 'string') {
    throw new Error('The parent task scheduled no child');
  }
  return childTaskId;
};

/** Waits for the task's first run and returns what it recorded. */
const waitForTaskRun = async (esClient: Client, taskId: string) => {
  let state: Record<string, unknown> = {};
  await expect
    .poll(
      async () => {
        const { state: rawState } = await readTaskAttributes(esClient, taskDocId(taskId));
        state = parseTaskState(rawState);
        return 'profileId' in state;
      },
      { timeout: RUN_TIMEOUT_MS, message: `task ${taskId} did not record a run` }
    )
    .toBe(true);
  return state;
};

apiTest.describe(
  '[NON-MKI] Profile ID of background work',
  { tag: tags.serverless.observability.complete },
  () => {
    let cookieHeader: CookieHeader;
    let sessionProfileId: string;
    let sourceKey: SourceKey;
    let sourceKeyProfileId: string;
    const taskIds: string[] = [];
    const ruleIds: string[] = [];
    const connectorIds: string[] = [];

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
          name: 'scout-background-profile-source-key',
          authcScheme: 'Bearer',
          credential: await getUserAccessToken(config),
        },
      });
      expect(granted).toHaveStatusCode(200);
      sourceKey = { id: granted.body.id, apiKey: granted.body.api_key };
      sourceKeyProfileId = await getKeyProfileId(apiClient, sourceKey.apiKey);
    });

    apiTest.afterAll(async ({ apiClient }) => {
      for (const ruleId of ruleIds) {
        await apiClient.delete(`api/alerting/rule/${ruleId}`, {
          headers: { ...COMMON_HEADERS, ...cookieHeader },
        });
      }
      for (const connectorId of connectorIds) {
        await apiClient.delete(`api/actions/connector/${connectorId}`, {
          headers: { ...COMMON_HEADERS, ...cookieHeader },
        });
      }
      for (const taskId of taskIds) {
        await deleteTaskManagerTaskSilently(apiClient, cookieHeader, taskId);
      }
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
      'background task scheduled from a session resolves the session profile ID',
      async ({ apiClient, esClient }) => {
        const taskId = await scheduleProfileTask(apiClient, cookieHeader);
        taskIds.push(taskId);

        expect((await waitForTaskRun(esClient, taskId)).profileId).toBe(sessionProfileId);
      }
    );

    apiTest(
      'background task scheduled with an internal key and a copy of it resolves the key creator profile ID',
      async ({ apiClient, esClient }) => {
        const taskId = await scheduleProfileTask(apiClient, internalKeyHeaders(sourceKey.apiKey), {
          cloneApiKey: true,
        });
        taskIds.push(taskId);

        expect((await waitForTaskRun(esClient, taskId)).profileId).toBe(sourceKeyProfileId);
      }
    );

    apiTest(
      'background task scheduled with an external key resolves the key creator profile ID',
      async ({ apiClient, esClient }) => {
        const externalKeyProfileId = await getRequestProfileId(apiClient, EXTERNAL_KEY_HEADERS);
        const taskId = await scheduleProfileTask(apiClient, EXTERNAL_KEY_HEADERS);
        taskIds.push(taskId);

        expect((await waitForTaskRun(esClient, taskId)).profileId).toBe(externalKeyProfileId);
      }
    );

    apiTest(
      'background task scheduled with a copy of an external key resolves the key creator profile ID',
      async ({ apiClient, esClient }) => {
        const externalKeyProfileId = await getRequestProfileId(apiClient, EXTERNAL_KEY_HEADERS);
        const taskId = await scheduleProfileTask(apiClient, EXTERNAL_KEY_HEADERS, {
          cloneApiKey: true,
        });
        taskIds.push(taskId);

        expect((await waitForTaskRun(esClient, taskId)).profileId).toBe(externalKeyProfileId);
      }
    );

    apiTest(
      'background task scheduled by another task resolves the profile ID of the parent',
      async ({ apiClient, esClient }) => {
        const parentId = await scheduleProfileTask(apiClient, cookieHeader, {
          scheduleChild: true,
        });
        taskIds.push(parentId);

        const parentState = await waitForTaskRun(esClient, parentId);
        expect(parentState.profileId).toBe(sessionProfileId);
        const childTaskId = getChildTaskId(parentState);
        taskIds.push(childTaskId);

        expect((await waitForTaskRun(esClient, childTaskId)).profileId).toBe(sessionProfileId);
      }
    );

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

    apiTest(
      'rule action of a rule created from a session resolves the session profile ID',
      async ({ apiClient }) => {
        expect(await createRuleAndWaitForAction(apiClient, cookieHeader)).toBe(sessionProfileId);
      }
    );

    apiTest(
      'rule action of a rule created with a copy of an internal key resolves the key creator profile ID',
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
