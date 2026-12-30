/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { v4 as uuidV4 } from 'uuid';
import { loggingSystemMock } from '@kbn/core/server/mocks';
import type { TestElasticsearchUtils, TestKibanaUtils } from '@kbn/core-test-helpers-kbn-server';
import type { CoreStart } from '@kbn/core/server';
import type { TaskManagerPluginsStart, TaskManagerStartContract } from '../plugin';
import { taskRunner } from '../invalidate_api_keys/invalidate_api_keys_task';
import { EXECUTION_CREDENTIAL_SO_NAME, INVALIDATE_API_KEY_SO_NAME } from '../saved_objects';
import type { ApiKeyToInvalidate } from '../saved_objects/schemas/api_key_to_invalidate';
import type { ExecutionCredentialAttributes } from '../saved_objects/schemas/execution_credential';
import { TaskStatus } from '../task';
import { injectTask, setupTestServers } from './lib';
import { asSpaceId } from '@kbn/core-spaces-common';

const TASK_MANAGER_INDEX = '.kibana_task_manager';

describe('invalidate api keys task - in-use guard', () => {
  let esServer: TestElasticsearchUtils;
  let kibanaServer: TestKibanaUtils;

  beforeAll(async () => {
    // Silence server logging: the code under test uses its own (mock) logger, so real plugin logs
    // are irrelevant here. This avoids unrelated plugins (fleet, slo, streams) logging to the
    // console after teardown ("Cannot log after tests are done") when their async startup work
    // outlives this fast test.
    const setupResult = await setupTestServers({
      logging: { root: { level: 'off' }, loggers: [{ name: 'plugins.taskManager', level: 'off' }] },
    });
    esServer = setupResult.esServer;
    kibanaServer = setupResult.kibanaServer;
  });

  afterAll(async () => {
    if (kibanaServer) {
      await kibanaServer.stop();
    }
    if (esServer) {
      await esServer.stop();
    }
  });

  test('keeps a key referenced by a live task but invalidates an orphaned key', async () => {
    const coreStart = kibanaServer.coreStart;
    const esClient = coreStart.elasticsearch.client.asInternalUser;
    const soClient = coreStart.savedObjects.createInternalRepository([INVALIDATE_API_KEY_SO_NAME]);

    const sharedKeyId = `shared-${uuidV4()}`;
    const orphanKeyId = `orphan-${uuidV4()}`;

    // A single live task references `sharedKeyId` (the survivor of a bulk-scheduled batch after a
    // sibling was removed); `orphanKeyId` is referenced by no task.
    await injectTask(esClient, {
      id: uuidV4(),
      taskType: 'sampleTask',
      params: {},
      state: {},
      stateVersion: 1,
      runAt: new Date(),
      enabled: true,
      scheduledAt: new Date(),
      attempts: 0,
      status: TaskStatus.Idle,
      startedAt: null,
      retryAt: null,
      ownerId: null,
      userScope: {
        apiKeyId: sharedKeyId,
        apiKeyCreatedByUser: false,
        spaceId: asSpaceId('default'),
      },
    });

    // Both keys are queued for invalidation, created far enough in the past to clear removalDelay.
    const createdAt = new Date(Date.now() - 10_000).toISOString();
    await soClient.create(INVALIDATE_API_KEY_SO_NAME, { apiKeyId: sharedKeyId, createdAt });
    await soClient.create(INVALIDATE_API_KEY_SO_NAME, { apiKeyId: orphanKeyId, createdAt });
    await esClient.indices.refresh({ index: TASK_MANAGER_INDEX });

    const invalidatedIds: string[] = [];
    const invalidateApiKeyFn = jest.fn(async ({ ids }: { ids: string[] }) => {
      invalidatedIds.push(...ids);
      return { invalidated_api_keys: ids, previously_invalidated_api_keys: [], error_count: 0 };
    });

    const runner = taskRunner({
      logger: loggingSystemMock.createLogger(),
      configInterval: '5m',
      coreStartServices: async () => [
        coreStart as unknown as CoreStart,
        {} as unknown as TaskManagerPluginsStart,
        {} as unknown as TaskManagerStartContract,
      ],
      getEncryptedSavedObjectsClient: () => undefined,
      invalidateApiKeyFn,
      invalidateUiamApiKeyFn: () => undefined,
      removalDelay: '1s',
    })({ taskInstance: { state: {} } });

    await runner.run();

    // The orphaned key is invalidated; the key still referenced by a live task is left alone.
    expect(invalidatedIds).toContain(orphanKeyId);
    expect(invalidatedIds).not.toContain(sharedKeyId);

    // And its pending-invalidation record is retained (excluded), while the orphan's is deleted.
    const { saved_objects: remaining } = await soClient.find<ApiKeyToInvalidate>({
      type: INVALIDATE_API_KEY_SO_NAME,
      perPage: 100,
    });
    const remainingKeyIds = remaining.map((so) => so.attributes.apiKeyId);
    expect(remainingKeyIds).toContain(sharedKeyId);
    expect(remainingKeyIds).not.toContain(orphanKeyId);
  });

  test('keeps a key replaced during a run that is still in progress, but not one from a finished run', async () => {
    const coreStart = kibanaServer.coreStart;
    const esClient = coreStart.elasticsearch.client.asInternalUser;
    const soClient = coreStart.savedObjects.createInternalRepository([INVALIDATE_API_KEY_SO_NAME]);

    const stillRunningTaskId = uuidV4();
    const rerunTaskId = uuidV4();
    const stillRunningKeyId = `still-running-${uuidV4()}`;
    const rerunKeyId = `rerun-${uuidV4()}`;
    const replacedDuringRunStartedAt = new Date(Date.now() - 60_000);

    const runningTask = (id: string, startedAt: Date) => ({
      id,
      taskType: 'sampleTask',
      params: {},
      state: {},
      stateVersion: 1,
      runAt: new Date(),
      enabled: true,
      scheduledAt: new Date(),
      attempts: 1,
      status: TaskStatus.Running,
      startedAt,
      retryAt: new Date(Date.now() + 60 * 60 * 1000),
      ownerId: 'kibana-1',
    });

    // Both keys were replaced while their task was running. One task is still in that run; the
    // other has since started a new one.
    await injectTask(esClient, runningTask(stillRunningTaskId, replacedDuringRunStartedAt));
    await injectTask(esClient, runningTask(rerunTaskId, new Date()));

    const createdAt = new Date(Date.now() - 10_000).toISOString();
    const taskStartedAt = replacedDuringRunStartedAt.toISOString();
    await soClient.create(INVALIDATE_API_KEY_SO_NAME, {
      apiKeyId: stillRunningKeyId,
      createdAt,
      taskId: stillRunningTaskId,
      taskStartedAt,
    });
    await soClient.create(INVALIDATE_API_KEY_SO_NAME, {
      apiKeyId: rerunKeyId,
      createdAt,
      taskId: rerunTaskId,
      taskStartedAt,
    });
    await esClient.indices.refresh({ index: TASK_MANAGER_INDEX });

    const invalidatedIds: string[] = [];
    const invalidateApiKeyFn = jest.fn(async ({ ids }: { ids: string[] }) => {
      invalidatedIds.push(...ids);
      return { invalidated_api_keys: ids, previously_invalidated_api_keys: [], error_count: 0 };
    });

    await taskRunner({
      logger: loggingSystemMock.createLogger(),
      configInterval: '5m',
      coreStartServices: async () => [
        coreStart as unknown as CoreStart,
        {} as unknown as TaskManagerPluginsStart,
        {} as unknown as TaskManagerStartContract,
      ],
      getEncryptedSavedObjectsClient: () => undefined,
      invalidateApiKeyFn,
      invalidateUiamApiKeyFn: () => undefined,
      removalDelay: '1s',
    })({ taskInstance: { state: {} } }).run();

    expect(invalidatedIds).toContain(rerunKeyId);
    expect(invalidatedIds).not.toContain(stillRunningKeyId);

    const { saved_objects: remaining } = await soClient.find<ApiKeyToInvalidate>({
      type: INVALIDATE_API_KEY_SO_NAME,
      perPage: 100,
    });
    const remainingKeyIds = remaining.map((so) => so.attributes.apiKeyId);
    expect(remainingKeyIds).toContain(stillRunningKeyId);
    expect(remainingKeyIds).not.toContain(rerunKeyId);
  });

  test('keeps a key whose running-task marker is a newer object than the eligible ones', async () => {
    const coreStart = kibanaServer.coreStart;
    const esClient = coreStart.elasticsearch.client.asInternalUser;
    const soClient = coreStart.savedObjects.createInternalRepository([INVALIDATE_API_KEY_SO_NAME]);

    const stillRunningTaskId = uuidV4();
    const rerunTaskId = uuidV4();
    const stillRunningKeyId = `still-running-${uuidV4()}`;
    const rerunKeyId = `rerun-${uuidV4()}`;
    const replacedDuringRunStartedAt = new Date(Date.now() - 60_000);

    const runningTask = (id: string, startedAt: Date) => ({
      id,
      taskType: 'sampleTask',
      params: {},
      state: {},
      stateVersion: 1,
      runAt: new Date(),
      enabled: true,
      scheduledAt: new Date(),
      attempts: 1,
      status: TaskStatus.Running,
      startedAt,
      retryAt: new Date(Date.now() + 60 * 60 * 1000),
      ownerId: 'kibana-1',
    });

    // One task is still in the run its key was replaced in; the other has started a new run.
    await injectTask(esClient, runningTask(stillRunningTaskId, replacedDuringRunStartedAt));
    await injectTask(esClient, runningTask(rerunTaskId, new Date()));

    // Each shared key was first replaced on idle tasks two hours ago, so those objects are past
    // the removal delay and carry no marker. It was replaced again just now on a running task,
    // so the marker is a separate object that is not past the removal delay. The still-running
    // key has more old objects than one page holds, which puts its marker on the second page.
    const eligibleCreatedAt = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();
    const markerCreatedAt = new Date().toISOString();
    const taskStartedAt = replacedDuringRunStartedAt.toISOString();
    const eligibleObjectCount = 120;
    await soClient.bulkCreate<ApiKeyToInvalidate>([
      ...Array.from({ length: eligibleObjectCount }, () => ({
        type: INVALIDATE_API_KEY_SO_NAME,
        attributes: { apiKeyId: stillRunningKeyId, createdAt: eligibleCreatedAt },
      })),
      {
        type: INVALIDATE_API_KEY_SO_NAME,
        attributes: { apiKeyId: rerunKeyId, createdAt: eligibleCreatedAt },
      },
      {
        type: INVALIDATE_API_KEY_SO_NAME,
        attributes: {
          apiKeyId: stillRunningKeyId,
          createdAt: markerCreatedAt,
          taskId: stillRunningTaskId,
          taskStartedAt,
        },
      },
      {
        type: INVALIDATE_API_KEY_SO_NAME,
        attributes: {
          apiKeyId: rerunKeyId,
          createdAt: markerCreatedAt,
          taskId: rerunTaskId,
          taskStartedAt,
        },
      },
    ]);
    await esClient.indices.refresh({ index: TASK_MANAGER_INDEX });

    const invalidatedIds: string[] = [];
    const invalidateApiKeyFn = jest.fn(async ({ ids }: { ids: string[] }) => {
      invalidatedIds.push(...ids);
      return { invalidated_api_keys: ids, previously_invalidated_api_keys: [], error_count: 0 };
    });
    const logger = loggingSystemMock.createLogger();

    await taskRunner({
      logger,
      configInterval: '5m',
      coreStartServices: async () => [
        coreStart as unknown as CoreStart,
        {} as unknown as TaskManagerPluginsStart,
        {} as unknown as TaskManagerStartContract,
      ],
      getEncryptedSavedObjectsClient: () => undefined,
      invalidateApiKeyFn,
      invalidateUiamApiKeyFn: () => undefined,
      removalDelay: '1h',
    })({ taskInstance: { state: {} } }).run();

    // The task runner logs a failed run instead of throwing, so a failed lookup would
    // otherwise look like a key that was correctly left alone.
    expect(logger.error).not.toHaveBeenCalled();
    expect(invalidatedIds).toContain(rerunKeyId);
    expect(invalidatedIds).not.toContain(stillRunningKeyId);

    const countPendingObjects = async (apiKeyId: string) => {
      const { total } = await soClient.find<ApiKeyToInvalidate>({
        type: INVALIDATE_API_KEY_SO_NAME,
        perPage: 0,
        filter: `${INVALIDATE_API_KEY_SO_NAME}.attributes.apiKeyId: "${apiKeyId}"`,
      });
      return total;
    };
    expect(await countPendingObjects(stillRunningKeyId)).toBe(eligibleObjectCount + 1);
    // Only the marker is left. It is not past the removal delay yet.
    expect(await countPendingObjects(rerunKeyId)).toBe(1);
  });

  test('keeps keys referenced by a live execution-credential in the default .kibana index', async () => {
    const coreStart = kibanaServer.coreStart;
    const esClient = coreStart.elasticsearch.client.asInternalUser;
    const soClient = coreStart.savedObjects.createInternalRepository([
      INVALIDATE_API_KEY_SO_NAME,
      EXECUTION_CREDENTIAL_SO_NAME,
    ]);

    const esKeyId = `exec-cred-es-${uuidV4()}`;
    const uiamKeyId = `exec-cred-uiam-${uuidV4()}`;
    const orphanKeyId = `exec-cred-orphan-${uuidV4()}`;

    await soClient.create<ExecutionCredentialAttributes>(EXECUTION_CREDENTIAL_SO_NAME, {
      credentialType: 'api_keys',
      ownerType: 'workflows:owner-identity',
      spaceId: asSpaceId('default'),
      params: { workflowId: 'wf-1' },
      apiKeys: {
        createdByUser: false,
        esKeyId,
        uiamKeyId,
        uiamExternal: false,
      },
    });

    const createdAt = new Date(Date.now() - 10_000).toISOString();
    await soClient.create(INVALIDATE_API_KEY_SO_NAME, { apiKeyId: esKeyId, createdAt });
    await soClient.create(INVALIDATE_API_KEY_SO_NAME, { apiKeyId: uiamKeyId, createdAt });
    await soClient.create(INVALIDATE_API_KEY_SO_NAME, { apiKeyId: orphanKeyId, createdAt });
    await esClient.indices.refresh({ index: ['.kibana', TASK_MANAGER_INDEX] });

    const invalidatedIds: string[] = [];
    const invalidateApiKeyFn = jest.fn(async ({ ids }: { ids: string[] }) => {
      invalidatedIds.push(...ids);
      return { invalidated_api_keys: ids, previously_invalidated_api_keys: [], error_count: 0 };
    });
    const logger = loggingSystemMock.createLogger();

    await taskRunner({
      logger,
      configInterval: '5m',
      coreStartServices: async () => [
        coreStart as unknown as CoreStart,
        {} as unknown as TaskManagerPluginsStart,
        {} as unknown as TaskManagerStartContract,
      ],
      getEncryptedSavedObjectsClient: () => undefined,
      invalidateApiKeyFn,
      invalidateUiamApiKeyFn: () => undefined,
      removalDelay: '1s',
    })({ taskInstance: { state: {} } }).run();

    expect(logger.error).not.toHaveBeenCalled();
    expect(invalidatedIds).toContain(orphanKeyId);
    expect(invalidatedIds).not.toContain(esKeyId);
    expect(invalidatedIds).not.toContain(uiamKeyId);

    const countPendingObjects = async (apiKeyId: string) => {
      const { total } = await soClient.find<ApiKeyToInvalidate>({
        type: INVALIDATE_API_KEY_SO_NAME,
        perPage: 0,
        filter: `${INVALIDATE_API_KEY_SO_NAME}.attributes.apiKeyId: "${apiKeyId}"`,
      });
      return total;
    };
    expect(await countPendingObjects(esKeyId)).toBe(1);
    expect(await countPendingObjects(uiamKeyId)).toBe(1);
    expect(await countPendingObjects(orphanKeyId)).toBe(0);
  });
});
