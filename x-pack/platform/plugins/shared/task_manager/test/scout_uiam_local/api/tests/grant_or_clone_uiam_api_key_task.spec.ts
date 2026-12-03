/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createHmac } from 'node:crypto';
import { Agent, fetch } from 'undici';

import type { Client } from '@elastic/elasticsearch';
import {
  deriveInternalCallerAttestation,
  HTTPAuthorizationHeader,
  UIAM_INTERNAL_CALLER_ATTESTATION_HEADER,
} from '@kbn/core-security-server';
import {
  createSAMLResponse,
  MOCK_IDP_ATTRIBUTE_UIAM_ACCESS_TOKEN,
  MOCK_IDP_UIAM_COSMOS_DB_ACCESS_KEY,
  MOCK_IDP_UIAM_COSMOS_DB_COLLECTION_API_KEYS,
  MOCK_IDP_UIAM_COSMOS_DB_NAME,
  MOCK_IDP_UIAM_COSMOS_DB_URL,
  MOCK_IDP_UIAM_ORG_ADMIN_API_KEY,
  MOCK_IDP_UIAM_SHARED_SECRET,
} from '@kbn/mock-idp-utils';
import { tags } from '@kbn/scout';
import type { ApiClientFixture, ScoutTestConfig } from '@kbn/scout';
import { expect } from '@kbn/scout/api';

import { apiTest } from '../fixtures';
import { COMMON_HEADERS, TEST_TASK_TYPE } from '../fixtures/constants';
import { deleteTaskManagerTaskSilently, readTaskAttributes, taskDocId } from '../lib/helpers';

// UIAM keeps its keys in the Cosmos DB emulator of the local stack, which answers over a
// self-signed certificate. Its address, name and master key are the ones the Mock IdP seeder uses.
const COSMOS_API_KEYS_LINK = `dbs/${MOCK_IDP_UIAM_COSMOS_DB_NAME}/colls/${MOCK_IDP_UIAM_COSMOS_DB_COLLECTION_API_KEYS}`;

interface KeyCreator {
  creator: string;
  creator_type: string;
}

const isKeyCreator = (value: unknown): value is KeyCreator =>
  typeof value === 'object' &&
  value !== null &&
  'creator' in value &&
  typeof value.creator === 'string' &&
  'creator_type' in value &&
  typeof value.creator_type === 'string';

/**
 * Asks UIAM's key store who created an API key. Task Manager stores its UIAM keys encrypted, so
 * the key id it keeps in plain text (`userScope.uiamApiKeyId`) is all a test can look up.
 */
const getCreatorOfKey = async (cosmosAgent: Agent, keyId: string): Promise<KeyCreator> => {
  const date = new Date().toUTCString();
  const signature = createHmac('sha256', Buffer.from(MOCK_IDP_UIAM_COSMOS_DB_ACCESS_KEY, 'base64'))
    .update(`post\ndocs\n${COSMOS_API_KEYS_LINK}\n${date.toLowerCase()}\n\n`)
    .digest('base64');

  const response = await fetch(`${MOCK_IDP_UIAM_COSMOS_DB_URL}/${COSMOS_API_KEYS_LINK}/docs`, {
    method: 'POST',
    headers: {
      authorization: encodeURIComponent(`type=master&ver=1.0&sig=${signature}`),
      'x-ms-date': date,
      'x-ms-version': '2018-12-31',
      'x-ms-documentdb-isquery': 'true',
      'x-ms-documentdb-query-enablecrosspartition': 'true',
      'content-type': 'application/query+json',
    },
    body: JSON.stringify({
      query: 'SELECT c.creator, c.creator_type FROM c WHERE c.id = @id',
      parameters: [{ name: '@id', value: keyId }],
    }),
    dispatcher: cosmosAgent,
  });
  expect(response.status).toBe(200);

  const body = await response.json();
  const documents =
    typeof body === 'object' && body !== null && 'Documents' in body ? body.Documents : undefined;
  expect(Array.isArray(documents) ? documents : []).toHaveLength(1);
  const [document] = Array.isArray(documents) ? documents : [];
  if (!isKeyCreator(document)) {
    throw new Error(`UIAM's key store has no creator for key ${keyId}`);
  }
  return document;
};

/** Reads the id of the UIAM API key Task Manager keeps for a task. */
const getTaskUiamApiKeyId = async (esClient: Client, taskId: string): Promise<string> => {
  const { userScope } = await readTaskAttributes(esClient, taskDocId(taskId));
  const uiamApiKeyId =
    typeof userScope === 'object' && userScope !== null && 'uiamApiKeyId' in userScope
      ? userScope.uiamApiKeyId
      : undefined;
  if (typeof uiamApiKeyId !== 'string') {
    throw new Error(`Task ${taskId} has no UIAM API key id`);
  }
  return uiamApiKeyId;
};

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

