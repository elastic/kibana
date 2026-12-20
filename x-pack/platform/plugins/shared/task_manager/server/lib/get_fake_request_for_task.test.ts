/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { coreMock, loggingSystemMock } from '@kbn/core/server/mocks';
import { asSpaceId } from '@kbn/core-spaces-common';
import { ApiKeyType } from '../config';
import { EsAndUiamApiKeyStrategy } from '../api_key_strategy';
import type { ConcreteTaskInstance } from '../task';
import { TaskStatus } from '../task';
import { taskManagerUiamTelemetry } from '../otel/uiam_telemetry';
import { TaskFakeRequestError } from './errors';
import type { FakeRequestForTaskExpectation } from './get_fake_request_for_task';
import { getFakeRequestForTask } from './get_fake_request_for_task';
import { SERVICE_ACCOUNT_CREDENTIAL_TYPE } from './service_account_credential';

const userScope = {
  apiKeyId: 'es-key-id',
  uiamApiKeyId: 'uiam-key-id',
  apiKeyCreatedByUser: false,
  spaceId: asSpaceId('team-a'),
  userProfileId: 'u_alice',
  userName: 'alice',
};

const createTask = (overrides: Partial<ConcreteTaskInstance> = {}): ConcreteTaskInstance => ({
  id: 'workflow:uid-1:owner-identity:act-1',
  taskType: 'workflow:owner-identity',
  params: { workflowUid: 'uid-1', activationId: 'act-1', spaceId: 'team-a' },
  state: {},
  scheduledAt: new Date(),
  attempts: 0,
  status: TaskStatus.Idle,
  runAt: new Date(),
  startedAt: null,
  retryAt: null,
  ownerId: null,
  enabled: false,
  apiKey: 'es-key',
  uiamApiKey: 'essu_uiam-key',
  userScope,
  ...overrides,
});

const expected: FakeRequestForTaskExpectation = {
  taskType: 'workflow:owner-identity',
  params: { workflowUid: 'uid-1', activationId: 'act-1', spaceId: 'team-a' },
};

const setup = (
  task: ConcreteTaskInstance,
  apiKeyType: ApiKeyType = ApiKeyType.ES,
  registeredTypes: Record<string, { allowGetFakeRequest?: boolean }> = {
    'workflow:owner-identity': { allowGetFakeRequest: true },
  }
) => {
  const coreStart = coreMock.createStart();
  coreStart.security.authc.apiKeys.uiam = {
    grantOrClone: jest.fn(),
    invalidate: jest.fn(),
    convert: jest.fn(),
  } as never;
  const definitions = {
    get: jest.fn((type: string) => registeredTypes[type] as never),
  };
  const taskStore = { getWithDecryptedApiKeys: jest.fn().mockResolvedValue(task) };
  const enrichFakeRequest = jest.fn();
  const run = (expectation = expected) =>
    getFakeRequestForTask({
      taskId: task.id,
      expected: expectation,
      definitions,
      taskStore,
      apiKeyStrategy: new EsAndUiamApiKeyStrategy(
        apiKeyType,
        coreStart.security,
        loggingSystemMock.createLogger()
      ),
      enrichFakeRequest,
    });
  return { run, definitions, taskStore, enrichFakeRequest };
};

