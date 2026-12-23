/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { v4 as uuidV4 } from 'uuid';
import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import { kibanaRequestFactory } from '@kbn/core-http-server-utils';
import { asSpaceId } from '@kbn/core-spaces-common';
import {
  createTestServers,
  type TestElasticsearchUtils,
  type TestKibanaUtils,
} from '@kbn/core-test-helpers-kbn-server';
import { ExecutionCredentialError } from '../execution_credentials';
import { TaskManagerPlugin, type TaskManagerStartContract } from '../plugin';
import { EXECUTION_CREDENTIAL_SO_NAME, INVALIDATE_API_KEY_SO_NAME } from '../saved_objects';
import type { ApiKeyToInvalidate } from '../saved_objects/schemas/api_key_to_invalidate';
import type { SerializedExecutionCredential } from '../saved_objects/schemas/execution_credential';
import { retry } from './lib';

const TEST_OWNER_TYPE = 'integration_test:owner-identity';

const taskManagerSetupSpy = jest.spyOn(TaskManagerPlugin.prototype, 'setup');
const taskManagerStartSpy = jest.spyOn(TaskManagerPlugin.prototype, 'start');

describe('Task Manager execution credentials (integration)', () => {
  let esServer: TestElasticsearchUtils;
  let kibanaServer: TestKibanaUtils;
  let taskManager: TaskManagerStartContract;

  beforeAll(async () => {
    const { startES, startKibana } = createTestServers({
      adjustTimeout: (t) => jest.setTimeout(t),
      settings: {
        es: {
          license: 'trial',
          esArgs: ['xpack.security.authc.api_key.enabled=true'],
        },
        kbn: {
          cliArgs: { oss: false },
          logging: {
            root: { level: 'off' },
            loggers: [{ name: 'plugins.taskManager', level: 'off' }],
          },
          xpack: {
            encryptedSavedObjects: {
              encryptionKey: 'integration-test-encryption-key-at-least-32-chars!',
            },
          },
        },
      },
    });
    esServer = await startES();
    kibanaServer = await startKibana();

    expect(taskManagerSetupSpy).toHaveBeenCalledTimes(1);
    const taskManagerSetup = taskManagerSetupSpy.mock.results[0].value;
    taskManagerSetup.registerCredentialOwner(TEST_OWNER_TYPE);

    expect(taskManagerStartSpy).toHaveBeenCalledTimes(1);
    taskManager = taskManagerStartSpy.mock.results[0].value;
  });

  afterAll(async () => {
    if (kibanaServer) {
      await kibanaServer.stop();
    }
    if (esServer) {
      await esServer.stop();
    }
  });

  const createAuthenticatedRequest = (spaceId = 'default') => {
    return kibanaRequestFactory({
      headers: {
        authorization: `Basic ${Buffer.from('elastic:changeme').toString('base64')}`,
      },
      spaceId: asSpaceId(spaceId),
    });
  };

  /**
   * Simulates Security's HTTP `onPostAuth` middleware on a synthetic input request
   * so `grantApiKeys` captures `userName` and `userProfileId` during `create` / `replace`,
   * while leaving `getCurrentUser(fakeRequest)` completely unmocked.
   */
  const withAuthenticatedInputRequest = async <T>(
    request: ReturnType<typeof createAuthenticatedRequest>,
    fn: () => Promise<T>
  ): Promise<T> => {
    const authc = kibanaServer.coreStart.security.authc;
    const originalGetCurrentUser = authc.getCurrentUser.bind(authc);
    const spy = jest.spyOn(authc, 'getCurrentUser').mockImplementation((req) => {
      if (req === request) {
        return {
          username: 'elastic',
          profile_uid: 'u_elastic_integration',
          roles: ['superuser'],
          full_name: undefined,
          email: undefined,
          metadata: { _reserved: true },
          enabled: true,
          authentication_realm: { name: 'reserved', type: 'reserved' },
          lookup_realm: { name: 'reserved', type: 'reserved' },
          authentication_type: 'realm',
          authentication_provider: { type: 'basic', name: 'basic1' },
          elastic_cloud_user: false,
          http_authentication_scheme: 'Basic',
        };
      }
      return originalGetCurrentUser(req);
    });
    try {
      return await fn();
    } finally {
      spy.mockRestore();
    }
  };

  it('encrypts secrets in the default .kibana index, builds working fake requests, rotates, and removes', async () => {
    const coreStart = kibanaServer.coreStart;
    const esClient = coreStart.elasticsearch.client.asInternalUser;
    const rawSoClient = coreStart.savedObjects.createInternalRepository([
      EXECUTION_CREDENTIAL_SO_NAME,
      INVALIDATE_API_KEY_SO_NAME,
    ]);

    const request = createAuthenticatedRequest();
    const credentialId = uuidV4();
    const binding = {
      ownerType: TEST_OWNER_TYPE,
      params: { workflowId: 'wf-integration-1', activationId: 'act-1' },
    };

    // Wait for licensing plugin to propagate the ES license to the security plugin
    await retry(
      async () => {
        expect(await coreStart.security.authc.apiKeys.areAPIKeysEnabled()).toBe(true);
      },
      { times: 20, intervalMs: 250 }
    );

    // 1. Create credential
    await withAuthenticatedInputRequest(request, () =>
      taskManager.credentials.create(credentialId, binding, { request })
    );

    // Stored in default `.kibana` index, NOT `.kibana_task_manager`
    await esClient.indices.refresh({ index: ['.kibana', '.kibana_task_manager'] });
    const inKibanaIndex = await esClient.exists({
      index: '.kibana',
      id: `${EXECUTION_CREDENTIAL_SO_NAME}:${credentialId}`,
    });
    const inTaskManagerIndex = await esClient.exists({
      index: '.kibana_task_manager',
      id: `${EXECUTION_CREDENTIAL_SO_NAME}:${credentialId}`,
    });
    expect(inKibanaIndex).toBe(true);
    expect(inTaskManagerIndex).toBe(false);

    // Secrets are encrypted at rest as a ciphertext string (not plaintext object)
    const rawSo = await rawSoClient.get<SerializedExecutionCredential>(
      EXECUTION_CREDENTIAL_SO_NAME,
      credentialId
    );
    expect(rawSo.attributes.credentialType).toBe('api_keys');
    expect(rawSo.attributes.ownerType).toBe(TEST_OWNER_TYPE);
    const firstKeyId = rawSo.attributes.apiKeys?.esKeyId;
    expect(firstKeyId).toBeTruthy();
    expect(typeof rawSo.attributes.secrets).toBe('string');
    expect((rawSo.attributes.secrets as string).length).toBeGreaterThan(20);
    expect(rawSo.attributes.secrets).not.toContain(firstKeyId);

    // 2. getFakeRequest authenticates against real Elasticsearch and resolves via real getCurrentUser
    const fakeRequest = await taskManager.credentials.getFakeRequest(credentialId, binding);
    expect(fakeRequest.headers.authorization).toMatch(/^ApiKey /);

    const authResponse = await coreStart.elasticsearch.client
      .asScoped(fakeRequest)
      .asCurrentUser.security.authenticate();
    expect(authResponse.username).toBe('elastic');

    const currentUser = coreStart.security.authc.getCurrentUser(fakeRequest);
    expect(currentUser).toMatchObject({
      username: 'elastic',
      profile_uid: 'u_elastic_integration',
    });

    // Mismatched ownerType or params rejects
    await expect(
      taskManager.credentials.getFakeRequest(credentialId, {
        ownerType: 'wrong:owner',
        params: binding.params,
      })
    ).rejects.toThrow(ExecutionCredentialError);

    await expect(
      taskManager.credentials.getFakeRequest(credentialId, {
        ownerType: TEST_OWNER_TYPE,
        params: { workflowId: 'wf-other' },
      })
    ).rejects.toThrow(ExecutionCredentialError);

    // 3. Replace with subset params preserves the full binding and queues the old key for invalidation
    await withAuthenticatedInputRequest(request, () =>
      taskManager.credentials.replace(
        credentialId,
        { ownerType: TEST_OWNER_TYPE, params: { workflowId: 'wf-integration-1' } },
        { request }
      )
    );
    const rawAfterReplace = await rawSoClient.get<SerializedExecutionCredential>(
      EXECUTION_CREDENTIAL_SO_NAME,
      credentialId
    );
    expect(rawAfterReplace.attributes.params).toEqual(binding.params);
    const secondKeyId = rawAfterReplace.attributes.apiKeys?.esKeyId;
    expect(secondKeyId).toBeTruthy();
    expect(secondKeyId).not.toBe(firstKeyId);

    const replacedFakeRequest = await taskManager.credentials.getFakeRequest(credentialId, binding);
    const replacedAuthResponse = await coreStart.elasticsearch.client
      .asScoped(replacedFakeRequest)
      .asCurrentUser.security.authenticate();
    expect(replacedAuthResponse.username).toBe('elastic');
    expect(coreStart.security.authc.getCurrentUser(replacedFakeRequest)).toMatchObject({
      username: 'elastic',
      profile_uid: 'u_elastic_integration',
    });

    // 4. Remove deletes the SO and queues the remaining key for invalidation
    await taskManager.credentials.removeIfExists(credentialId, { ownerType: TEST_OWNER_TYPE });

    await expect(
      taskManager.credentials
        .getFakeRequest(credentialId, binding)
        .catch((err) => SavedObjectsErrorHelpers.isNotFoundError(err))
    ).resolves.toBe(true);

    await esClient.indices.refresh({ index: '.kibana_task_manager' });
    const pendingInvalidations = await rawSoClient.find<ApiKeyToInvalidate>({
      type: INVALIDATE_API_KEY_SO_NAME,
      perPage: 100,
    });
    const queuedKeyIds = pendingInvalidations.saved_objects.map((so) => so.attributes.apiKeyId);
    expect(queuedKeyIds).toContain(firstKeyId);
    expect(queuedKeyIds).toContain(secondKeyId);
  });

  it('round-trips credentials in a non-default space', async () => {
    const coreStart = kibanaServer.coreStart;
    const teamRequest = createAuthenticatedRequest('team-a');
    const credentialId = uuidV4();
    const binding = {
      ownerType: TEST_OWNER_TYPE,
      params: {
        workflowId: 'wf-team-a',
        spaceId: 'team-a',
        owner: { username: 'elastic' },
      },
    };

    await withAuthenticatedInputRequest(teamRequest, () =>
      taskManager.credentials.create(credentialId, binding, { request: teamRequest })
    );

    const fakeRequest = await taskManager.credentials.getFakeRequest(credentialId, binding);
    expect(fakeRequest.spaceId).toBe('team-a');
    expect(coreStart.security.authc.getCurrentUser(fakeRequest)).toMatchObject({
      username: 'elastic',
      profile_uid: 'u_elastic_integration',
    });

    // Rejects replace from a different space
    await expect(
      taskManager.credentials.replace(credentialId, binding, {
        request: createAuthenticatedRequest('default'),
      })
    ).rejects.toThrow(ExecutionCredentialError);

    // Succeeds replace in the matching non-default space
    await withAuthenticatedInputRequest(teamRequest, () =>
      taskManager.credentials.replace(credentialId, binding, { request: teamRequest })
    );
    const rotatedFakeRequest = await taskManager.credentials.getFakeRequest(credentialId, binding);
    expect(rotatedFakeRequest.spaceId).toBe('team-a');
    expect(coreStart.security.authc.getCurrentUser(rotatedFakeRequest)).toMatchObject({
      username: 'elastic',
      profile_uid: 'u_elastic_integration',
    });

    await taskManager.credentials.removeIfExists(credentialId, { ownerType: TEST_OWNER_TYPE });
  });
});