/** Schedules a disabled task from a request with the given headers, asking for a copy of its key. */
const scheduleTaskWithCopiedKey = async (
  apiClient: ApiClientFixture,
  headers: Record<string, string>
): Promise<string> => {
  const response = await apiClient.post('internal/task_manager/schedule', {
    headers: { ...COMMON_HEADERS, ...headers },
    responseType: 'json',
    body: {
      task: { taskType: TEST_TASK_TYPE, params: {}, state: {}, enabled: false },
      cloneApiKey: true,
    },
  });
  expect(response).toHaveStatusCode(200);
  const { id }: { id: string } = response.body;
  return id;
};

// These tests cannot be run on MKI because they rely on the Mock IdP UIAM setup to obtain a raw
// UIAM access token, and they read the local UIAM server's key store directly.
apiTest.describe(
  '[NON-MKI] Task Manager copies the UIAM API key of the request that schedules a task',
  { tag: tags.serverless.observability.complete },
  () => {
    const taskIdsToCleanup: string[] = [];
    // Deleting a task only invalidates its own copy, so the keys the tests grant are revoked here.
    const sourceKeysToCleanup: Array<{ id: string; apiKey: string }> = [];
    let cosmosAgent: Agent;

    apiTest.beforeAll(() => {
      cosmosAgent = new Agent({ connect: { rejectUnauthorized: false } });
    });

    apiTest.afterAll(async ({ apiClient, samlAuth }) => {
      const { cookieHeader } = await samlAuth.asInteractiveUser('admin');
      for (const taskId of taskIdsToCleanup) {
        await deleteTaskManagerTaskSilently(apiClient, cookieHeader, taskId);
      }
      for (const { id, apiKey } of sourceKeysToCleanup) {
        const invalidated = await apiClient.post('test_endpoints/uiam/api_keys/_invalidate', {
          headers: COMMON_HEADERS,
          responseType: 'json',
          body: { id, authcScheme: 'ApiKey', credential: apiKey },
        });
        expect(invalidated).toHaveStatusCode(200);
        expect(invalidated.body.error_count).toBe(0);
      }
      await cosmosAgent.close();
    });

    apiTest('keeps the creator of an internal key', async ({ apiClient, esClient, config }) => {
      // 1. Log in as a user and grant an internal key from the session's access token, so the
      // key is created by that user.
      const accessToken = await getUserAccessToken(config);
      const grantResponse = await apiClient.post('test_endpoints/uiam/api_keys/_grant', {
        headers: COMMON_HEADERS,
        responseType: 'json',
        body: {
          name: 'scout-grant-or-clone-task-source-key',
          authcScheme: 'Bearer',
          credential: accessToken,
        },
      });
      expect(grantResponse).toHaveStatusCode(200);
      const { id: sourceId, api_key: sourceApiKey }: { id: string; api_key: string } =
        grantResponse.body;
      sourceKeysToCleanup.push({ id: sourceId, apiKey: sourceApiKey });
      const sourceCreator = await getCreatorOfKey(cosmosAgent, sourceId);
      expect(sourceCreator.creator_type).toBe('user');

      // 2. Schedule a task from a request authenticated with that internal key. An internal key
      // only authenticates on a real request when it carries an attestation, the way Kibana's
      // own loopback callers send it.
      const credential = new HTTPAuthorizationHeader('ApiKey', sourceApiKey);
      const taskId = await scheduleTaskWithCopiedKey(apiClient, {
        Authorization: credential.toString(),
        [UIAM_INTERNAL_CALLER_ATTESTATION_HEADER]: deriveInternalCallerAttestation(
          MOCK_IDP_UIAM_SHARED_SECRET,
          credential
        ),
      });
      taskIdsToCleanup.push(taskId);

      // 3. The task holds a key of its own, whose creator is still the user. A grant from the
      // source key would have been created by the key.
      const uiamApiKeyId = await getTaskUiamApiKeyId(esClient, taskId);
      expect(uiamApiKeyId).not.toBe(sourceId);
      expect(await getCreatorOfKey(cosmosAgent, uiamApiKeyId)).toStrictEqual(sourceCreator);
    });

    apiTest('keeps a user as the creator of an external key', async ({ apiClient, esClient }) => {
      // The seeded external key is created by whichever user logged in last, and other specs
      // log in concurrently, so the test checks that the copy belongs to a user, not to a key.
      const taskId = await scheduleTaskWithCopiedKey(apiClient, {
        Authorization: `ApiKey ${MOCK_IDP_UIAM_ORG_ADMIN_API_KEY}`,
      });
      taskIdsToCleanup.push(taskId);

      const uiamApiKeyId = await getTaskUiamApiKeyId(esClient, taskId);
      const { creator_type: creatorType } = await getCreatorOfKey(cosmosAgent, uiamApiKeyId);
      expect(creatorType).toBe('user');
    });
  }
);