describe('getFakeRequestForTask', () => {
  let recordTaskRunSpy: jest.SpyInstance;
  let recordUiamApiKeyFallbackSpy: jest.SpyInstance;

  beforeEach(() => {
    recordTaskRunSpy = jest
      .spyOn(taskManagerUiamTelemetry, 'recordTaskRun')
      .mockImplementation(() => {});
    recordUiamApiKeyFallbackSpy = jest
      .spyOn(taskManagerUiamTelemetry, 'recordUiamApiKeyFallback')
      .mockImplementation(() => {});
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('builds the request from the UIAM key when the strategy uses UIAM and the task has both keys', async () => {
    const { run } = setup(createTask(), ApiKeyType.UIAM);
    const request = await run();
    expect(request.headers.authorization).toBe('ApiKey essu_uiam-key');
    expect(recordTaskRunSpy).not.toHaveBeenCalled();
    expect(recordUiamApiKeyFallbackSpy).not.toHaveBeenCalled();
  });

  it('builds the request from the Elasticsearch key when the strategy uses Elasticsearch keys', async () => {
    const { run } = setup(createTask(), ApiKeyType.ES);
    const request = await run();
    expect(request.headers.authorization).toBe('ApiKey es-key');
    expect(recordTaskRunSpy).not.toHaveBeenCalled();
    expect(recordUiamApiKeyFallbackSpy).not.toHaveBeenCalled();
  });

  it('uses the UIAM key of a task that only has one, even when the strategy uses Elasticsearch keys', async () => {
    const { run } = setup(createTask({ apiKey: undefined }), ApiKeyType.ES);
    const request = await run();
    expect(request.headers.authorization).toBe('ApiKey essu_uiam-key');
    expect(recordTaskRunSpy).not.toHaveBeenCalled();
  });

  it('does not emit task-run or fallback telemetry when UIAM strategy falls back to the ES key', async () => {
    const { run } = setup(createTask({ uiamApiKey: undefined }), ApiKeyType.UIAM);
    const request = await run();
    expect(request.headers.authorization).toBe('ApiKey es-key');
    expect(recordTaskRunSpy).not.toHaveBeenCalled();
    expect(recordUiamApiKeyFallbackSpy).not.toHaveBeenCalled();
  });

  it('refuses a task type that is not registered without reading the task store', async () => {
    const { run, taskStore } = setup(createTask(), ApiKeyType.ES, {});
    await expect(run()).rejects.toThrow(TaskFakeRequestError);
    await expect(run()).rejects.toThrow(
      'task type "workflow:owner-identity" does not allow fake request retrieval'
    );
    expect(taskStore.getWithDecryptedApiKeys).not.toHaveBeenCalled();
  });

  it.each([
    ['omitted', {}],
    ['false', { allowGetFakeRequest: false }],
  ])(
    'refuses a task type whose allowGetFakeRequest is %s without reading the task store',
    async (_label, registration) => {
      const { run, taskStore } = setup(createTask(), ApiKeyType.ES, {
        'workflow:owner-identity': registration,
      });
      await expect(run()).rejects.toThrow(TaskFakeRequestError);
      await expect(run()).rejects.toThrow(
        'task type "workflow:owner-identity" does not allow fake request retrieval'
      );
      expect(taskStore.getWithDecryptedApiKeys).not.toHaveBeenCalled();
    }
  );

  it('refuses empty expected params without reading the task store', async () => {
    const { run, taskStore } = setup(createTask());
    await expect(run({ ...expected, params: {} })).rejects.toThrow(TaskFakeRequestError);
    await expect(run({ ...expected, params: {} })).rejects.toThrow(
      'expected params must not be empty'
    );
    expect(taskStore.getWithDecryptedApiKeys).not.toHaveBeenCalled();
  });

  it('refuses undefined values in expected params without reading the task store', async () => {
    const { run, taskStore } = setup(createTask({ params: { workflowUid: 'uid-1' } }));
    await expect(
      run({ ...expected, params: { workflowUid: 'uid-1', activationId: undefined } })
    ).rejects.toThrow(TaskFakeRequestError);
    await expect(
      run({ ...expected, params: { workflowUid: 'uid-1', activationId: undefined } })
    ).rejects.toThrow('expected param "activationId" must be defined');
    expect(taskStore.getWithDecryptedApiKeys).not.toHaveBeenCalled();
  });

  it("reads the task once, and builds the request in the task's space for the task's user", async () => {
    const { run, taskStore, enrichFakeRequest } = setup(createTask());
    const request = await run();
    expect(taskStore.getWithDecryptedApiKeys).toHaveBeenCalledTimes(1);
    expect(taskStore.getWithDecryptedApiKeys).toHaveBeenCalledWith(
      'workflow:uid-1:owner-identity:act-1'
    );
    expect(request.spaceId).toBe('team-a');
    expect(enrichFakeRequest).toHaveBeenCalledWith(request, {
      profileId: 'u_alice',
      username: 'alice',
    });
  });

  it('refuses a task of another type', async () => {
    const { run } = setup(createTask({ taskType: 'workflow:scheduled' }));
    await expect(run()).rejects.toThrow(TaskFakeRequestError);
    await expect(run()).rejects.toThrow(
      'expected task type "workflow:owner-identity" but found "workflow:scheduled"'
    );
  });

  it.each([
    ['workflowUid', { workflowUid: 'uid-2' }],
    ['activationId', { activationId: 'act-2' }],
    ['spaceId', { spaceId: 'team-b' }],
  ])('refuses a task whose %s param differs', async (name, override) => {
    const { run, enrichFakeRequest } = setup(createTask());
    await expect(run({ ...expected, params: { ...expected.params, ...override } })).rejects.toThrow(
      `param "${name}" doesn't match`
    );
    expect(enrichFakeRequest).not.toHaveBeenCalled();
  });

  it('refuses when an expected param is missing from the task', async () => {
    const { run } = setup(createTask({ params: { workflowUid: 'uid-1' } }));
    await expect(run()).rejects.toThrow(`param "activationId" doesn't match`);
  });

  it('refuses with TaskFakeRequestError when stored task params are null', async () => {
    const { run } = setup(createTask({ params: null as never }));
    await expect(run()).rejects.toThrow(TaskFakeRequestError);
    await expect(run()).rejects.toThrow(`param "workflowUid" doesn't match`);
  });

  it('compares nested params by value', async () => {
    const creator = { profileUid: 'u_alice', username: 'alice', realm: 'native' };
    const { run } = setup(createTask({ params: { ...expected.params, creator } }));
    await expect(
      run({ ...expected, params: { ...expected.params, creator: { ...creator } } })
    ).resolves.toBeDefined();
    await expect(
      run({ ...expected, params: { ...expected.params, creator: { ...creator, realm: 'saml' } } })
    ).rejects.toThrow(`param "creator" doesn't match`);
  });

  it('refuses a task without an API key', async () => {
    const { run } = setup(createTask({ apiKey: undefined, uiamApiKey: undefined }));
    await expect(run()).rejects.toThrow('the task has no API key');
  });

  it('refuses a task that runs as a service account', async () => {
    const { run } = setup(
      createTask({
        apiKey: undefined,
        uiamApiKey: undefined,
        credential: { type: SERVICE_ACCOUNT_CREDENTIAL_TYPE, workloadType: 'workflow' },
      })
    );
    await expect(run()).rejects.toThrow('the task runs as a service account');
  });

  it('passes a missing task through as the store reports it', async () => {
    const { run, taskStore } = setup(createTask());
    const notFound = new Error('Saved object [task/workflow:uid-1:owner-identity:act-1] not found');
    taskStore.getWithDecryptedApiKeys.mockRejectedValue(notFound);
    await expect(run()).rejects.toBe(notFound);
  });
});
