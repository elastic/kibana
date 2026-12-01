/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { schema } from '@kbn/config-schema';
import type { estypes } from '@elastic/elasticsearch';
import _ from 'lodash';
import { first, firstValueFrom } from 'rxjs';

import type {
  TaskInstance,
  SerializedConcreteTaskInstance,
  PartialConcreteTaskInstance,
} from './task';
import { TaskStatus, TaskLifecycleResult, TaskCost } from './task';
import type { ElasticsearchClientMock } from '@kbn/core/server/mocks';
import {
  coreMock,
  elasticsearchServiceMock,
  httpServerMock,
  savedObjectsServiceMock,
} from '@kbn/core/server/mocks';
import { savedObjectsClientMock } from '@kbn/core-saved-objects-api-server-mocks';
import type { SearchOpts, AggregationOpts } from './task_store';
import { TaskStore, taskInstanceToAttributes } from './task_store';
import { savedObjectsRepositoryMock } from '@kbn/core/server/mocks';
import type {
  SavedObjectAttributes,
  SavedObjectsBulkCreateObject,
  SavedObjectsServiceStart,
} from '@kbn/core/server';
import { SavedObjectsErrorHelpers, SPACES_EXTENSION_ID } from '@kbn/core/server';
import { executionContextServiceMock } from '@kbn/core-execution-context-server-mocks';

import { TaskTypeDictionary } from './task_type_dictionary';
import { createEsResponseError, mockLogger } from './test_utils';
import { AdHocTaskCounter } from './lib/adhoc_task_counter';
import { asErr, asOk, isOk } from './lib/result_type';
import { MsearchError } from './lib/errors';
import { getBackpressureReason } from './lib/backpressure_reason';
import { getApiKeyAndUserScope } from './lib/api_key_utils';
import type {
  EncryptedSavedObjectsClient,
  EncryptedSavedObjectsClientOptions,
} from '@kbn/encrypted-saved-objects-shared';
import { TaskValidator } from './task_validator';
import { EsApiKeyStrategy } from './api_key_strategy';
import { asSpaceId, brandSpaceId } from '@kbn/core-spaces-common';

let mockGetValidatedTaskInstanceFromReading: jest.SpyInstance;
let mockGetValidatedTaskInstanceForUpdating: jest.SpyInstance;

jest.mock('./lib/api_key_utils', () => ({
  getApiKeyAndUserScope: jest.fn(),
}));

function createEncryptedSavedObjectsClientMock(opts?: EncryptedSavedObjectsClientOptions) {
  return {
    getDecryptedAsInternalUser: jest.fn(),
    createPointInTimeFinderDecryptedAsInternalUser: jest.fn((findOptions, deps) =>
      savedObjectsClientMock.create().createPointInTimeFinder(findOptions, deps)
    ),
  } as unknown as jest.Mocked<EncryptedSavedObjectsClient>;
}

const savedObjectsClient = savedObjectsRepositoryMock.create();
const scopedSavedObjectsClient = savedObjectsRepositoryMock.create();
const esoClient = createEncryptedSavedObjectsClientMock();
const invalidationSoClientMock = savedObjectsClientMock.create();

const serializer = savedObjectsServiceMock.createSerializer();
const adHocTaskCounter = new AdHocTaskCounter();

const randomId = () => `id-${_.random(1, 20)}`;

const coreStart = coreMock.createStart();
const mockExecutionContextStart = executionContextServiceMock.createSetupContract();

beforeEach(() => {
  jest.resetAllMocks();

  mockGetValidatedTaskInstanceFromReading = jest
    .spyOn(TaskValidator.prototype, 'getValidatedTaskInstanceFromReading')
    .mockImplementation((task) => task);

  mockGetValidatedTaskInstanceForUpdating = jest
    .spyOn(TaskValidator.prototype, 'getValidatedTaskInstanceForUpdating')
    .mockImplementation((task) => task);

  mockExecutionContextStart.withContext.mockImplementation((ctx: unknown, fn: () => unknown) =>
    fn()
  );
});

const mockedDate = new Date('2019-02-12T21:01:22.479Z');

// eslint-disable-next-line @typescript-eslint/no-explicit-any
(global as any).Date = class Date {
  constructor() {
    return mockedDate;
  }

  static now() {
    return mockedDate.getTime();
  }
};

const taskDefinitions = new TaskTypeDictionary(mockLogger());
taskDefinitions.registerTaskDefinitions({
  report: {
    title: 'report',
    stateSchemaByVersion: {
      1: {
        schema: schema.object({
          foo: schema.string(),
        }),
        up: (doc) => doc,
      },
    },
    createTaskRunner: jest.fn(),
  },
  dernstraight: {
    title: 'dernstraight',
    createTaskRunner: jest.fn(),
  },
  yawn: {
    title: 'yawn',
    createTaskRunner: jest.fn(),
  },
  serviceAccountTask: {
    title: 'serviceAccountTask',
    runAs: { workloadTypes: ['workflow'], withScopedRequest: jest.fn() },
    createTaskRunner: jest.fn(),
  },
});

const runAs = {
  workloadType: 'workflow',
  workloadId: 'workflow-1',
  spaceId: 'default',
  expectedServiceAccountId: 'service-account-1',
};
const serviceAccountCredential = { type: 'service_account', ...runAs };

describe('TaskStore', () => {
  describe('schedule', () => {
    let store: TaskStore;

    beforeEach(() => {
      store = new TaskStore({
        logger: mockLogger(),
        index: 'tasky',
        taskManagerId: '',
        serializer,
        esClient: elasticsearchServiceMock.createClusterClient().asInternalUser,
        definitions: taskDefinitions,
        savedObjectsRepository: savedObjectsClient,
        adHocTaskCounter,
        allowReadingInvalidState: false,
        savedObjectsService: coreStart.savedObjects,
        security: coreStart.security,
        canEncryptSavedObjects: true,
        getIsSecurityEnabled: () => true,
        executionContext: mockExecutionContextStart,
        apiKeyStrategy: new EsApiKeyStrategy(),
      });

      store.registerEncryptedSavedObjectsClient(esoClient);
    });

    afterEach(() => {
      adHocTaskCounter.reset();
      jest.resetAllMocks();
    });

    async function testSchedule(task: unknown, options?: Record<string, unknown>) {
      savedObjectsClient.create.mockImplementation(async (type: string, attributes: unknown) => ({
        id: 'testid',
        type,
        attributes,
        references: [],
        version: '123',
      }));
      const result = await store.schedule(task as TaskInstance, options);

      expect(savedObjectsClient.create).toHaveBeenCalledTimes(1);

      return result;
    }

    test('serializes the params and state', async () => {
      const task = {
        id: 'id',
        params: { hello: 'world' },
        state: { foo: 'bar' },
        taskType: 'report',
        traceparent: 'apmTraceparent',
      };
      const result = await testSchedule(task);

      expect(savedObjectsClient.create).toHaveBeenCalledWith(
        'task',
        {
          attempts: 0,
          schedule: undefined,
          params: '{"hello":"world"}',
          retryAt: null,
          runAt: '2019-02-12T21:01:22.479Z',
          scheduledAt: '2019-02-12T21:01:22.479Z',
          scope: undefined,
          startedAt: null,
          state: '{"foo":"bar"}',
          status: 'idle',
          taskType: 'report',
          user: undefined,
          traceparent: 'apmTraceparent',
          partition: 225,
        },
        {
          id: 'id',
          refresh: false,
        }
      );

      expect(result).toEqual({
        id: 'testid',
        attempts: 0,
        schedule: undefined,
        params: { hello: 'world' },
        retryAt: null,
        runAt: mockedDate,
        scheduledAt: mockedDate,
        scope: undefined,
        startedAt: null,
        state: { foo: 'bar' },
        status: 'idle',
        taskType: 'report',
        user: undefined,
        version: '123',
        traceparent: 'apmTraceparent',
        partition: 225,
      });
    });

    test('returns a concrete task instance', async () => {
      const task = {
        params: { hello: 'world' },
        state: { foo: 'bar' },
        taskType: 'report',
      };
      const result = await testSchedule(task);

      expect(result).toMatchObject({
        ...task,
        id: 'testid',
      });
    });

    test('sets runAt to now if not specified', async () => {
      await testSchedule({ taskType: 'dernstraight', params: {}, state: {} });
      expect(savedObjectsClient.create).toHaveBeenCalledTimes(1);
      const attributes = savedObjectsClient.create.mock
        .calls[0][1] as SerializedConcreteTaskInstance;
      expect(new Date(attributes.runAt as string).getTime()).toEqual(mockedDate.getTime());
    });

    test('ensures params and state are not null', async () => {
      await testSchedule({ taskType: 'yawn' });
      expect(savedObjectsClient.create).toHaveBeenCalledTimes(1);
      const attributes = savedObjectsClient.create.mock
        .calls[0][1] as SerializedConcreteTaskInstance;
      expect(attributes.params).toEqual('{}');
      expect(attributes.state).toEqual('{}');
    });

    test('stores the instance cost as its string form and returns it as a TaskCost', async () => {
      const result = await testSchedule({
        taskType: 'report',
        params: {},
        state: {},
        cost: TaskCost.Large,
      });

      const attributes = savedObjectsClient.create.mock
        .calls[0][1] as SerializedConcreteTaskInstance;
      expect(attributes.cost).toEqual('large');
      expect(result.cost).toEqual(TaskCost.Large);
    });

    test('does not store a cost when the instance does not set one', async () => {
      const result = await testSchedule({ taskType: 'report', params: {}, state: {} });

      expect(savedObjectsClient.create.mock.calls[0][1]).not.toHaveProperty('cost');
      expect(result).not.toHaveProperty('cost');
    });

    test('schedule a task without API key if request is provided but security disabled', async () => {
      store = new TaskStore({
        logger: mockLogger(),
        index: 'tasky',
        taskManagerId: '',
        serializer,
        esClient: elasticsearchServiceMock.createClusterClient().asInternalUser,
        definitions: taskDefinitions,
        savedObjectsRepository: savedObjectsClient,
        adHocTaskCounter,
        allowReadingInvalidState: false,
        savedObjectsService: coreStart.savedObjects,
        security: coreStart.security,
        canEncryptSavedObjects: true,
        getIsSecurityEnabled: () => false,
        executionContext: mockExecutionContextStart,
        apiKeyStrategy: new EsApiKeyStrategy(),
      });

      store.registerEncryptedSavedObjectsClient(esoClient);

      const task = {
        id: 'id',
        params: { hello: 'world' },
        state: { foo: 'bar' },
        taskType: 'report',
        traceparent: 'apmTraceparent',
      };

      const request = httpServerMock.createKibanaRequest();

      savedObjectsClient.create.mockImplementation(async (type: string, attributes: unknown) => ({
        id: 'testid',
        type,
        attributes,
        references: [],
        version: '123',
      }));

      await store.schedule(task as TaskInstance, { request });

      expect(savedObjectsClient.create).toHaveBeenCalledWith(
        'task',
        {
          attempts: 0,
          params: '{"hello":"world"}',
          retryAt: null,
          runAt: '2019-02-12T21:01:22.479Z',
          scheduledAt: '2019-02-12T21:01:22.479Z',
          startedAt: null,
          state: '{"foo":"bar"}',
          status: 'idle',
          taskType: 'report',
          traceparent: 'apmTraceparent',
          partition: 225,
        },
        {
          id: 'id',
          refresh: false,
        }
      );
    });

    test('schedule a task with API key if request is provided', async () => {
      const task = {
        id: 'id',
        params: { hello: 'world' },
        state: { foo: 'bar' },
        taskType: 'report',
        traceparent: 'apmTraceparent',
      };

      const mockApiKey = Buffer.from('apiKeyId:apiKey').toString('base64');

      const mockUserScope = {
        apiKeyId: 'apiKeyId',
        apiKeyCreatedBy: 'testUser',
        spaceId: brandSpaceId('testSpace'),
      };

      const request = httpServerMock.createKibanaRequest();
      const apiKeyAndUserScopeMap = new Map();
      apiKeyAndUserScopeMap.set('id', {
        apiKey: mockApiKey,
        userScope: mockUserScope,
      });
      (getApiKeyAndUserScope as jest.Mock).mockResolvedValueOnce(apiKeyAndUserScopeMap);
      coreStart.savedObjects.getScopedClient.mockReturnValueOnce(scopedSavedObjectsClient);

      scopedSavedObjectsClient.create.mockImplementation(
        async (type: string, attributes: unknown) => ({
          id: 'testid',
          type,
          attributes,
          references: [],
          version: '123',
        })
      );

      const result = await store.schedule(task as TaskInstance, { request });

      expect(scopedSavedObjectsClient.create).toHaveBeenCalledWith(
        'task',
        {
          attempts: 0,
          params: '{"hello":"world"}',
          retryAt: null,
          runAt: '2019-02-12T21:01:22.479Z',
          scheduledAt: '2019-02-12T21:01:22.479Z',
          startedAt: null,
          state: '{"foo":"bar"}',
          status: 'idle',
          taskType: 'report',
          traceparent: 'apmTraceparent',
          partition: 225,
          apiKey: mockApiKey,
          userScope: mockUserScope,
        },
        {
          id: 'id',
          refresh: false,
        }
      );

      expect(getApiKeyAndUserScope).toHaveBeenCalledWith(
        [task],
        request,
        coreStart.security,
        expect.objectContaining({ onApiKeyCreated: expect.any(Function) })
      );

      expect(savedObjectsClient.create).not.toHaveBeenCalled();

      expect(result).toEqual({
        params: { hello: 'world' },
        state: { foo: 'bar' },
        taskType: 'report',
        traceparent: 'apmTraceparent',
        attempts: 0,
        scheduledAt: mockedDate,
        startedAt: null,
        retryAt: null,
        runAt: mockedDate,
        status: 'idle',
        partition: 225,
        apiKey: mockApiKey,
        userScope: mockUserScope,
        id: 'testid',
        version: '123',
      });
    });

    test('passes refreshApiKey false to grantApiKeys', async () => {
      const task = {
        id: 'id',
        params: { hello: 'world' },
        state: { foo: 'bar' },
        taskType: 'report',
        traceparent: 'apmTraceparent',
      };

      const request = httpServerMock.createKibanaRequest();
      const grantApiKeys = jest
        .spyOn(EsApiKeyStrategy.prototype, 'grantApiKeys')
        .mockResolvedValueOnce(new Map());

      coreStart.savedObjects.getScopedClient.mockReturnValueOnce(scopedSavedObjectsClient);
      scopedSavedObjectsClient.create.mockImplementation(
        async (type: string, attributes: unknown) => ({
          id: 'testid',
          type,
          attributes,
          references: [],
          version: '123',
        })
      );

      await store.schedule(task as TaskInstance, { request, refreshApiKey: false });

      const calls = [...grantApiKeys.mock.calls];
      grantApiKeys.mockRestore();

      expect(calls).toEqual([
        [[task], request, coreStart.security, expect.objectContaining({ refreshApiKey: false })],
      ]);
    });

    test('errors when scheduling a task with API key if unable to encrypt SO', async () => {
      store = new TaskStore({
        logger: mockLogger(),
        index: 'tasky',
        taskManagerId: '',
        serializer,
        esClient: elasticsearchServiceMock.createClusterClient().asInternalUser,
        definitions: taskDefinitions,
        savedObjectsRepository: savedObjectsClient,
        adHocTaskCounter,
        allowReadingInvalidState: false,
        savedObjectsService: coreStart.savedObjects,
        security: coreStart.security,
        canEncryptSavedObjects: false,
        getIsSecurityEnabled: () => true,
        executionContext: mockExecutionContextStart,
        apiKeyStrategy: new EsApiKeyStrategy(),
      });

      const task = {
        id: 'id',
        params: { hello: 'world' },
        state: { foo: 'bar' },
        taskType: 'report',
        traceparent: 'apmTraceparent',
      };

      const request = httpServerMock.createKibanaRequest();

      await expect(store.schedule(task as TaskInstance, { request })).rejects.toThrow(
        'Unable to schedule task(s) with API keys because the Encrypted Saved Objects plugin has not been registered or is missing encryption key.'
      );
    });

    test('errors if the task type is unknown', async () => {
      await expect(testSchedule({ taskType: 'nope', params: {}, state: {} })).rejects.toThrow(
        /Unsupported task type "nope"/i
      );
    });

    test('errors if API key could not be created', async () => {
      const task = {
        id: 'id',
        params: { hello: 'world' },
        state: { foo: 'bar' },
        taskType: 'report',
        traceparent: 'apmTraceparent',
      };

      (getApiKeyAndUserScope as jest.Mock).mockRejectedValueOnce(
        new Error('Something went wrong!')
      );

      const request = httpServerMock.createKibanaRequest();

      await expect(store.schedule(task as TaskInstance, { request })).rejects.toThrow(
        'Something went wrong!'
      );

      expect(getApiKeyAndUserScope).toHaveBeenCalled();
    });

    test('invalidates the granted API keys when the task cannot be created', async () => {
      const task = {
        id: 'id',
        params: { hello: 'world' },
        state: { foo: 'bar' },
        taskType: 'report',
        traceparent: 'apmTraceparent',
      };

      const apiKeyAndUserScopeMap = new Map();
      apiKeyAndUserScopeMap.set('id', {
        apiKey: Buffer.from('apiKeyId:apiKey').toString('base64'),
        uiamApiKey: 'uiamApiKey',
        userScope: {
          apiKeyId: 'apiKeyId',
          uiamApiKeyId: 'uiamApiKeyId',
          apiKeyCreatedByUser: false,
          spaceId: 'testSpace',
        },
      });
      (getApiKeyAndUserScope as jest.Mock).mockResolvedValueOnce(apiKeyAndUserScopeMap);
      coreStart.savedObjects.getScopedClient.mockReturnValueOnce(scopedSavedObjectsClient);
      coreStart.savedObjects.getUnsafeInternalClient.mockReturnValue(invalidationSoClientMock);
      scopedSavedObjectsClient.create.mockRejectedValueOnce(
        SavedObjectsErrorHelpers.createConflictError('task', 'id')
      );

      const request = httpServerMock.createKibanaRequest();

      await expect(store.schedule(task as TaskInstance, { request })).rejects.toThrow(
        'Saved object [task/id] conflict'
      );

      expect(invalidationSoClientMock.bulkCreate).toHaveBeenCalledWith([
        {
          attributes: { apiKeyId: 'apiKeyId', createdAt: expect.any(String) },
          type: 'api_key_to_invalidate',
        },
        {
          attributes: {
            apiKeyId: 'uiamApiKeyId',
            createdAt: expect.any(String),
            uiamApiKey: 'uiamApiKey',
          },
          type: 'api_key_to_invalidate',
        },
      ]);
    });

    test('does not invalidate a caller supplied API key when the task cannot be created', async () => {
      const task = {
        id: 'id',
        params: { hello: 'world' },
        state: { foo: 'bar' },
        taskType: 'report',
        traceparent: 'apmTraceparent',
      };

      const apiKeyAndUserScopeMap = new Map();
      apiKeyAndUserScopeMap.set('id', {
        apiKey: Buffer.from('apiKeyId:apiKey').toString('base64'),
        userScope: {
          apiKeyId: 'apiKeyId',
          apiKeyCreatedByUser: true,
          spaceId: 'testSpace',
        },
      });
      (getApiKeyAndUserScope as jest.Mock).mockResolvedValueOnce(apiKeyAndUserScopeMap);
      coreStart.savedObjects.getScopedClient.mockReturnValueOnce(scopedSavedObjectsClient);
      coreStart.savedObjects.getUnsafeInternalClient.mockReturnValue(invalidationSoClientMock);
      scopedSavedObjectsClient.create.mockRejectedValueOnce(
        SavedObjectsErrorHelpers.createConflictError('task', 'id')
      );

      const request = httpServerMock.createKibanaRequest();

      await expect(store.schedule(task as TaskInstance, { request })).rejects.toThrow(
        'Saved object [task/id] conflict'
      );

      expect(invalidationSoClientMock.bulkCreate).not.toHaveBeenCalled();
    });

    test('pushes error from saved objects client to errors$', async () => {
      const task: TaskInstance = {
        id: 'id',
        params: { hello: 'world' },
        state: { foo: 'bar' },
        taskType: 'report',
      };

      const firstErrorPromise = store.errors$.pipe(first()).toPromise();
      savedObjectsClient.create.mockRejectedValue(new Error('Failure'));
      await expect(store.schedule(task)).rejects.toThrowErrorMatchingInlineSnapshot(`"Failure"`);
      expect(await firstErrorPromise).toMatchInlineSnapshot(`[Error: Failure]`);
    });

    test('increments adHocTaskCounter', async () => {
      const task: TaskInstance = {
        id: 'id',
        params: { hello: 'world' },
        state: { foo: 'bar' },
        taskType: 'report',
      };

      await testSchedule(task);
      expect(adHocTaskCounter.count).toEqual(1);
    });

    test('throws an error when an invalid interval is provided', async () => {
      mockGetValidatedTaskInstanceFromReading.mockRestore();
      mockGetValidatedTaskInstanceForUpdating.mockRestore();

      const task = {
        params: { hello: 'world' },
        state: { foo: 'bar' },
        taskType: 'report',
        schedule: { interval: 'invalid-interval' },
      };
      await expect(testSchedule(task)).rejects.toThrow(
        `[TaskValidator] Invalid interval "invalid-interval". Interval must be of the form "{number}{cadence}" where number is an integer. Example: 5m.`
      );
    });

    test('does not increment adHocTaskCounter if the task is recurring', async () => {
      const task: TaskInstance = {
        id: 'id',
        params: { hello: 'world' },
        state: { foo: 'bar' },
        taskType: 'report',
        schedule: { interval: '1m' },
      };

      await testSchedule(task);
      expect(adHocTaskCounter.count).toEqual(0);
    });

    describe('with runAs', () => {
      const serviceAccountSoClient = savedObjectsClientMock.create();
      const task: TaskInstance = {
        id: 'id',
        params: { hello: 'world' },
        state: { foo: 'bar' },
        taskType: 'serviceAccountTask',
        runAs,
      };

      beforeEach(() => {
        (coreStart.security.serviceAccounts.isEnabled as jest.Mock).mockReturnValue(true);
        coreStart.savedObjects.getUnsafeInternalClient.mockReturnValue(serviceAccountSoClient);
        serviceAccountSoClient.create.mockImplementation(
          async (type: string, attributes: unknown) => ({
            id: 'id',
            type,
            attributes,
            references: [],
            version: '123',
          })
        );
      });

      test('stores runAs as the credential through the internal client without granting an API key', async () => {
        const request = httpServerMock.createKibanaRequest();

        await store.schedule(task, { request });

        expect(coreStart.savedObjects.getUnsafeInternalClient).toHaveBeenCalledWith({
          includedHiddenTypes: ['task'],
          excludedExtensions: [SPACES_EXTENSION_ID],
        });
        expect(serviceAccountSoClient.create).toHaveBeenCalledWith(
          'task',
          {
            attempts: 0,
            params: '{"hello":"world"}',
            retryAt: null,
            runAt: '2019-02-12T21:01:22.479Z',
            scheduledAt: '2019-02-12T21:01:22.479Z',
            startedAt: null,
            state: '{"foo":"bar"}',
            status: 'idle',
            taskType: 'serviceAccountTask',
            partition: 225,
            credential: serviceAccountCredential,
            encryptedCredential: expect.any(String),
          },
          { id: 'id', refresh: false }
        );
        expect(getApiKeyAndUserScope).not.toHaveBeenCalled();
        expect(coreStart.savedObjects.getScopedClient).not.toHaveBeenCalled();
        expect(savedObjectsClient.create).not.toHaveBeenCalled();
      });

      test.each([
        [
          'service accounts are disabled',
          task,
          false,
          'Unable to schedule task(s) with runAs because service accounts are disabled.',
        ],
        [
          'the task type does not define runAs',
          { ...task, taskType: 'report' },
          true,
          'Task type "report" does not allow runAs with workload type "workflow".',
        ],
        [
          'the task type does not allow the workload type',
          { ...task, runAs: { ...runAs, workloadType: 'other' } },
          true,
          'Task type "serviceAccountTask" does not allow runAs with workload type "other".',
        ],
        [
          'runAs is invalid',
          { ...task, runAs: { ...runAs, workloadId: '' } },
          true,
          '[runAs.workloadId]',
        ],
      ])(
        'errors when %s',
        async (description, taskInstance, serviceAccountsEnabled, expectedError) => {
          (coreStart.security.serviceAccounts.isEnabled as jest.Mock).mockReturnValue(
            serviceAccountsEnabled
          );

          await expect(store.schedule(taskInstance)).rejects.toThrow(expectedError);

          expect(serviceAccountSoClient.create).not.toHaveBeenCalled();
          expect(savedObjectsClient.create).not.toHaveBeenCalled();
        }
      );

      test('errors when unable to encrypt SO', async () => {
        store = new TaskStore({
          logger: mockLogger(),
          index: 'tasky',
          taskManagerId: '',
          serializer,
          esClient: elasticsearchServiceMock.createClusterClient().asInternalUser,
          definitions: taskDefinitions,
          savedObjectsRepository: savedObjectsClient,
          adHocTaskCounter,
          allowReadingInvalidState: false,
          savedObjectsService: coreStart.savedObjects,
          security: coreStart.security,
          canEncryptSavedObjects: false,
          getIsSecurityEnabled: () => true,
          executionContext: mockExecutionContextStart,
          apiKeyStrategy: new EsApiKeyStrategy(),
        });

        await expect(store.schedule(task)).rejects.toThrow(
          'Unable to schedule task(s) with runAs because the Encrypted Saved Objects plugin has not been registered or is missing encryption key.'
        );
        expect(serviceAccountSoClient.create).not.toHaveBeenCalled();
      });
    });
  });

  describe('fetch', () => {
    let store: TaskStore;
    let esClient: ReturnType<typeof elasticsearchServiceMock.createClusterClient>['asInternalUser'];

    beforeAll(() => {
      esClient = elasticsearchServiceMock.createClusterClient().asInternalUser;
      store = new TaskStore({
        logger: mockLogger(),
        index: 'tasky',
        taskManagerId: '',
        serializer,
        esClient,
        definitions: taskDefinitions,
        savedObjectsRepository: savedObjectsClient,
        adHocTaskCounter,
        allowReadingInvalidState: false,
        savedObjectsService: coreStart.savedObjects,
        security: coreStart.security,
        getIsSecurityEnabled: () => true,
        executionContext: mockExecutionContextStart,
        apiKeyStrategy: new EsApiKeyStrategy(),
      });
    });

    async function testFetch(
      opts?: SearchOpts,
      hits: Array<estypes.SearchHit<unknown>> = [],
      limitResponse: boolean = false
    ) {
      esClient.search.mockResponse({
        hits: { hits, total: hits.length },
      } as estypes.SearchResponse);

      const result = await store.fetch(opts, limitResponse);

      expect(esClient.search).toHaveBeenCalledTimes(1);

      return {
        result,
        args: esClient.search.mock.calls[0][0],
      };
    }

    test('empty call filters by type, sorts by runAt and id', async () => {
      const { args } = await testFetch();
      expect(args).toMatchObject({
        index: 'tasky',
        sort: [{ 'task.runAt': 'asc' }],
        query: { term: { type: 'task' } },
      });
    });

    test('allows custom queries', async () => {
      const { args } = await testFetch({
        query: {
          term: { 'task.taskType': 'bar' },
        },
      });

      expect(args).toMatchObject({
        query: {
          bool: {
            must: [{ term: { type: 'task' } }, { term: { 'task.taskType': 'bar' } }],
          },
        },
      });
    });

    test('pushes error from call cluster to errors$', async () => {
      const firstErrorPromise = store.errors$.pipe(first()).toPromise();
      esClient.search.mockRejectedValue(new Error('Failure'));
      await expect(store.fetch()).rejects.toThrowErrorMatchingInlineSnapshot(`"Failure"`);
      expect(await firstErrorPromise).toMatchInlineSnapshot(`[Error: Failure]`);
    });

    test('excludes state and params from source when limitResponse is true', async () => {
      const { args } = await testFetch({}, [], true);
      expect(args).toMatchObject({
        index: 'tasky',
        sort: [{ 'task.runAt': 'asc' }],
        query: { term: { type: 'task' } },
        _source_excludes: ['task.state', 'task.params'],
      });
    });
  });

  describe('msearch', () => {
    let store: TaskStore;
    let esClient: ReturnType<typeof elasticsearchServiceMock.createClusterClient>['asInternalUser'];

    const mockTask = {
      taskType: 'taskWithApiKey',
      params: '{}',
      state: '{}',
      enabled: true,
      schedule: {
        interval: '30s',
      },
      traceparent: '',
      attempts: 1,
      scheduledAt: '2019-02-12T21:01:22.479Z',
      startedAt: '2019-02-12T21:01:22.479Z',
      retryAt: '2019-02-12T21:01:22.479Z',
      runAt: '2019-02-12T21:01:22.479Z',
      status: 'running',
      partition: 237,
      userScope: {
        apiKeyId: 'EJYCtpUBGuyFd3FroZmZ',
        spaceId: asSpaceId('default'),
        apiKeyCreatedByUser: false,
      },
      ownerId: 'kibana:5b2de169-2785-441b-ae8c-186a1936b17d',
      id: 'task1',
      version: '123',
    };

    beforeEach(() => {
      const mockSerializer = savedObjectsServiceMock.createSerializer();
      mockSerializer.isRawSavedObject = jest.fn().mockReturnValue(true);
      mockSerializer.rawToSavedObject = jest.fn().mockImplementation((doc) => ({
        id: 'task1',
        version: '123',
        type: 'task',
        references: [],
        attributes: {
          ...doc._source.task,
        },
      }));

      esClient = elasticsearchServiceMock.createClusterClient().asInternalUser;
      store = new TaskStore({
        logger: mockLogger(),
        index: 'tasky',
        taskManagerId: '',
        serializer: mockSerializer,
        esClient,
        definitions: taskDefinitions,
        savedObjectsRepository: savedObjectsClient,
        adHocTaskCounter,
        allowReadingInvalidState: false,
        savedObjectsService: coreStart.savedObjects,
        security: coreStart.security,
        canEncryptSavedObjects: true,
        getIsSecurityEnabled: () => true,
        executionContext: mockExecutionContextStart,
        apiKeyStrategy: new EsApiKeyStrategy(),
      });

      esoClient.createPointInTimeFinderDecryptedAsInternalUser = jest.fn().mockResolvedValue({
        close: jest.fn(),
        find: function* asyncGenerator() {
          yield {
            saved_objects: [
              {
                id: 'task1',
                attributes: {
                  ...mockTask,
                  apiKey: 'decryptedApiKey',
                },
              },
            ],
          };
        },
      });

      store.registerEncryptedSavedObjectsClient(esoClient);
    });

    async function testMsearch(
      optsArray: SearchOpts[],
      hitsArray: Array<estypes.SearchHitsMetadata<unknown>> = []
    ) {
      esClient.msearch.mockResponse({
        took: 0,
        responses: hitsArray.map((hits) => ({
          hits,
          took: 0,
          _shards: {
            failed: 0,
            successful: 1,
            total: 1,
          },
          timed_out: false,
          status: 200,
        })),
      });

      const result = await store.msearch(optsArray);

      expect(esClient.msearch).toHaveBeenCalledTimes(1);

      return {
        result,
        args: esClient.msearch.mock.calls[0][0],
      };
    }

    test('empty call filters by type, sorts by runAt and id', async () => {
      const { args } = await testMsearch([{}], []);
      expect(args).toMatchObject({
        index: 'tasky',
        searches: [
          {},
          {
            sort: [{ 'task.runAt': 'asc' }],
            query: { term: { type: 'task' } },
          },
        ],
      });
    });

    test('allows multiple custom queries', async () => {
      const { args } = await testMsearch(
        [
          {
            query: {
              term: { 'task.taskType': 'foo' },
            },
          },
          {
            query: {
              term: { 'task.taskType': 'bar' },
            },
          },
        ],
        []
      );

      expect(args).toMatchObject({
        searches: [
          {},
          {
            query: {
              bool: {
                must: [{ term: { type: 'task' } }, { term: { 'task.taskType': 'foo' } }],
              },
            },
          },
          {},
          {
            query: {
              bool: {
                must: [{ term: { type: 'task' } }, { term: { 'task.taskType': 'bar' } }],
              },
            },
          },
        ],
      });
    });

    test('excludes state, params and API keys from the source of every search', async () => {
      const excludes = ['task.state', 'task.params', 'task.apiKey', 'task.uiamApiKey'];
      const { args } = await testMsearch([{}, {}], []);

      expect(args).toMatchObject({
        searches: [{}, { _source: { excludes } }, {}, { _source: { excludes } }],
      });
    });

    test('returns claim candidates without state, params or API keys', async () => {
      const { result } = await testMsearch(
        [{}],
        [
          {
            hits: [
              {
                _index: '.kibana_task_manager_8.16.0_001',
                _source: {
                  task: { ...mockTask, apiKey: 'encryptedKey' },
                },
              },
            ],
          },
        ]
      );

      expect(result.docs[0]).toEqual({
        ..._.omit(mockTask, 'state', 'params'),
        retryAt: new Date(mockTask.retryAt),
        runAt: new Date(mockTask.runAt),
        scheduledAt: new Date(mockTask.scheduledAt),
        startedAt: new Date(mockTask.startedAt),
      });
      // absent rather than defaulted to {}, so a candidate cannot be run as a task
      expect(result.docs[0]).not.toHaveProperty('state');
      expect(result.docs[0]).not.toHaveProperty('params');
      expect(result.docs[0]).not.toHaveProperty('apiKey');
    });

    test('returns the stored cost of claim candidates as a TaskCost', async () => {
      const { result } = await testMsearch(
        [{}],
        [
          {
            hits: [
              {
                _index: '.kibana_task_manager_8.16.0_001',
                _source: { task: { ...mockTask, cost: 'tiny' } },
              },
            ],
          },
        ]
      );

      expect(result.docs[0].cost).toEqual(TaskCost.Tiny);
    });

    test('drops a stored cost of a claim candidate that it does not recognize', async () => {
      const { result } = await testMsearch(
        [{}],
        [
          {
            hits: [
              {
                _index: '.kibana_task_manager_8.16.0_001',
                // a cost tier added by a newer version of Kibana
                _source: { task: { ...mockTask, cost: 'huge' } },
              },
            ],
          },
        ]
      );

      expect(result.docs[0]).not.toHaveProperty('cost');
    });

    test('does not decrypt API keys, even when candidates carry one', async () => {
      await testMsearch(
        [{}],
        [
          {
            hits: [
              {
                _index: '.kibana_task_manager_8.16.0_001',
                _source: {
                  task: { ...mockTask, apiKey: 'encryptedKey' },
                },
              },
            ],
          },
        ]
      );

      // decryption belongs to the winners' bulkGet, after the claim is won
      expect(esoClient.createPointInTimeFinderDecryptedAsInternalUser).not.toHaveBeenCalled();
    });

    test('pushes error from call cluster to errors$', async () => {
      const firstErrorPromise = store.errors$.pipe(first()).toPromise();
      esClient.msearch.mockResponse({
        took: 0,
        responses: [
          {
            took: 0,
            _shards: {
              failed: 0,
              successful: 1,
              total: 1,
            },
            timed_out: false,
            status: 429,
          },
        ],
      } as estypes.MsearchResponse);

      try {
        await store.msearch([{}]);
        throw new Error('should have thrown');
      } catch (err) {
        expect(err instanceof MsearchError).toBe(true);
        expect(err.statusCode).toEqual(429);
      }
      expect(await firstErrorPromise).toMatchInlineSnapshot(
        `[Error: Unexpected status code from taskStore::msearch: 429]`
      );
    });

    test('pushes a request-level error to errors$ once and rethrows it', async () => {
      const emittedErrors: Error[] = [];
      const subscription = store.errors$.subscribe((e) => emittedErrors.push(e));
      const requestError = createEsResponseError(503, 'unavailable');
      esClient.msearch.mockRejectedValue(requestError);

      await expect(store.msearch([{}])).rejects.toBe(requestError);

      expect(emittedErrors).toEqual([requestError]);
      expect(getBackpressureReason(requestError)).toBe('es_unavailable');
      subscription.unsubscribe();
    });

    test('pushes a single MsearchError to errors$ when a search in the response fails', async () => {
      const emittedErrors: Error[] = [];
      const subscription = store.errors$.subscribe((e) => emittedErrors.push(e));
      esClient.msearch.mockResponse({
        took: 0,
        responses: [
          {
            took: 0,
            _shards: { failed: 0, successful: 1, total: 1 },
            timed_out: false,
            status: 503,
          },
        ],
      } as estypes.MsearchResponse);

      await expect(store.msearch([{}])).rejects.toBeInstanceOf(MsearchError);

      expect(emittedErrors).toHaveLength(1);
      expect(emittedErrors[0]).toBeInstanceOf(MsearchError);
      expect(getBackpressureReason(emittedErrors[0])).toBe('msearch_5xx');
      subscription.unsubscribe();
    });
  });

  describe('aggregate', () => {
    let store: TaskStore;
    let esClient: ReturnType<typeof elasticsearchServiceMock.createClusterClient>['asInternalUser'];

    beforeAll(() => {
      esClient = elasticsearchServiceMock.createClusterClient().asInternalUser;
      store = new TaskStore({
        logger: mockLogger(),
        index: 'tasky',
        taskManagerId: '',
        serializer,
        esClient,
        definitions: taskDefinitions,
        savedObjectsRepository: savedObjectsClient,
        adHocTaskCounter,
        allowReadingInvalidState: false,
        savedObjectsService: coreStart.savedObjects,
        security: coreStart.security,
        getIsSecurityEnabled: () => true,
        executionContext: mockExecutionContextStart,
        apiKeyStrategy: new EsApiKeyStrategy(),
      });
    });

    async function testAggregate(
      opts: AggregationOpts,
      hits: Array<estypes.SearchHit<unknown>> = []
    ) {
      esClient.search.mockResponse({
        hits: { hits, total: hits.length },
        aggregations: {},
      } as estypes.SearchResponse);

      const result = await store.aggregate(opts);

      expect(esClient.search).toHaveBeenCalledTimes(1);

      return {
        result,
        args: esClient.search.mock.calls[0][0],
      };
    }

    test('empty call filters by type, sets size to 0, passes aggregation to esClient', async () => {
      const { args } = await testAggregate({
        aggs: { testAgg: { terms: { field: 'task.taskType' } } },
      });
      expect(args).toMatchObject({
        index: 'tasky',
        size: 0,
        query: {
          bool: {
            filter: {
              bool: {
                must: [{ term: { type: 'task' } }, { term: { 'task.enabled': true } }],
                must_not: [{ term: { 'task.status': 'unrecognized' } }],
              },
            },
          },
        },
        aggs: { testAgg: { terms: { field: 'task.taskType' } } },
      });
    });

    test('allows custom queries', async () => {
      const { args } = await testAggregate({
        aggs: { testAgg: { terms: { field: 'task.taskType' } } },
        query: {
          term: { 'task.taskType': 'bar' },
        },
      });

      expect(args).toMatchObject({
        size: 0,
        query: {
          bool: {
            must: [
              {
                bool: {
                  filter: {
                    bool: {
                      must: [{ term: { type: 'task' } }, { term: { 'task.enabled': true } }],
                      must_not: [{ term: { 'task.status': 'unrecognized' } }],
                    },
                  },
                },
              },
              { term: { 'task.taskType': 'bar' } },
            ],
          },
        },
        aggs: { testAgg: { terms: { field: 'task.taskType' } } },
      });
    });

    test('allows runtime mappings', async () => {
      const { args } = await testAggregate({
        aggs: { testAgg: { terms: { field: 'task.taskType' } } },
        runtime_mappings: { testMapping: { type: 'long', script: { source: `` } } },
      });

      expect(args).toMatchObject({
        size: 0,
        query: {
          bool: {
            filter: {
              bool: {
                must: [{ term: { type: 'task' } }, { term: { 'task.enabled': true } }],
                must_not: [{ term: { 'task.status': 'unrecognized' } }],
              },
            },
          },
        },
        aggs: { testAgg: { terms: { field: 'task.taskType' } } },
        runtime_mappings: { testMapping: { type: 'long', script: { source: `` } } },
      });
    });

    test('throws error when esClient.search throws error', async () => {
      esClient.search.mockRejectedValue(new Error('Failure'));
      await expect(store.aggregate({ aggs: {} })).rejects.toThrowErrorMatchingInlineSnapshot(
        `"Failure"`
      );
    });
  });

  describe('update', () => {
    let store: TaskStore;
    let esClient: ReturnType<typeof elasticsearchServiceMock.createClusterClient>['asInternalUser'];

    beforeAll(() => {
      esClient = elasticsearchServiceMock.createClusterClient().asInternalUser;
      store = new TaskStore({
        logger: mockLogger(),
        index: 'tasky',
        taskManagerId: '',
        serializer,
        esClient,
        definitions: taskDefinitions,
        savedObjectsRepository: savedObjectsClient,
        adHocTaskCounter,
        allowReadingInvalidState: false,
        savedObjectsService: coreStart.savedObjects,
        security: coreStart.security,
        getIsSecurityEnabled: () => true,
        executionContext: mockExecutionContextStart,
        apiKeyStrategy: new EsApiKeyStrategy(),
      });
    });

    test('refreshes the index, handles versioning', async () => {
      const task = {
        runAt: mockedDate,
        scheduledAt: mockedDate,
        startedAt: null,
        retryAt: null,
        id: 'task:324242',
        params: { hello: 'world' },
        state: { foo: 'bar' },
        taskType: 'report',
        attempts: 3,
        status: 'idle' as TaskStatus,
        version: '123',
        ownerId: null,
        traceparent: 'myTraceparent',
        partition: 99,
      };

      savedObjectsClient.update.mockImplementation(
        async (type: string, id: string, attributes: SavedObjectAttributes) => {
          return {
            id,
            type,
            attributes,
            references: [],
            version: '123',
          };
        }
      );

      const result = await store.update(task, { validate: true });

      expect(mockGetValidatedTaskInstanceForUpdating).toHaveBeenCalledTimes(1);
      expect(mockGetValidatedTaskInstanceFromReading).toHaveBeenCalledTimes(1);
      expect(mockGetValidatedTaskInstanceForUpdating).toHaveBeenCalledWith(task, {
        validate: true,
      });
      expect(mockGetValidatedTaskInstanceFromReading).toHaveBeenCalledWith(task, {
        validate: true,
      });
      expect(savedObjectsClient.update).toHaveBeenCalledWith(
        'task',
        task.id,
        {
          attempts: task.attempts,
          schedule: undefined,
          params: JSON.stringify(task.params),
          retryAt: null,
          runAt: task.runAt.toISOString(),
          scheduledAt: mockedDate.toISOString(),
          scope: undefined,
          startedAt: null,
          state: JSON.stringify(task.state),
          status: task.status,
          taskType: task.taskType,
          user: undefined,
          ownerId: null,
          traceparent: 'myTraceparent',
          partition: 99,
        },
        { version: '123', refresh: false }
      );

      expect(result).toEqual({
        ...task,
        schedule: undefined,
        retryAt: null,
        scope: undefined,
        startedAt: null,
        user: undefined,
        version: '123',
      });
    });

    test('passes refresh:true through to the saved objects client when requested', async () => {
      const task = {
        runAt: mockedDate,
        scheduledAt: mockedDate,
        startedAt: null,
        retryAt: null,
        id: 'task:324242',
        params: { hello: 'world' },
        state: { foo: 'bar' },
        taskType: 'report',
        attempts: 3,
        status: 'idle' as TaskStatus,
        version: '123',
        ownerId: null,
        traceparent: 'myTraceparent',
        partition: 99,
      };

      savedObjectsClient.update.mockImplementation(
        async (type: string, id: string, attributes: SavedObjectAttributes) => {
          return {
            id,
            type,
            attributes,
            references: [],
            version: '123',
          };
        }
      );

      await store.update(task, { validate: true, refresh: true });

      expect(savedObjectsClient.update).toHaveBeenCalledWith('task', task.id, expect.anything(), {
        version: '123',
        refresh: true,
      });
    });

    test('does not send the credential fields', async () => {
      const task = {
        runAt: mockedDate,
        scheduledAt: mockedDate,
        startedAt: null,
        retryAt: null,
        id: 'task:324242',
        params: { hello: 'world' },
        state: { foo: 'bar' },
        taskType: 'report',
        attempts: 3,
        status: 'idle' as TaskStatus,
        version: '123',
        ownerId: null,
        traceparent: 'myTraceparent',
        credential: {
          type: 'service_account',
          workloadType: 'workflow',
          workloadId: 'workflow-1',
          spaceId: 'default',
          expectedServiceAccountId: null,
        },
        encryptedCredential: 'encrypted-value',
      };

      savedObjectsClient.update.mockImplementation(
        async (type: string, id: string, attributes: SavedObjectAttributes) => {
          return {
            id,
            type,
            attributes,
            references: [],
            version: '123',
          };
        }
      );

      await store.update(task, { validate: false });

      const [[, , attributes]] = savedObjectsClient.update.mock.calls;
      expect(attributes).not.toHaveProperty('credential');
      expect(attributes).not.toHaveProperty('encryptedCredential');
    });

    test(`doesn't go through validation process to inject stateVersion when validate:false`, async () => {
      const task = {
        runAt: mockedDate,
        scheduledAt: mockedDate,
        startedAt: null,
        retryAt: null,
        id: 'task:324242',
        params: { hello: 'world' },
        state: { foo: 'bar' },
        taskType: 'report',
        attempts: 3,
        status: 'idle' as TaskStatus,
        version: '123',
        ownerId: null,
        traceparent: 'myTraceparent',
      };

      savedObjectsClient.update.mockImplementation(
        async (type: string, id: string, attributes: SavedObjectAttributes) => {
          return {
            id,
            type,
            attributes,
            references: [],
            version: '123',
          };
        }
      );

      await store.update(task, { validate: false });

      expect(mockGetValidatedTaskInstanceForUpdating).toHaveBeenCalledWith(task, {
        validate: false,
      });
    });

    test('pushes error from saved objects client to errors$', async () => {
      const task = {
        runAt: mockedDate,
        scheduledAt: mockedDate,
        startedAt: null,
        retryAt: null,
        id: 'task:324242',
        params: { hello: 'world' },
        state: { foo: 'bar' },
        taskType: 'report',
        attempts: 3,
        status: 'idle' as TaskStatus,
        version: '123',
        ownerId: null,
        traceparent: '',
      };

      const firstErrorPromise = store.errors$.pipe(first()).toPromise();
      savedObjectsClient.update.mockRejectedValue(new Error('Failure'));
      await expect(
        store.update(task, { validate: true })
      ).rejects.toThrowErrorMatchingInlineSnapshot(`"Failure"`);
      expect(await firstErrorPromise).toMatchInlineSnapshot(`[Error: Failure]`);
    });

    test('throws an error when an invalid interval is provided', async () => {
      mockGetValidatedTaskInstanceFromReading.mockRestore();
      mockGetValidatedTaskInstanceForUpdating.mockRestore();

      const task = {
        runAt: mockedDate,
        scheduledAt: mockedDate,
        startedAt: null,
        retryAt: null,
        id: 'task:324242',
        params: { hello: 'world' },
        state: { foo: 'bar' },
        taskType: 'report',
        attempts: 3,
        status: 'idle' as TaskStatus,
        version: '123',
        ownerId: null,
        traceparent: 'myTraceparent',
        partition: 99,
        schedule: { interval: 'invalid-interval' },
      };

      savedObjectsClient.update.mockImplementation(
        async (type: string, id: string, attributes: SavedObjectAttributes) => {
          return {
            id,
            type,
            attributes,
            references: [],
            version: '123',
          };
        }
      );

      await expect(store.update(task, { validate: true })).rejects.toThrow(
        `[TaskValidator] Invalid interval "invalid-interval". Interval must be of the form "{number}{cadence}" where number is an integer. Example: 5m.`
      );
    });
  });

  describe('bulkUpdate', () => {
    let store: TaskStore;
    const logger = mockLogger();
    let mockGetScopedClient: jest.Mock;

    const bulkUpdateTask = {
      runAt: mockedDate,
      scheduledAt: mockedDate,
      startedAt: null,
      retryAt: null,
      id: 'task:324242',
      params: { hello: 'world' },
      state: { foo: 'bar' },
      taskType: 'report',
      attempts: 3,
      status: 'idle' as TaskStatus,
      version: '123',
      ownerId: null,
      traceparent: '',
    };

    const mockRequest = httpServerMock.createKibanaRequest();
    const mockApiKey = Buffer.from('apiKeyId:apiKey').toString('base64');
    const mockUserScope = {
      apiKeyId: 'apiKeyId',
      apiKeyCreatedByUser: false,
      spaceId: brandSpaceId('testSpace'),
    };

    beforeEach(() => {
      mockGetScopedClient = jest.fn();
      const mockSavedObjectsService = {
        getScopedClient: mockGetScopedClient,
        getUnsafeInternalClient: jest.fn().mockReturnValue(invalidationSoClientMock),
      };
      store = new TaskStore({
        logger,
        index: 'tasky',
        taskManagerId: '',
        serializer,
        esClient: elasticsearchServiceMock.createClusterClient().asInternalUser,
        definitions: taskDefinitions,
        savedObjectsRepository: savedObjectsClient,
        adHocTaskCounter,
        allowReadingInvalidState: false,
        savedObjectsService: mockSavedObjectsService as unknown as SavedObjectsServiceStart,
        security: coreStart.security,
        getIsSecurityEnabled: () => true,
        executionContext: mockExecutionContextStart,
        apiKeyStrategy: new EsApiKeyStrategy(),
      });
      store.registerEncryptedSavedObjectsClient(esoClient);
    });

    afterEach(() => {
      adHocTaskCounter.reset();
      jest.resetAllMocks();
    });

    test(`doesn't validate whenever validate:false is passed-in`, async () => {
      savedObjectsClient.bulkUpdate.mockResolvedValue({
        saved_objects: [
          {
            id: '324242',
            type: 'task',
            attributes: {
              ...bulkUpdateTask,
              state: '{"foo":"bar"}',
              params: '{"hello":"world"}',
            },
            references: [],
            version: '123',
          },
        ],
      });

      await store.bulkUpdate([bulkUpdateTask], { validate: false });

      expect(mockGetValidatedTaskInstanceForUpdating).toHaveBeenCalledWith(bulkUpdateTask, {
        validate: false,
      });

      expect(savedObjectsClient.bulkUpdate).toHaveBeenCalledWith(
        [
          {
            id: bulkUpdateTask.id,
            mergeAttributes: true,
            type: 'task',
            version: bulkUpdateTask.version,
            attributes: taskInstanceToAttributes(bulkUpdateTask, bulkUpdateTask.id),
          },
        ],
        { refresh: false }
      );
    });

    test(`validates whenever validate:true is passed-in`, async () => {
      savedObjectsClient.bulkUpdate.mockResolvedValue({
        saved_objects: [
          {
            id: '324242',
            type: 'task',
            attributes: {
              ...bulkUpdateTask,
              state: '{"foo":"bar"}',
              params: '{"hello":"world"}',
            },
            references: [],
            version: '123',
          },
        ],
      });

      await store.bulkUpdate([bulkUpdateTask], { validate: true });

      expect(mockGetValidatedTaskInstanceForUpdating).toHaveBeenCalledWith(bulkUpdateTask, {
        validate: true,
      });

      expect(savedObjectsClient.bulkUpdate).toHaveBeenCalledWith(
        [
          {
            id: bulkUpdateTask.id,
            mergeAttributes: true,
            type: 'task',
            version: bulkUpdateTask.version,
            attributes: taskInstanceToAttributes(bulkUpdateTask, bulkUpdateTask.id),
          },
        ],
        { refresh: false }
      );
    });

    test('pushes error from saved objects client to errors$', async () => {
      const firstErrorPromise = store.errors$.pipe(first()).toPromise();
      savedObjectsClient.bulkUpdate.mockRejectedValue(new Error('Failure'));
      await expect(
        store.bulkUpdate([bulkUpdateTask], { validate: true })
      ).rejects.toThrowErrorMatchingInlineSnapshot(`"Failure"`);
      expect(await firstErrorPromise).toMatchInlineSnapshot(`[Error: Failure]`);
    });

    test('skips the update with invalid interval', async () => {
      mockGetValidatedTaskInstanceFromReading.mockRestore();
      mockGetValidatedTaskInstanceForUpdating.mockRestore();

      const task1 = {
        runAt: mockedDate,
        scheduledAt: mockedDate,
        startedAt: null,
        retryAt: null,
        id: 'task:1',
        params: { hello: 'world' },
        state: { foo: 'bar' },
        taskType: 'yawn',
        attempts: 3,
        status: 'idle' as TaskStatus,
        version: '123',
        ownerId: null,
        traceparent: '',
      };

      const task2 = {
        runAt: mockedDate,
        scheduledAt: mockedDate,
        startedAt: null,
        retryAt: null,
        id: 'task:2',
        params: { hello: 'world' },
        state: { foo: 'bar' },
        taskType: 'report',
        attempts: 3,
        status: 'idle' as TaskStatus,
        version: '123',
        ownerId: null,
        traceparent: '',
        schedule: { interval: 'invalid' }, // Invalid interval
      };

      savedObjectsClient.bulkUpdate.mockResolvedValue({
        saved_objects: [
          {
            id: 'task:1',
            type: 'task',
            attributes: {
              ...task1,
              state: '{"foo":"bar"}',
              params: '{"hello":"world"}',
            },
            references: [],
            version: '123',
          },
        ],
      });

      const result = await store.bulkUpdate([task1, task2], { validate: true });

      expect(logger.error).toHaveBeenCalledWith(
        '[TaskStore] An error occured. Task task:2 will not be updated. Error: [TaskValidator] Invalid interval "invalid". Interval must be of the form "{number}{cadence}" where number is an integer. Example: 5m.'
      );
      expect(result).toEqual([
        expect.objectContaining({ tag: 'ok', value: expect.objectContaining({ id: task1.id }) }),
        asErr({
          type: 'task',
          id: task2.id,
          error: {
            error: 'Bad Request',
            message:
              '[TaskValidator] Invalid interval "invalid". Interval must be of the form "{number}{cadence}" where number is an integer. Example: 5m.',
            statusCode: 400,
          },
        }),
      ]);

      expect(savedObjectsClient.bulkUpdate).toHaveBeenCalledWith(
        [
          {
            id: task1.id,
            mergeAttributes: true,
            type: 'task',
            version: task1.version,
            attributes: taskInstanceToAttributes(task1, task1.id),
          },
        ],
        { refresh: false }
      );
    });

    test('forwards mergeAttributes as expected when defined', async () => {
      savedObjectsClient.bulkUpdate.mockResolvedValue({
        saved_objects: [
          {
            id: '324242',
            type: 'task',
            attributes: {
              ...bulkUpdateTask,
              state: '{"foo":"bar"}',
              params: '{"hello":"world"}',
            },
            references: [],
            version: '123',
          },
        ],
      });

      await store.bulkUpdate([bulkUpdateTask], { validate: false, mergeAttributes: false });

      expect(mockGetValidatedTaskInstanceForUpdating).toHaveBeenCalledWith(bulkUpdateTask, {
        validate: false,
      });

      expect(savedObjectsClient.bulkUpdate).toHaveBeenCalledWith(
        [
          {
            id: bulkUpdateTask.id,
            mergeAttributes: false,
            type: 'task',
            version: bulkUpdateTask.version,
            attributes: taskInstanceToAttributes(bulkUpdateTask, bulkUpdateTask.id),
          },
        ],
        { refresh: false }
      );
    });

    test('bulk update task with API key when api key, user scope and request are available', async () => {
      const mockScopedClient = {
        bulkUpdate: jest.fn().mockResolvedValue({
          saved_objects: [
            {
              id: 'task:324242',
              type: 'task',
              attributes: {
                ...bulkUpdateTask,
                apiKey: mockApiKey,
                userScope: mockUserScope,
                state: '{"foo":"bar"}',
                params: '{"hello":"world"}',
              },
              references: [],
              version: '123',
            },
          ],
        }),
      };

      mockGetScopedClient.mockReturnValue(mockScopedClient);

      await store.bulkUpdate(
        [{ ...bulkUpdateTask, apiKey: mockApiKey, userScope: mockUserScope }],
        {
          validate: false,
          mergeAttributes: false,
          options: { request: mockRequest },
        }
      );

      expect(mockGetValidatedTaskInstanceForUpdating).toHaveBeenCalledWith(
        { ...bulkUpdateTask, apiKey: mockApiKey, userScope: mockUserScope },
        {
          validate: false,
        }
      );

      expect(mockGetScopedClient).toHaveBeenCalledWith(mockRequest, {
        includedHiddenTypes: ['task'],
        excludedExtensions: ['security', 'spaces'],
      });
      expect(mockScopedClient.bulkUpdate).toHaveBeenCalledWith(
        [
          {
            id: bulkUpdateTask.id,
            mergeAttributes: false,
            type: 'task',
            version: bulkUpdateTask.version,
            attributes: {
              ...taskInstanceToAttributes(bulkUpdateTask, bulkUpdateTask.id),
              apiKey: mockApiKey,
              userScope: mockUserScope,
            },
          },
        ],
        { refresh: false }
      );

      expect(logger.debug).not.toHaveBeenCalled();
      expect(savedObjectsClient.bulkUpdate).not.toHaveBeenCalled();
    });

    test('bulk update task with regenerated API key when api key, user scope, request, and regenerate api key flag are available', async () => {
      const mockScopedClient = {
        bulkUpdate: jest.fn().mockResolvedValue({
          saved_objects: [
            {
              id: 'task:324242',
              type: 'task',
              attributes: {
                ...bulkUpdateTask,
                state: '{"foo":"bar"}',
                params: '{"hello":"world"}',
              },
              references: [],
              version: '123',
            },
          ],
        }),
      };
      mockGetScopedClient.mockReturnValue(mockScopedClient);

      const mockUpdatedApiKey = Buffer.from('apiKeyIdUpdated:apiKey').toString('base64');

      const mockUpdatedUserScope = {
        apiKeyId: 'apiKeyIdUpdated',
        apiKeyCreatedByUser: false,
        spaceId: brandSpaceId('testSpace'),
      };

      const apiKeyAndUserScopeMap = new Map();
      apiKeyAndUserScopeMap.set('task:324242', {
        apiKey: mockUpdatedApiKey,
        userScope: mockUpdatedUserScope,
      });
      (getApiKeyAndUserScope as jest.Mock).mockResolvedValueOnce(apiKeyAndUserScopeMap);

      await store.bulkUpdate(
        [{ ...bulkUpdateTask, apiKey: mockApiKey, userScope: mockUserScope }],
        {
          validate: false,
          mergeAttributes: false,
          options: { request: mockRequest, regenerateApiKey: true },
        }
      );

      expect(mockGetValidatedTaskInstanceForUpdating).toHaveBeenCalledWith(
        { ...bulkUpdateTask, apiKey: mockApiKey, userScope: mockUserScope },
        {
          validate: false,
        }
      );

      expect(mockGetScopedClient).toHaveBeenCalledWith(mockRequest, {
        includedHiddenTypes: ['task'],
        excludedExtensions: ['security', 'spaces'],
      });

      expect(invalidationSoClientMock.bulkCreate).toHaveBeenCalledWith([
        {
          attributes: { apiKeyId: 'apiKeyId', createdAt: expect.any(String) },
          type: 'api_key_to_invalidate',
        },
      ]);
      expect(getApiKeyAndUserScope).toHaveBeenCalledWith(
        [{ ...bulkUpdateTask, apiKey: mockApiKey, userScope: mockUserScope }],
        mockRequest,
        coreStart.security,
        expect.objectContaining({ onApiKeyCreated: expect.any(Function) })
      );

      expect(mockScopedClient.bulkUpdate).toHaveBeenCalledWith(
        [
          {
            id: bulkUpdateTask.id,
            mergeAttributes: false,
            type: 'task',
            version: bulkUpdateTask.version,
            attributes: {
              ...taskInstanceToAttributes(bulkUpdateTask, bulkUpdateTask.id),
              apiKey: mockUpdatedApiKey,
              userScope: mockUpdatedUserScope,
            },
          },
        ],
        { refresh: false }
      );

      expect(logger.debug).not.toHaveBeenCalled();
      expect(savedObjectsClient.bulkUpdate).not.toHaveBeenCalled();
    });

    test('keeps the stored task when a credential-bound update cannot grant a new key', async () => {
      const mockScopedClient = {
        bulkUpdate: jest.fn().mockResolvedValue({ saved_objects: [] }),
      };
      mockGetScopedClient.mockReturnValue(mockScopedClient);
      jest.mocked(getApiKeyAndUserScope).mockResolvedValueOnce(new Map());

      const result = await store.bulkUpdate(
        [
          {
            ...bulkUpdateTask,
            params: { scheduledRevision: 'new-revision' },
            apiKey: mockApiKey,
            userScope: mockUserScope,
          },
        ],
        {
          validate: false,
          mergeAttributes: false,
          options: { request: mockRequest, regenerateApiKey: true, requireNewApiKey: true },
        }
      );

      expect(result).toEqual([
        asErr(
          expect.objectContaining({
            id: bulkUpdateTask.id,
            error: expect.objectContaining({ message: 'Could not refresh the task credentials' }),
          })
        ),
      ]);
      expect(mockScopedClient.bulkUpdate).toHaveBeenCalledWith([], { refresh: false });
      expect(invalidationSoClientMock.bulkCreate).not.toHaveBeenCalled();
    });

    const createSecurityDisabledStore = () => {
      const securityDisabledStore = new TaskStore({
        logger,
        index: 'tasky',
        taskManagerId: '',
        serializer,
        esClient: elasticsearchServiceMock.createClusterClient().asInternalUser,
        definitions: taskDefinitions,
        savedObjectsRepository: savedObjectsClient,
        adHocTaskCounter,
        allowReadingInvalidState: false,
        savedObjectsService: {
          getScopedClient: mockGetScopedClient,
          getUnsafeInternalClient: jest.fn().mockReturnValue(invalidationSoClientMock),
        } as unknown as SavedObjectsServiceStart,
        security: coreStart.security,
        getIsSecurityEnabled: () => false,
        executionContext: mockExecutionContextStart,
        apiKeyStrategy: new EsApiKeyStrategy(),
      });
      securityDisabledStore.registerEncryptedSavedObjectsClient(esoClient);
      return securityDisabledStore;
    };

    test('updates the task without requiring a new key when security is disabled', async () => {
      // No key can be granted without security, and a task cannot run as a user there anyway.
      const securityDisabledStore = createSecurityDisabledStore();
      savedObjectsClient.bulkUpdate.mockResolvedValue({
        saved_objects: [
          {
            id: 'task:324242',
            type: 'task',
            attributes: {
              ...bulkUpdateTask,
              state: '{"foo":"bar"}',
              params: '{"scheduledRevision":"new-revision"}',
            },
            references: [],
            version: '124',
          },
        ],
      });

      const [result] = await securityDisabledStore.bulkUpdate(
        [{ ...bulkUpdateTask, params: { scheduledRevision: 'new-revision' } }],
        {
          validate: false,
          mergeAttributes: false,
          options: { request: mockRequest, regenerateApiKey: true, requireNewApiKey: true },
        }
      );

      expect(result).toMatchObject(asOk({ id: 'task:324242' }));
      // The mocked response above is canned, so assert on what was actually written.
      expect(savedObjectsClient.bulkUpdate).toHaveBeenCalledWith(
        [expect.objectContaining({ id: 'task:324242' })],
        { refresh: false }
      );
      expect(logger.error).not.toHaveBeenCalled();
      expect(getApiKeyAndUserScope).not.toHaveBeenCalled();
    });

    test('does not carry the old credential into a refresh when security is disabled', async () => {
      // The plain repository does not encrypt, so a decrypted key would be stored as plain text.
      // Without security a task cannot run as a user, so the refresh writes none.
      savedObjectsClient.bulkUpdate.mockResolvedValue({
        saved_objects: [
          {
            id: 'task:324242',
            type: 'task',
            attributes: { ...bulkUpdateTask, state: '{}', params: '{}' },
            references: [],
            version: '124',
          },
        ],
      });

      const [result] = await createSecurityDisabledStore().bulkUpdate(
        [
          {
            ...bulkUpdateTask,
            params: { scheduledRevision: 'new-revision' },
            apiKey: mockApiKey,
            uiamApiKey: 'uiam-key',
            userScope: mockUserScope,
          },
        ],
        {
          validate: false,
          mergeAttributes: false,
          options: { request: mockRequest, regenerateApiKey: true, requireNewApiKey: true },
        }
      );

      expect(result).toMatchObject(asOk({ id: 'task:324242' }));
      const [[[written]]] = savedObjectsClient.bulkUpdate.mock.calls;
      expect(written.attributes).not.toHaveProperty('apiKey');
      expect(written.attributes).not.toHaveProperty('uiamApiKey');
      expect(written.attributes).not.toHaveProperty('userScope');
    });

    test('ties the replaced API key to the current run when regenerating the key of a running task', async () => {
      const startedAt = mockedDate;
      const runningTask = {
        ...bulkUpdateTask,
        status: 'running' as TaskStatus,
        startedAt,
        apiKey: mockApiKey,
        userScope: mockUserScope,
      };
      mockGetScopedClient.mockReturnValue({
        bulkUpdate: jest.fn().mockResolvedValue({
          saved_objects: [
            {
              id: 'task:324242',
              type: 'task',
              attributes: {
                ...bulkUpdateTask,
                status: 'running',
                startedAt: startedAt.toISOString(),
                state: '{"foo":"bar"}',
                params: '{"hello":"world"}',
              },
              references: [],
              version: '123',
            },
          ],
        }),
      });

      const apiKeyAndUserScopeMap = new Map();
      apiKeyAndUserScopeMap.set('task:324242', {
        apiKey: Buffer.from('apiKeyIdUpdated:apiKey').toString('base64'),
        userScope: { ...mockUserScope, apiKeyId: 'apiKeyIdUpdated' },
      });
      (getApiKeyAndUserScope as jest.Mock).mockResolvedValueOnce(apiKeyAndUserScopeMap);

      await store.bulkUpdate([runningTask], {
        validate: false,
        mergeAttributes: false,
        options: { request: mockRequest, regenerateApiKey: true },
      });

      expect(invalidationSoClientMock.bulkCreate).toHaveBeenCalledWith([
        {
          attributes: {
            apiKeyId: 'apiKeyId',
            createdAt: expect.any(String),
            taskId: 'task:324242',
            taskStartedAt: mockedDate.toISOString(),
          },
          type: 'api_key_to_invalidate',
        },
      ]);
    });

    test('bulk update task with regenerated API key when api key but do not invalidate user created api keys', async () => {
      const mockScopedClient = {
        bulkUpdate: jest.fn().mockResolvedValue({
          saved_objects: [
            {
              id: 'task:324242',
              type: 'task',
              attributes: {
                ...bulkUpdateTask,
                state: '{"foo":"bar"}',
                params: '{"hello":"world"}',
              },
              references: [],
              version: '123',
            },
          ],
        }),
      };
      mockGetScopedClient.mockReturnValue(mockScopedClient);

      const mockUpdatedApiKey = Buffer.from('apiKeyIdUpdated:apiKey').toString('base64');

      const mockUpdatedUserScope = {
        apiKeyId: 'apiKeyIdUpdated',
        apiKeyCreatedByUser: true,
        spaceId: brandSpaceId('testSpace'),
      };

      const apiKeyAndUserScopeMap = new Map();
      apiKeyAndUserScopeMap.set('task:324242', {
        apiKey: mockUpdatedApiKey,
        userScope: mockUpdatedUserScope,
      });
      (getApiKeyAndUserScope as jest.Mock).mockResolvedValueOnce(apiKeyAndUserScopeMap);

      await store.bulkUpdate(
        [
          {
            ...bulkUpdateTask,
            apiKey: mockApiKey,
            userScope: { ...mockUserScope, apiKeyCreatedByUser: true },
          },
        ],
        {
          validate: false,
          mergeAttributes: false,
          options: { request: mockRequest, regenerateApiKey: true },
        }
      );

      expect(mockGetValidatedTaskInstanceForUpdating).toHaveBeenCalledWith(
        {
          ...bulkUpdateTask,
          apiKey: mockApiKey,
          userScope: { ...mockUserScope, apiKeyCreatedByUser: true },
        },
        {
          validate: false,
        }
      );

      expect(mockGetScopedClient).toHaveBeenCalledWith(mockRequest, {
        includedHiddenTypes: ['task'],
        excludedExtensions: ['security', 'spaces'],
      });

      expect(invalidationSoClientMock.bulkCreate).not.toHaveBeenCalled();
      expect(getApiKeyAndUserScope).toHaveBeenCalledWith(
        [
          {
            ...bulkUpdateTask,
            apiKey: mockApiKey,
            userScope: { ...mockUserScope, apiKeyCreatedByUser: true },
          },
        ],
        mockRequest,
        coreStart.security,
        expect.objectContaining({ onApiKeyCreated: expect.any(Function) })
      );

      expect(mockScopedClient.bulkUpdate).toHaveBeenCalledWith(
        [
          {
            id: bulkUpdateTask.id,
            mergeAttributes: false,
            type: 'task',
            version: bulkUpdateTask.version,
            attributes: {
              ...taskInstanceToAttributes(bulkUpdateTask, bulkUpdateTask.id),
              apiKey: mockUpdatedApiKey,
              userScope: mockUpdatedUserScope,
            },
          },
        ],
        { refresh: false }
      );

      expect(logger.debug).not.toHaveBeenCalled();
      expect(savedObjectsClient.bulkUpdate).not.toHaveBeenCalled();
    });

    test('bulk update task with regenerated API key invalidates the unused new key but keeps the in-use old key if the update fails', async () => {
      const mockScopedClient = {
        bulkUpdate: jest.fn().mockResolvedValue({
          saved_objects: [
            {
              id: 'task:324242',
              type: 'task',
              attributes: {
                ...bulkUpdateTask,
                state: '{"foo":"bar"}',
                params: '{"hello":"world"}',
              },
              references: [],
              version: '123',
              error: {
                type: 'document_missing_exception',
                reason: '[5]: document missing',
                index_uuid: 'aAsFqTI0Tc2W0LCWgPNrOA',
                shard: '0',
                index: '.kibana_task_manager_8.16.0_001',
              },
            },
          ],
        }),
      };
      mockGetScopedClient.mockReturnValue(mockScopedClient);

      const mockUpdatedApiKey = Buffer.from('apiKeyIdUpdated:apiKey').toString('base64');

      const mockUpdatedUserScope = {
        apiKeyId: 'apiKeyIdUpdated',
        apiKeyCreatedByUser: false,
        spaceId: brandSpaceId('testSpace'),
      };

      const apiKeyAndUserScopeMap = new Map();
      apiKeyAndUserScopeMap.set('task:324242', {
        apiKey: mockUpdatedApiKey,
        userScope: mockUpdatedUserScope,
      });
      (getApiKeyAndUserScope as jest.Mock).mockResolvedValueOnce(apiKeyAndUserScopeMap);

      await store.bulkUpdate(
        [
          {
            ...bulkUpdateTask,
            apiKey: mockApiKey,
            userScope: mockUserScope,
          },
        ],
        {
          validate: false,
          mergeAttributes: false,
          options: { request: mockRequest, regenerateApiKey: true },
        }
      );

      expect(mockGetValidatedTaskInstanceForUpdating).toHaveBeenCalledWith(
        {
          ...bulkUpdateTask,
          apiKey: mockApiKey,
          userScope: mockUserScope,
        },
        {
          validate: false,
        }
      );

      expect(mockGetScopedClient).toHaveBeenCalledWith(mockRequest, {
        includedHiddenTypes: ['task'],
        excludedExtensions: ['security', 'spaces'],
      });

      // The update never landed, so the regenerated key belongs to no task and must be
      // invalidated. The old key must be left alone: the task still runs on it.
      expect(invalidationSoClientMock.bulkCreate).toHaveBeenCalledWith([
        {
          attributes: { apiKeyId: 'apiKeyIdUpdated', createdAt: expect.any(String) },
          type: 'api_key_to_invalidate',
        },
      ]);
      expect(getApiKeyAndUserScope).toHaveBeenCalledWith(
        [
          {
            ...bulkUpdateTask,
            apiKey: mockApiKey,
            userScope: mockUserScope,
          },
        ],
        mockRequest,
        coreStart.security,
        expect.objectContaining({ onApiKeyCreated: expect.any(Function) })
      );

      expect(mockScopedClient.bulkUpdate).toHaveBeenCalledWith(
        [
          {
            id: bulkUpdateTask.id,
            mergeAttributes: false,
            type: 'task',
            version: bulkUpdateTask.version,
            attributes: {
              ...taskInstanceToAttributes(bulkUpdateTask, bulkUpdateTask.id),
              apiKey: mockUpdatedApiKey,
              userScope: mockUpdatedUserScope,
            },
          },
        ],
        { refresh: false }
      );

      expect(logger.debug).not.toHaveBeenCalled();
      expect(savedObjectsClient.bulkUpdate).not.toHaveBeenCalled();
    });

    test('bulk update invalidates the regenerated API key of a doc omitted during local validation', async () => {
      const mockScopedClient = {
        bulkUpdate: jest.fn().mockResolvedValue({ saved_objects: [] }),
      };
      mockGetScopedClient.mockReturnValue(mockScopedClient);

      const mockUpdatedApiKey = Buffer.from('apiKeyIdUpdated:apiKey').toString('base64');
      const mockUpdatedUserScope = {
        apiKeyId: 'apiKeyIdUpdated',
        apiKeyCreatedByUser: false,
        spaceId: 'testSpace',
      };

      const apiKeyAndUserScopeMap = new Map();
      apiKeyAndUserScopeMap.set('task:324242', {
        apiKey: mockUpdatedApiKey,
        userScope: mockUpdatedUserScope,
      });
      (getApiKeyAndUserScope as jest.Mock).mockResolvedValueOnce(apiKeyAndUserScopeMap);

      // The doc fails local validation after the key was regenerated, so it never reaches the
      // bulk update and gets no entry in the bulk response.
      mockGetValidatedTaskInstanceForUpdating.mockImplementation(() => {
        throw new Error('validation failed');
      });

      const result = await store.bulkUpdate(
        [
          {
            ...bulkUpdateTask,
            apiKey: mockApiKey,
            userScope: mockUserScope,
          },
        ],
        {
          validate: false,
          mergeAttributes: false,
          options: { request: mockRequest, regenerateApiKey: true },
        }
      );

      expect(mockScopedClient.bulkUpdate).toHaveBeenCalledWith([], { refresh: false });
      expect(logger.error).toHaveBeenCalledWith(
        '[TaskStore] An error occured. Task task:324242 will not be updated. Error: validation failed'
      );

      // The regenerated key never made it onto the task and must be invalidated. The old key
      // must be left alone: the task still runs on it.
      expect(invalidationSoClientMock.bulkCreate).toHaveBeenCalledWith([
        {
          attributes: { apiKeyId: 'apiKeyIdUpdated', createdAt: expect.any(String) },
          type: 'api_key_to_invalidate',
        },
      ]);

      expect(result).toEqual([
        asErr({
          type: 'task',
          id: 'task:324242',
          error: { error: 'Bad Request', message: 'validation failed', statusCode: 400 },
        }),
      ]);
    });

    test('bulk update task with no API key changes when api key, user scope are not available and request and regenerate api key flag are available', async () => {
      savedObjectsClient.bulkUpdate.mockResolvedValue({
        saved_objects: [
          {
            id: 'task:324242',
            type: 'task',
            attributes: {
              ...bulkUpdateTask,
              state: '{"foo":"bar"}',
              params: '{"hello":"world"}',
            },
            references: [],
            version: '123',
          },
        ],
      });

      await store.bulkUpdate([bulkUpdateTask], {
        validate: false,
        mergeAttributes: false,
        options: { request: mockRequest, regenerateApiKey: true },
      });

      expect(mockGetValidatedTaskInstanceForUpdating).toHaveBeenCalledWith(bulkUpdateTask, {
        validate: false,
      });

      expect(mockGetScopedClient).not.toHaveBeenCalled();

      expect(invalidationSoClientMock.bulkCreate).not.toHaveBeenCalled();
      expect(getApiKeyAndUserScope).not.toHaveBeenCalled();

      expect(savedObjectsClient.bulkUpdate).toHaveBeenCalledWith(
        [
          {
            id: bulkUpdateTask.id,
            mergeAttributes: false,
            type: 'task',
            version: bulkUpdateTask.version,
            attributes: taskInstanceToAttributes(bulkUpdateTask, bulkUpdateTask.id),
          },
        ],
        { refresh: false }
      );

      expect(logger.debug).toHaveBeenCalledWith(
        'Request is defined but none of the tasks have API key or user scope. Using regular saved objects repository to bulk update tasks.'
      );
    });

    test('uses regular repository when request is provided but docs have no apiKey', async () => {
      savedObjectsClient.bulkUpdate.mockResolvedValue({
        saved_objects: [
          {
            id: '324242',
            type: 'task',
            attributes: {
              ...bulkUpdateTask,
              state: '{"foo":"bar"}',
              params: '{"hello":"world"}',
            },
            references: [],
            version: '123',
          },
        ],
      });

      await store.bulkUpdate([bulkUpdateTask], {
        validate: false,
        mergeAttributes: false,
        options: { request: mockRequest },
      });

      expect(logger.debug).toHaveBeenCalledWith(
        expect.stringContaining(
          'Request is defined but none of the tasks have API key or user scope. Using regular saved objects repository to bulk update tasks.'
        )
      );

      expect(mockGetScopedClient).not.toHaveBeenCalled();

      expect(savedObjectsClient.bulkUpdate).toHaveBeenCalledWith(
        [
          {
            id: bulkUpdateTask.id,
            mergeAttributes: false,
            type: 'task',
            version: bulkUpdateTask.version,
            attributes: {
              ...taskInstanceToAttributes(bulkUpdateTask, bulkUpdateTask.id),
            },
          },
        ],
        { refresh: false }
      );
    });

    test('uses regular repository when request is provided but docs have no userScope', async () => {
      savedObjectsClient.bulkUpdate.mockResolvedValue({
        saved_objects: [
          {
            id: '324242',
            type: 'task',
            attributes: {
              ...bulkUpdateTask,
              apiKey: mockApiKey,
              state: '{"foo":"bar"}',
              params: '{"hello":"world"}',
            },
            references: [],
            version: '123',
          },
        ],
      });

      await store.bulkUpdate([{ ...bulkUpdateTask, apiKey: mockApiKey }], {
        validate: false,
        mergeAttributes: false,
        options: { request: mockRequest },
      });

      expect(logger.debug).toHaveBeenCalledWith(
        expect.stringContaining(
          'Request is defined but none of the tasks have API key or user scope. Using regular saved objects repository to bulk update tasks.'
        )
      );

      expect(mockGetScopedClient).not.toHaveBeenCalled();

      expect(savedObjectsClient.bulkUpdate).toHaveBeenCalledWith(
        [
          {
            id: bulkUpdateTask.id,
            mergeAttributes: false,
            type: 'task',
            version: bulkUpdateTask.version,
            attributes: {
              ...taskInstanceToAttributes(bulkUpdateTask, bulkUpdateTask.id),
              apiKey: mockApiKey,
            },
          },
        ],
        { refresh: false }
      );
    });

    test('uses scoped (encrypted) repository when docs have uiamApiKey but no apiKey', async () => {
      const mockUiamApiKey = 'essu_uiam-api-key';
      const mockUiamUserScope = {
        apiKeyId: 'apiKeyId',
        uiamApiKeyId: 'uiamApiKeyId',
        apiKeyCreatedByUser: false,
        spaceId: brandSpaceId('testSpace'),
      };

      const mockScopedClient = {
        bulkUpdate: jest.fn().mockResolvedValue({
          saved_objects: [
            {
              id: 'task:324242',
              type: 'task',
              attributes: {
                ...bulkUpdateTask,
                uiamApiKey: mockUiamApiKey,
                userScope: mockUiamUserScope,
                state: '{"foo":"bar"}',
                params: '{"hello":"world"}',
              },
              references: [],
              version: '123',
            },
          ],
        }),
      };
      mockGetScopedClient.mockReturnValue(mockScopedClient);

      await store.bulkUpdate(
        [{ ...bulkUpdateTask, uiamApiKey: mockUiamApiKey, userScope: mockUiamUserScope }],
        {
          validate: false,
          mergeAttributes: false,
          options: { request: mockRequest },
        }
      );

      expect(mockGetScopedClient).toHaveBeenCalledWith(mockRequest, {
        includedHiddenTypes: ['task'],
        excludedExtensions: ['security', 'spaces'],
      });
      expect(savedObjectsClient.bulkUpdate).not.toHaveBeenCalled();
      expect(logger.debug).not.toHaveBeenCalled();
    });

    test('throws an error when no request is provided but docs have uiamApiKey and userScope', async () => {
      await expect(
        store.bulkUpdate(
          [
            {
              ...bulkUpdateTask,
              uiamApiKey: 'essu_uiam-api-key',
              userScope: {
                apiKeyId: 'apiKeyId',
                uiamApiKeyId: 'uiamApiKeyId',
                apiKeyCreatedByUser: false,
                spaceId: brandSpaceId('testSpace'),
              },
            },
          ],
          {
            validate: false,
            mergeAttributes: false,
            options: {},
          }
        )
      ).rejects.toThrowErrorMatchingInlineSnapshot(
        `"Request is not defined but some of the tasks have API key or user scope. Cannot get the encrypted saved objects repository to bulk update tasks."`
      );
    });

    test('throws an error when no request is provided but docs have apiKey and userScope', async () => {
      savedObjectsClient.bulkUpdate.mockResolvedValue({
        saved_objects: [
          {
            id: '324242',
            type: 'task',
            attributes: {
              ...bulkUpdateTask,
              apiKey: mockApiKey,
              userScope: mockUserScope,
              state: '{"foo":"bar"}',
              params: '{"hello":"world"}',
            },
            references: [],
            version: '123',
          },
        ],
      });

      await expect(
        store.bulkUpdate([{ ...bulkUpdateTask, apiKey: mockApiKey, userScope: mockUserScope }], {
          validate: false,
          mergeAttributes: false,
          options: {},
        })
      ).rejects.toThrowErrorMatchingInlineSnapshot(
        `"Request is not defined but some of the tasks have API key or user scope. Cannot get the encrypted saved objects repository to bulk update tasks."`
      );
    });

    test('uses regular repository when security is disabled even with request and encrypted fields', async () => {
      // Create store with security disabled
      const storeWithoutSecurity = new TaskStore({
        logger,
        index: 'tasky',
        taskManagerId: '',
        serializer,
        esClient: elasticsearchServiceMock.createClusterClient().asInternalUser,
        definitions: taskDefinitions,
        savedObjectsRepository: savedObjectsClient,
        adHocTaskCounter,
        allowReadingInvalidState: false,
        savedObjectsService: {
          getScopedClient: mockGetScopedClient,
        } as unknown as SavedObjectsServiceStart,
        security: coreStart.security,
        getIsSecurityEnabled: () => false,
        executionContext: mockExecutionContextStart,
        apiKeyStrategy: new EsApiKeyStrategy(),
      });

      savedObjectsClient.bulkUpdate.mockResolvedValue({
        saved_objects: [
          {
            id: '324242',
            type: 'task',
            attributes: {
              ...bulkUpdateTask,
              apiKey: mockApiKey,
              userScope: mockUserScope,
              state: '{"foo":"bar"}',
              params: '{"hello":"world"}',
            },
            references: [],
            version: '123',
          },
        ],
      });

      await storeWithoutSecurity.bulkUpdate(
        [{ ...bulkUpdateTask, apiKey: mockApiKey, userScope: mockUserScope }],
        {
          validate: false,
          mergeAttributes: false,
          options: { request: mockRequest },
        }
      );

      expect(mockGetScopedClient).not.toHaveBeenCalled();

      expect(savedObjectsClient.bulkUpdate).toHaveBeenCalledWith(
        [
          {
            id: bulkUpdateTask.id,
            mergeAttributes: false,
            type: 'task',
            version: bulkUpdateTask.version,
            attributes: {
              ...taskInstanceToAttributes(bulkUpdateTask, bulkUpdateTask.id),
              apiKey: mockApiKey,
              userScope: mockUserScope,
            },
          },
        ],
        { refresh: false }
      );
    });

    describe('credential fields', () => {
      const credentialFields = {
        credential: {
          type: 'service_account',
          workloadType: 'workflow',
          workloadId: 'workflow-1',
          spaceId: 'default',
          expectedServiceAccountId: null,
        },
        encryptedCredential: 'encrypted-value',
      };
      const credentialTask = { ...bulkUpdateTask, id: 'task:credential', ...credentialFields };
      const apiKeyTask = { ...bulkUpdateTask, apiKey: mockApiKey, userScope: mockUserScope };

      const toSavedObject = (task: typeof bulkUpdateTask) => ({
        id: task.id,
        type: 'task',
        attributes: { ...task, state: '{"foo":"bar"}', params: '{"hello":"world"}' },
        references: [],
        version: '123',
      });

      test('copies them unchanged when the whole document is replaced', async () => {
        savedObjectsClient.bulkUpdate.mockResolvedValue({
          saved_objects: [toSavedObject(credentialTask)],
        });

        await store.bulkUpdate([credentialTask], { validate: false, mergeAttributes: false });

        expect(savedObjectsClient.bulkUpdate).toHaveBeenCalledWith(
          [
            {
              id: credentialTask.id,
              mergeAttributes: false,
              type: 'task',
              version: credentialTask.version,
              attributes: {
                ...taskInstanceToAttributes(bulkUpdateTask, credentialTask.id),
                ...credentialFields,
              },
            },
          ],
          { refresh: false }
        );
      });

      test('does not send them when attributes are merged', async () => {
        savedObjectsClient.bulkUpdate.mockResolvedValue({
          saved_objects: [toSavedObject(credentialTask)],
        });

        await store.bulkUpdate([credentialTask], { validate: false });

        expect(savedObjectsClient.bulkUpdate).toHaveBeenCalledWith(
          [
            {
              id: credentialTask.id,
              mergeAttributes: true,
              type: 'task',
              version: credentialTask.version,
              attributes: taskInstanceToAttributes(bulkUpdateTask, credentialTask.id),
            },
          ],
          { refresh: false }
        );
      });

      test('writes them through the plain repository when the batch uses the encryption-aware client', async () => {
        const mockScopedClient = {
          bulkUpdate: jest.fn().mockResolvedValue({ saved_objects: [toSavedObject(apiKeyTask)] }),
        };
        mockGetScopedClient.mockReturnValue(mockScopedClient);
        savedObjectsClient.bulkUpdate.mockResolvedValue({
          saved_objects: [toSavedObject(credentialTask)],
        });

        const result = await store.bulkUpdate([apiKeyTask, credentialTask], {
          validate: false,
          mergeAttributes: false,
          options: { request: mockRequest },
        });

        expect(mockScopedClient.bulkUpdate).toHaveBeenCalledWith(
          [expect.objectContaining({ id: apiKeyTask.id })],
          { refresh: false }
        );
        expect(savedObjectsClient.bulkUpdate).toHaveBeenCalledWith(
          [
            expect.objectContaining({
              id: credentialTask.id,
              attributes: expect.objectContaining(credentialFields),
            }),
          ],
          { refresh: false }
        );
        expect(result).toEqual([
          expect.objectContaining({
            tag: 'ok',
            value: expect.objectContaining({ id: apiKeyTask.id }),
          }),
          expect.objectContaining({
            tag: 'ok',
            value: expect.objectContaining({ id: credentialTask.id }),
          }),
        ]);
      });

      test.each([true, false])(
        'does not update a task that also has an API key (mergeAttributes: %s)',
        async (mergeAttributes) => {
          const credentialTaskWithApiKey = { ...apiKeyTask, ...credentialFields };
          const mockScopedClient = {
            bulkUpdate: jest.fn().mockResolvedValue({ saved_objects: [] }),
          };
          mockGetScopedClient.mockReturnValue(mockScopedClient);

          const result = await store.bulkUpdate([credentialTaskWithApiKey], {
            validate: false,
            mergeAttributes,
            options: { request: mockRequest },
          });

          expect(logger.error).toHaveBeenCalledWith(
            `[TaskStore] An error occured. Task ${credentialTaskWithApiKey.id} will not be updated. Error: Task has both a credential and an API key, which this version of Kibana cannot update`
          );
          expect(mockScopedClient.bulkUpdate).toHaveBeenCalledWith([], { refresh: false });
          expect(savedObjectsClient.bulkUpdate).not.toHaveBeenCalled();
          expect(result).toEqual([
            asErr({
              type: 'task',
              id: credentialTaskWithApiKey.id,
              error: {
                error: 'Bad Request',
                message:
                  'Task has both a credential and an API key, which this version of Kibana cannot update',
                statusCode: 400,
              },
            }),
          ]);
        }
      );

      test('does not regenerate an API key for a task with a service account credential', async () => {
        const credentialTaskWithApiKey = { ...apiKeyTask, ...credentialFields };
        mockGetScopedClient.mockReturnValue({
          bulkUpdate: jest.fn().mockResolvedValue({ saved_objects: [] }),
        });

        await store.bulkUpdate([credentialTaskWithApiKey], {
          validate: false,
          options: { request: mockRequest, regenerateApiKey: true },
        });

        expect(getApiKeyAndUserScope).not.toHaveBeenCalled();
        expect(invalidationSoClientMock.bulkCreate).not.toHaveBeenCalled();
      });

      test('returns an error for each task of a failed write and keeps the results of the other write', async () => {
        const failure = new Error('Failure');
        const firstErrorPromise = store.errors$.pipe(first()).toPromise();
        const mockScopedClient = {
          bulkUpdate: jest.fn().mockResolvedValue({ saved_objects: [toSavedObject(apiKeyTask)] }),
        };
        mockGetScopedClient.mockReturnValue(mockScopedClient);
        savedObjectsClient.bulkUpdate.mockRejectedValue(failure);

        const result = await store.bulkUpdate([apiKeyTask, credentialTask], {
          validate: false,
          mergeAttributes: false,
          options: { request: mockRequest },
        });

        expect(result).toEqual([
          expect.objectContaining({
            tag: 'ok',
            value: expect.objectContaining({ id: apiKeyTask.id }),
          }),
          asErr({
            type: 'task',
            id: credentialTask.id,
            error: { error: 'Internal Server Error', message: 'Failure', statusCode: 500 },
          }),
        ]);
        expect(await firstErrorPromise).toBe(failure);
      });

      test('invalidates only the regenerated API keys of a failed write', async () => {
        const unavailable = SavedObjectsErrorHelpers.decorateEsUnavailableError(
          new Error('Unavailable')
        );
        const mockScopedClient = { bulkUpdate: jest.fn().mockRejectedValue(unavailable) };
        mockGetScopedClient.mockReturnValue(mockScopedClient);
        savedObjectsClient.bulkUpdate.mockResolvedValue({
          saved_objects: [toSavedObject(credentialTask)],
        });
        (getApiKeyAndUserScope as jest.Mock).mockResolvedValueOnce(
          new Map([
            [
              apiKeyTask.id,
              {
                apiKey: Buffer.from('apiKeyIdUpdated:apiKey').toString('base64'),
                userScope: { ...mockUserScope, apiKeyId: 'apiKeyIdUpdated' },
              },
            ],
          ])
        );

        const result = await store.bulkUpdate([apiKeyTask, credentialTask], {
          validate: false,
          mergeAttributes: false,
          options: { request: mockRequest, regenerateApiKey: true },
        });

        expect(result).toEqual([
          asErr({ type: 'task', id: apiKeyTask.id, error: unavailable.output.payload }),
          expect.objectContaining({
            tag: 'ok',
            value: expect.objectContaining({ id: credentialTask.id }),
          }),
        ]);
        // The old key must be left alone: the failed task still runs on it.
        expect(invalidationSoClientMock.bulkCreate).toHaveBeenCalledWith([
          {
            attributes: { apiKeyId: 'apiKeyIdUpdated', createdAt: expect.any(String) },
            type: 'api_key_to_invalidate',
          },
        ]);
      });

      test('throws the first write error when every write fails', async () => {
        const scopedFailure = new Error('Scoped failure');
        const mockScopedClient = { bulkUpdate: jest.fn().mockRejectedValue(scopedFailure) };
        mockGetScopedClient.mockReturnValue(mockScopedClient);
        savedObjectsClient.bulkUpdate.mockRejectedValue(new Error('Plain failure'));

        await expect(
          store.bulkUpdate([apiKeyTask, credentialTask], {
            validate: false,
            mergeAttributes: false,
            options: { request: mockRequest },
          })
        ).rejects.toBe(scopedFailure);
        expect(savedObjectsClient.bulkUpdate).toHaveBeenCalled();
      });

      test('throws when the only write with tasks fails', async () => {
        const failure = new Error('Failure');
        const mockScopedClient = { bulkUpdate: jest.fn().mockResolvedValue({ saved_objects: [] }) };
        mockGetScopedClient.mockReturnValue(mockScopedClient);
        savedObjectsClient.bulkUpdate.mockRejectedValue(failure);
        mockGetValidatedTaskInstanceForUpdating.mockImplementation((task) => {
          if (task.id === apiKeyTask.id) {
            throw new Error('validation failed');
          }
          return task;
        });

        await expect(
          store.bulkUpdate([apiKeyTask, credentialTask], {
            validate: false,
            mergeAttributes: false,
            options: { request: mockRequest },
          })
        ).rejects.toBe(failure);
        expect(mockScopedClient.bulkUpdate).toHaveBeenCalledWith([], { refresh: false });
      });
    });

    describe('unrecognized cost', () => {
      // a cost tier added by a newer version of Kibana
      const unrecognizedCostTask = { ...bulkUpdateTask, unrecognizedCost: 'huge' };

      const toSavedObject = (task: typeof bulkUpdateTask, cost?: string) => ({
        id: task.id,
        type: 'task',
        attributes: {
          ...task,
          state: '{"foo":"bar"}',
          params: '{"hello":"world"}',
          ...(cost ? { cost } : {}),
        },
        references: [],
        version: '123',
      });

      test('writes it back as the cost when the whole document is replaced', async () => {
        savedObjectsClient.bulkUpdate.mockResolvedValue({
          saved_objects: [toSavedObject(bulkUpdateTask, 'huge')],
        });

        const result = await store.bulkUpdate([unrecognizedCostTask], {
          validate: false,
          mergeAttributes: false,
        });

        expect(savedObjectsClient.bulkUpdate).toHaveBeenCalledWith(
          [
            {
              id: bulkUpdateTask.id,
              mergeAttributes: false,
              type: 'task',
              version: bulkUpdateTask.version,
              attributes: {
                ...taskInstanceToAttributes(bulkUpdateTask, bulkUpdateTask.id),
                cost: 'huge',
              },
            },
          ],
          { refresh: false }
        );
        expect(result).toEqual([
          asOk(expect.objectContaining({ id: bulkUpdateTask.id, unrecognizedCost: 'huge' })),
        ]);
        expect(result[0]).not.toHaveProperty('value.cost');
      });

      test('does not send it when attributes are merged', async () => {
        savedObjectsClient.bulkUpdate.mockResolvedValue({
          saved_objects: [toSavedObject(bulkUpdateTask, 'huge')],
        });

        await store.bulkUpdate([unrecognizedCostTask], { validate: false });

        expect(savedObjectsClient.bulkUpdate).toHaveBeenCalledWith(
          [
            {
              id: bulkUpdateTask.id,
              mergeAttributes: true,
              type: 'task',
              version: bulkUpdateTask.version,
              attributes: taskInstanceToAttributes(bulkUpdateTask, bulkUpdateTask.id),
            },
          ],
          { refresh: false }
        );
      });

      test('does not replace a cost set on the task', async () => {
        savedObjectsClient.bulkUpdate.mockResolvedValue({
          saved_objects: [toSavedObject(bulkUpdateTask, 'tiny')],
        });

        await store.bulkUpdate([{ ...unrecognizedCostTask, cost: TaskCost.Tiny }], {
          validate: false,
          mergeAttributes: false,
        });

        expect(savedObjectsClient.bulkUpdate).toHaveBeenCalledWith(
          [
            expect.objectContaining({
              attributes: expect.objectContaining({ cost: 'tiny' }),
            }),
          ],
          { refresh: false }
        );
      });
    });
  });

  describe('bulkPartialUpdate', () => {
    let store: TaskStore;
    let esClient: ElasticsearchClientMock;
    const logger = mockLogger();

    beforeAll(() => {
      esClient = elasticsearchServiceMock.createClusterClient().asInternalUser;
      store = new TaskStore({
        logger,
        index: 'tasky',
        taskManagerId: '',
        serializer,
        esClient,
        definitions: taskDefinitions,
        savedObjectsRepository: savedObjectsClient,
        adHocTaskCounter,
        allowReadingInvalidState: false,
        savedObjectsService: coreStart.savedObjects,
        security: coreStart.security,
        getIsSecurityEnabled: () => true,
        executionContext: mockExecutionContextStart,
        apiKeyStrategy: new EsApiKeyStrategy(),
      });
    });

    test(`should return immediately if no docs to update`, async () => {
      await store.bulkPartialUpdate([]);

      expect(mockGetValidatedTaskInstanceForUpdating).not.toHaveBeenCalled();
      expect(esClient.bulk).not.toHaveBeenCalled();
    });

    test(`should perform partial update using esClient`, async () => {
      const task = {
        id: '324242',
        version: 'WzQsMV0=',
        runAt: mockedDate,
        scheduledAt: mockedDate,
        startedAt: null,
        retryAt: null,
        params: { hello: 'world' },
        state: { foo: 'bar' },
        taskType: 'report',
        attempts: 3,
        status: 'idle' as TaskStatus,
        ownerId: 'testtest',
        traceparent: '',
      };

      esClient.bulk.mockResolvedValue({
        errors: false,
        took: 0,
        items: [
          {
            update: {
              _index: '.kibana_task_manager_8.16.0_001',
              _id: 'task:324242',
              _version: 2,
              result: 'updated',
              _shards: { total: 1, successful: 1, failed: 0 },
              _seq_no: 84,
              _primary_term: 1,
              status: 200,
            },
          },
        ],
      });

      const result = await store.bulkPartialUpdate([task]);

      expect(mockGetValidatedTaskInstanceForUpdating).not.toHaveBeenCalled();

      expect(esClient.bulk).toHaveBeenCalledWith({
        body: [
          { update: { _id: 'task:324242', if_primary_term: 1, if_seq_no: 4 } },
          {
            doc: {
              task: {
                attempts: 3,
                ownerId: 'testtest',
                params: '{"hello":"world"}',
                retryAt: null,
                runAt: '2019-02-12T21:01:22.479Z',
                scheduledAt: '2019-02-12T21:01:22.479Z',
                startedAt: null,
                state: '{"foo":"bar"}',
                status: 'idle',
                taskType: 'report',
                traceparent: '',
              },
            },
          },
        ],
        index: 'tasky',
        refresh: false,
      });

      expect(result).toEqual([
        // New version returned after update
        asOk({ ...task, version: 'Wzg0LDFd' }),
      ]);
    });

    test(`should perform partial update with minimal fields`, async () => {
      const task = {
        id: '324242',
        version: 'WzQsMV0=',
        attempts: 3,
      };

      esClient.bulk.mockResolvedValue({
        errors: false,
        took: 0,
        items: [
          {
            update: {
              _index: '.kibana_task_manager_8.16.0_001',
              _id: 'task:324242',
              _version: 2,
              result: 'updated',
              _shards: { total: 1, successful: 1, failed: 0 },
              _seq_no: 84,
              _primary_term: 1,
              status: 200,
            },
          },
        ],
      });

      const result = await store.bulkPartialUpdate([task]);

      expect(mockGetValidatedTaskInstanceForUpdating).not.toHaveBeenCalled();

      expect(esClient.bulk).toHaveBeenCalledWith({
        body: [
          { update: { _id: 'task:324242', if_primary_term: 1, if_seq_no: 4 } },
          { doc: { task: { attempts: 3 } } },
        ],
        index: 'tasky',
        refresh: false,
      });

      // New version returned after update
      expect(result).toEqual([asOk({ ...task, version: 'Wzg0LDFd' })]);
    });

    test(`should store the instance cost as its string form`, async () => {
      const task = {
        id: '324242',
        version: 'WzQsMV0=',
        cost: TaskCost.Tiny,
      };

      esClient.bulk.mockResolvedValue({
        errors: false,
        took: 0,
        items: [
          {
            update: {
              _index: '.kibana_task_manager_8.16.0_001',
              _id: 'task:324242',
              _version: 2,
              result: 'updated',
              _shards: { total: 1, successful: 1, failed: 0 },
              _seq_no: 84,
              _primary_term: 1,
              status: 200,
            },
          },
        ],
      });

      const result = await store.bulkPartialUpdate([task]);

      expect(esClient.bulk).toHaveBeenCalledWith({
        body: [
          { update: { _id: 'task:324242', if_primary_term: 1, if_seq_no: 4 } },
          { doc: { task: { cost: 'tiny' } } },
        ],
        index: 'tasky',
        refresh: false,
      });
      expect(result).toEqual([asOk({ ...task, version: 'Wzg0LDFd' })]);
    });

    test(`should not send the credential fields`, async () => {
      const task = {
        id: '324242',
        version: 'WzQsMV0=',
        attempts: 3,
        credential: {
          type: 'service_account',
          workloadType: 'workflow',
          workloadId: 'workflow-1',
          spaceId: 'default',
          expectedServiceAccountId: null,
        },
        encryptedCredential: 'encrypted-value',
      };

      esClient.bulk.mockResolvedValue({
        errors: false,
        took: 0,
        items: [
          {
            update: {
              _index: '.kibana_task_manager_8.16.0_001',
              _id: 'task:324242',
              _version: 2,
              result: 'updated',
              _shards: { total: 1, successful: 1, failed: 0 },
              _seq_no: 84,
              _primary_term: 1,
              status: 200,
            },
          },
        ],
      });

      await store.bulkPartialUpdate([task]);

      expect(esClient.bulk).toHaveBeenCalledWith({
        body: [
          { update: { _id: 'task:324242', if_primary_term: 1, if_seq_no: 4 } },
          { doc: { task: { attempts: 3 } } },
        ],
        index: 'tasky',
        refresh: false,
      });
    });

    test(`should not send the unrecognized cost`, async () => {
      const task = { id: '324242', version: 'WzQsMV0=', attempts: 3, unrecognizedCost: 'huge' };

      esClient.bulk.mockResolvedValue({
        errors: false,
        took: 0,
        items: [
          {
            update: {
              _index: '.kibana_task_manager_8.16.0_001',
              _id: 'task:324242',
              _version: 2,
              result: 'updated',
              _shards: { total: 1, successful: 1, failed: 0 },
              _seq_no: 84,
              _primary_term: 1,
              status: 200,
            },
          },
        ],
      });

      await store.bulkPartialUpdate([task]);

      expect(esClient.bulk).toHaveBeenCalledWith({
        body: [
          { update: { _id: 'task:324242', if_primary_term: 1, if_seq_no: 4 } },
          { doc: { task: { attempts: 3 } } },
        ],
        index: 'tasky',
        refresh: false,
      });
    });

    test(`should perform partial update with no version`, async () => {
      const task = {
        id: '324242',
        attempts: 3,
      };

      esClient.bulk.mockResolvedValue({
        errors: false,
        took: 0,
        items: [
          {
            update: {
              _index: '.kibana_task_manager_8.16.0_001',
              _id: 'task:324242',
              _version: 2,
              result: 'updated',
              _shards: { total: 1, successful: 1, failed: 0 },
              _seq_no: 84,
              _primary_term: 1,
              status: 200,
            },
          },
        ],
      });

      const result = await store.bulkPartialUpdate([task]);

      expect(mockGetValidatedTaskInstanceForUpdating).not.toHaveBeenCalled();

      expect(esClient.bulk).toHaveBeenCalledWith({
        body: [{ update: { _id: 'task:324242' } }, { doc: { task: { attempts: 3 } } }],
        index: 'tasky',
        refresh: false,
      });

      // New version returned after update
      expect(result).toEqual([asOk({ ...task, version: 'Wzg0LDFd' })]);
    });

    test(`should gracefully handle errors within the response`, async () => {
      const task1 = {
        id: '324242',
        version: 'WzQsMV0=',
        attempts: 3,
      };

      const task2 = {
        id: '45343254',
        version: 'WzQsMV0=',
        status: 'running' as TaskStatus,
      };

      const task3 = {
        id: '7845',
        version: 'WzQsMV0=',
        runAt: mockedDate,
      };

      esClient.bulk.mockResolvedValue({
        errors: false,
        took: 0,
        items: [
          {
            update: {
              _index: '.kibana_task_manager_8.16.0_001',
              _id: 'task:324242',
              _version: 2,
              result: 'updated',
              _shards: { total: 1, successful: 1, failed: 0 },
              _seq_no: 84,
              _primary_term: 1,
              status: 200,
            },
          },
          {
            update: {
              _index: '.kibana_task_manager_8.16.0_001',
              _id: 'task:45343254',
              _version: 2,
              error: {
                type: 'document_missing_exception',
                reason: '[5]: document missing',
                index_uuid: 'aAsFqTI0Tc2W0LCWgPNrOA',
                shard: '0',
                index: '.kibana_task_manager_8.16.0_001',
              },
              status: 404,
            },
          },
          {
            update: {
              _index: '.kibana_task_manager_8.16.0_001',
              _id: 'task:7845',
              _version: 2,
              status: 409,
              error: { type: 'anything', reason: 'some-reason', index: 'some-index' },
            },
          },
        ],
      });

      const result = await store.bulkPartialUpdate([task1, task2, task3]);

      expect(mockGetValidatedTaskInstanceForUpdating).not.toHaveBeenCalled();

      expect(esClient.bulk).toHaveBeenCalledWith({
        body: [
          { update: { _id: 'task:324242', if_primary_term: 1, if_seq_no: 4 } },
          { doc: { task: { attempts: 3 } } },
          { update: { _id: 'task:45343254', if_primary_term: 1, if_seq_no: 4 } },
          { doc: { task: { status: 'running' } } },
          { update: { _id: 'task:7845', if_primary_term: 1, if_seq_no: 4 } },
          { doc: { task: { runAt: mockedDate.toISOString() } } },
        ],
        index: 'tasky',
        refresh: false,
      });

      expect(result).toEqual([
        // New version returned after update
        asOk({ ...task1, version: 'Wzg0LDFd' }),
        asErr({
          type: 'task',
          id: '45343254',
          status: 404,
          error: {
            type: 'document_missing_exception',
            reason: '[5]: document missing',
            index_uuid: 'aAsFqTI0Tc2W0LCWgPNrOA',
            shard: '0',
            index: '.kibana_task_manager_8.16.0_001',
          },
        }),
        asErr({
          type: 'task',
          id: '7845',
          status: 409,
          error: { type: 'anything', reason: 'some-reason', index: 'some-index' },
        }),
      ]);
    });

    test(`should gracefully handle malformed errors within the response`, async () => {
      const task1 = {
        id: '324242',
        version: 'WzQsMV0=',
        attempts: 3,
      };

      const task2 = {
        id: '45343254',
        version: 'WzQsMV0=',
        status: 'running' as TaskStatus,
      };

      esClient.bulk.mockResolvedValue({
        errors: false,
        took: 0,
        items: [
          {
            update: {
              _index: '.kibana_task_manager_8.16.0_001',
              _id: 'task:324242',
              _version: 2,
              result: 'updated',
              _shards: { total: 1, successful: 1, failed: 0 },
              _seq_no: 84,
              _primary_term: 1,
              status: 200,
            },
          },
          {
            update: {
              _index: '.kibana_task_manager_8.16.0_001',
              _version: 2,
              error: {
                type: 'document_missing_exception',
                reason: '[5]: document missing',
                index_uuid: 'aAsFqTI0Tc2W0LCWgPNrOA',
                shard: '0',
                index: '.kibana_task_manager_8.16.0_001',
              },
              status: 404,
            },
          },
        ],
      });

      const result = await store.bulkPartialUpdate([task1, task2]);

      expect(mockGetValidatedTaskInstanceForUpdating).not.toHaveBeenCalled();

      expect(esClient.bulk).toHaveBeenCalledWith({
        body: [
          { update: { _id: 'task:324242', if_primary_term: 1, if_seq_no: 4 } },
          { doc: { task: { attempts: 3 } } },
          { update: { _id: 'task:45343254', if_primary_term: 1, if_seq_no: 4 } },
          { doc: { task: { status: 'running' } } },
        ],
        index: 'tasky',
        refresh: false,
      });

      expect(result).toEqual([
        // New version returned after update
        asOk({ ...task1, version: 'Wzg0LDFd' }),
        asErr({
          type: 'task',
          id: 'unknown',
          error: { type: 'malformed response' },
        }),
      ]);
    });

    test('pushes error from saved objects client to errors$', async () => {
      const task = {
        id: '324242',
        version: 'WzQsMV0=',
        attempts: 3,
      };

      const firstErrorPromise = store.errors$.pipe(first()).toPromise();
      esClient.bulk.mockRejectedValue(new Error('Failure'));
      await expect(store.bulkPartialUpdate([task])).rejects.toThrowErrorMatchingInlineSnapshot(
        `"Failure"`
      );
      expect(await firstErrorPromise).toMatchInlineSnapshot(`[Error: Failure]`);
    });

    test('pushes errors returned by the saved objects client to errors$', async () => {
      const task = {
        id: '324242',
        version: 'WzQsMV0=',
        attempts: 3,
      };

      const firstErrorPromise = store.errors$.pipe(first()).toPromise();

      esClient.bulk.mockResolvedValue({
        errors: true,
        items: [
          {
            update: {
              _id: '1',
              _index: 'test-index',
              status: 403,
              error: { reason: 'Error reason', type: 'cluster_block_exception' },
            },
          },
        ],
        took: 10,
      });

      await store.bulkPartialUpdate([task]);

      expect(await firstErrorPromise).toMatchInlineSnapshot(`[Error: Error reason]`);
    });

    test('pushes errors for the malformed responses to errors$', async () => {
      const task = {
        id: '324242',
        version: 'WzQsMV0=',
        attempts: 3,
      };

      const firstErrorPromise = store.errors$.pipe(first()).toPromise();

      esClient.bulk.mockResolvedValue({
        errors: false,
        items: [
          {
            update: {
              _index: 'test-index',
              status: 200,
            },
          },
        ],
        took: 10,
      });

      await store.bulkPartialUpdate([task]);

      expect(await firstErrorPromise).toMatchInlineSnapshot(`[Error: malformed response]`);
    });

    test('pushes a rejected bulk request to errors$ as a too_many_requests error', async () => {
      const task = {
        id: '324242',
        version: 'WzQsMV0=',
        attempts: 3,
      };
      const requestError = createEsResponseError(429, 'es_rejected_execution_exception');
      const firstError = firstValueFrom(store.errors$);
      esClient.bulk.mockRejectedValue(requestError);

      await expect(store.bulkPartialUpdate([task])).rejects.toBe(requestError);

      const emittedError = await firstError;
      expect(emittedError).toBe(requestError);
      expect(getBackpressureReason(emittedError)).toBe('too_many_requests');
    });

    test('pushes a rejected bulk item to errors$ as a too_many_requests error', async () => {
      const task = {
        id: '324242',
        version: 'WzQsMV0=',
        attempts: 3,
      };
      const firstError = firstValueFrom(store.errors$);
      esClient.bulk.mockResolvedValue({
        errors: true,
        items: [
          {
            update: {
              _id: 'task:324242',
              _index: 'test-index',
              status: 429,
              error: { reason: 'rejected execution', type: 'es_rejected_execution_exception' },
            },
          },
        ],
        took: 10,
      });

      await store.bulkPartialUpdate([task]);

      expect(getBackpressureReason(await firstError)).toBe('too_many_requests');
    });

    test('skips the update with invalid interval', async () => {
      const task1 = {
        id: 'task1',
        version: 'WzQsMV0=',
        runAt: mockedDate,
        scheduledAt: mockedDate,
        startedAt: null,
        retryAt: null,
        params: { hello: 'world' },
        state: { foo: 'bar' },
        taskType: 'report',
        attempts: 3,
        status: 'idle' as TaskStatus,
        ownerId: 'testtest',
        traceparent: '',
      };

      const task2 = {
        id: 'task2',
        version: 'WzQsMV0=',
        runAt: mockedDate,
        scheduledAt: mockedDate,
        startedAt: null,
        retryAt: null,
        params: { hello: 'world' },
        state: { foo: 'bar' },
        taskType: 'report',
        attempts: 3,
        status: 'idle' as TaskStatus,
        ownerId: 'testtest',
        traceparent: '',
        schedule: { interval: 'invalid-interval' },
      };

      esClient.bulk.mockResolvedValue({
        errors: false,
        took: 0,
        items: [
          {
            update: {
              _index: '.kibana_task_manager_8.16.0_001',
              _id: 'task:task1',
              _version: 2,
              result: 'updated',
              _shards: { total: 1, successful: 1, failed: 0 },
              _seq_no: 84,
              _primary_term: 1,
              status: 200,
            },
          },
        ],
      });

      const result = await store.bulkPartialUpdate([task1, task2]);

      expect(mockGetValidatedTaskInstanceForUpdating).not.toHaveBeenCalled();

      expect(esClient.bulk).toHaveBeenCalledWith({
        body: [
          { update: { _id: 'task:task1', if_primary_term: 1, if_seq_no: 4 } },
          {
            doc: {
              task: {
                attempts: 3,
                ownerId: 'testtest',
                params: '{"hello":"world"}',
                retryAt: null,
                runAt: '2019-02-12T21:01:22.479Z',
                scheduledAt: '2019-02-12T21:01:22.479Z',
                startedAt: null,
                state: '{"foo":"bar"}',
                status: 'idle',
                taskType: 'report',
                traceparent: '',
              },
            },
          },
        ],
        index: 'tasky',
        refresh: false,
      });

      expect(result).toEqual([
        // New version returned after update
        asOk({ ...task1, version: 'Wzg0LDFd' }),
      ]);

      expect(logger.error).toHaveBeenCalledWith(
        '[TaskStore] Invalid interval "invalid-interval". Task task2 will not be updated.'
      );
    });

    test(`should strip apiKey and uiamApiKey from partial update body so they are never persisted via raw esClient.bulk`, async () => {
      const task = {
        id: '324242',
        version: 'WzQsMV0=',
        attempts: 3,
        apiKey: 'should-not-be-persisted-as-plaintext',
        uiamApiKey: 'essu_should-not-be-persisted-as-plaintext',
        userScope: {
          apiKeyId: 'api-key-id',
          uiamApiKeyId: 'uiam-api-key-id',
          apiKeyCreatedByUser: false,
          spaceId: asSpaceId('default'),
        },
      } as PartialConcreteTaskInstance;

      esClient.bulk.mockResolvedValue({
        errors: false,
        took: 0,
        items: [
          {
            update: {
              _index: '.kibana_task_manager_8.16.0_001',
              _id: 'task:324242',
              _version: 2,
              result: 'updated',
              _shards: { total: 1, successful: 1, failed: 0 },
              _seq_no: 84,
              _primary_term: 1,
              status: 200,
            },
          },
        ],
      });

      await store.bulkPartialUpdate([task]);

      expect(esClient.bulk).toHaveBeenCalledWith({
        body: [
          { update: { _id: 'task:324242', if_primary_term: 1, if_seq_no: 4 } },
          { doc: { task: { attempts: 3 } } },
        ],
        index: 'tasky',
        refresh: false,
      });

      const [[bulkArgs]] = esClient.bulk.mock.calls;
      const serialized = JSON.stringify(bulkArgs);
      expect(serialized).not.toContain('should-not-be-persisted-as-plaintext');
      expect(serialized).not.toContain('essu_');
      expect(serialized).not.toContain('userScope');
      expect(serialized).not.toContain('apiKey');
      expect(serialized).not.toContain('uiamApiKey');
    });

    test(`maps each result to its own doc when two partial updates target the same task id`, async () => {
      // All runners share one BufferedTaskStore, so partial updates for the same task
      // id can be batched together; each result must echo its own doc, not the first.
      const finishingUpdate: PartialConcreteTaskInstance = {
        id: 'task_dup',
        version: 'WzQsMV0=',
        status: 'idle' as TaskStatus,
        runAt: mockedDate,
        startedAt: null,
        retryAt: null,
        ownerId: null,
      };
      const retryAtUpdate: PartialConcreteTaskInstance = {
        id: 'task_dup',
        retryAt: mockedDate,
      };

      esClient.bulk.mockResolvedValue({
        errors: false,
        took: 0,
        items: [
          {
            update: {
              _index: '.kibana_task_manager_8.16.0_001',
              _id: 'task:task_dup',
              _version: 2,
              result: 'updated',
              _shards: { total: 1, successful: 1, failed: 0 },
              _seq_no: 84,
              _primary_term: 1,
              status: 200,
            },
          },
          {
            update: {
              _index: '.kibana_task_manager_8.16.0_001',
              _id: 'task:task_dup',
              _version: 3,
              result: 'updated',
              _shards: { total: 1, successful: 1, failed: 0 },
              _seq_no: 85,
              _primary_term: 1,
              status: 200,
            },
          },
        ],
      });

      const result = await store.bulkPartialUpdate([finishingUpdate, retryAtUpdate]);

      expect(result[0]).toMatchObject({
        value: { id: 'task_dup', status: 'idle', startedAt: null, retryAt: null },
      });
      // If the retryAt-only update inherits the finishing update's `startedAt: null`,
      // the long-running retryAt updater builds a ready-to-run instance with a null
      // startedAt, which later crashes the poll cycle.
      expect(result[1]).toMatchObject({ value: { id: 'task_dup', retryAt: mockedDate } });
      expect(result[1]).not.toMatchObject({ value: { startedAt: null } });
    });
  });

  describe('remove', () => {
    let store: TaskStore;
    let esClient: ElasticsearchClientMock;
    const mockApiKey = Buffer.from('apiKeyId:apiKey').toString('base64');
    const logger = mockLogger();
    const mockTask = {
      id: 'task1',
      type: 'test',
      attributes: {
        attempts: 0,
        params: '{"hello":"world"}',
        retryAt: null,
        runAt: '2019-02-12T21:01:22.479Z',
        scheduledAt: '2019-02-12T21:01:22.479Z',
        startedAt: null,
        state: '{"foo":"bar"}',
        stateVersion: 1,
        status: 'idle',
        taskType: 'report',
        traceparent: 'apmTraceparent',
        partition: 225,
        apiKey: mockApiKey,
        userScope: {
          apiKeyId: 'apiKeyId',
          apiKeyCreatedBy: 'testUser',
          spaceId: brandSpaceId('testSpace'),
        },
      },
      references: [],
      version: '123',
    };
    const serviceAccountTask = {
      ...mockTask,
      id: 'serviceAccountTask1',
      attributes: {
        ..._.omit(mockTask.attributes, 'apiKey', 'userScope'),
        credential: serviceAccountCredential,
        encryptedCredential: 'encrypted-value',
      },
    };

    beforeEach(() => {
      (coreStart.savedObjects.getUnsafeInternalClient as jest.Mock).mockReturnValue(
        invalidationSoClientMock
      );
      esClient = elasticsearchServiceMock.createClusterClient().asInternalUser;
      store = new TaskStore({
        logger,
        index: 'tasky',
        taskManagerId: '',
        serializer,
        esClient,
        definitions: taskDefinitions,
        savedObjectsRepository: savedObjectsClient,
        adHocTaskCounter,
        allowReadingInvalidState: false,
        savedObjectsService: coreStart.savedObjects,
        security: coreStart.security,
        canEncryptSavedObjects: true,
        getIsSecurityEnabled: () => true,
        executionContext: mockExecutionContextStart,
        apiKeyStrategy: new EsApiKeyStrategy(),
      });

      esoClient.createPointInTimeFinderDecryptedAsInternalUser = jest.fn().mockResolvedValue({
        close: jest.fn(),
        find: function* asyncGenerator() {
          yield { saved_objects: [mockTask] };
        },
      });

      store.registerEncryptedSavedObjectsClient(esoClient);
    });

    test('removes the task with the specified id', async () => {
      savedObjectsClient.get.mockResolvedValueOnce(mockTask);
      const id = randomId();
      const result = await store.remove(id);
      expect(result).toBeUndefined();
      expect(savedObjectsClient.delete).toHaveBeenCalledWith('task', id, { refresh: false });
    });

    test('invalidates API key of task with api key', async () => {
      savedObjectsClient.get.mockResolvedValueOnce(mockTask);
      const id = 'task1';
      const result = await store.remove(id);
      expect(result).toBeUndefined();
      expect(savedObjectsClient.delete).toHaveBeenCalledWith('task', id, { refresh: false });
      expect(invalidationSoClientMock.bulkCreate).toHaveBeenCalledWith([
        {
          attributes: { apiKeyId: 'apiKeyId', createdAt: expect.any(String) },
          type: 'api_key_to_invalidate',
        },
      ]);
    });

    test('does not mark anything for invalidation when the task runs as a service account', async () => {
      savedObjectsClient.get.mockResolvedValueOnce(serviceAccountTask);
      await store.remove(serviceAccountTask.id);
      expect(savedObjectsClient.delete).toHaveBeenCalledWith('task', serviceAccountTask.id, {
        refresh: false,
      });
      expect(invalidationSoClientMock.bulkCreate).not.toHaveBeenCalled();
    });

    test('does not retry a conditional deletion after a newer workflow save', async () => {
      const { id } = mockTask;
      savedObjectsClient.get
        .mockResolvedValueOnce({ ...mockTask, version: 'WzEwLDJd' })
        .mockResolvedValueOnce({ ...mockTask, version: 'WzExLDJd' });
      esClient.delete.mockRejectedValueOnce(createEsResponseError(409, 'version_conflict'));
      serializer.generateRawId.mockReturnValueOnce(`task:${id}`);
      const shouldRemove = jest.fn().mockResolvedValueOnce(true).mockResolvedValueOnce(false);

      await store.remove(id, shouldRemove);

      expect(esClient.delete).toHaveBeenCalledTimes(1);
      expect(esClient.delete).toHaveBeenCalledWith({
        index: 'tasky',
        id: `task:${id}`,
        if_seq_no: 10,
        if_primary_term: 2,
        refresh: false,
      });
      expect(shouldRemove).toHaveBeenCalledTimes(2);
      expect(savedObjectsClient.get).toHaveBeenCalledTimes(2);
      expect(invalidationSoClientMock.bulkCreate).not.toHaveBeenCalled();
    });

    test('marks the removed task credential for invalidation after conditional deletion', async () => {
      savedObjectsClient.get.mockResolvedValueOnce({ ...mockTask, version: 'WzEwLDJd' });
      serializer.generateRawId.mockReturnValueOnce(`task:${mockTask.id}`);

      await store.remove(mockTask.id, async () => true);

      expect(esClient.delete).toHaveBeenCalledTimes(1);
      expect(invalidationSoClientMock.bulkCreate).toHaveBeenCalledWith([
        {
          attributes: { apiKeyId: 'apiKeyId', createdAt: expect.any(String) },
          type: 'api_key_to_invalidate',
        },
      ]);
    });

    test('pushes error from saved objects client to errors$', async () => {
      savedObjectsClient.get.mockResolvedValueOnce(mockTask);
      const firstErrorPromise = store.errors$.pipe(first()).toPromise();
      savedObjectsClient.delete.mockRejectedValue(new Error('Failure'));
      await expect(store.remove(randomId())).rejects.toThrowErrorMatchingInlineSnapshot(
        `"Failure"`
      );
      expect(await firstErrorPromise).toMatchInlineSnapshot(`[Error: Failure]`);
    });
  });

  describe('bulkRemove', () => {
    let store: TaskStore;
    const mockApiKey1 = Buffer.from('apiKeyId1:apiKey').toString('base64');
    const mockApiKey2 = Buffer.from('apiKeyId2:apiKey').toString('base64');
    const logger = mockLogger();
    const mockTask1 = {
      id: 'task1',
      type: 'test',
      attributes: {
        attempts: 0,
        params: '{"hello":"world"}',
        retryAt: null,
        runAt: '2019-02-12T21:01:22.479Z',
        scheduledAt: '2019-02-12T21:01:22.479Z',
        startedAt: null,
        state: '{"foo":"bar"}',
        stateVersion: 1,
        status: 'idle',
        taskType: 'report',
        traceparent: 'apmTraceparent',
        partition: 225,
        apiKey: mockApiKey1,
        userScope: {
          apiKeyId: 'apiKeyId1',
          apiKeyCreatedBy: 'testUser',
          spaceId: brandSpaceId('testSpace'),
        },
      },
      references: [],
      version: '123',
    };

    const mockTask2 = {
      id: 'task2',
      type: 'test',
      attributes: {
        attempts: 0,
        params: '{"hello":"world"}',
        retryAt: null,
        runAt: '2019-02-12T21:01:22.479Z',
        scheduledAt: '2019-02-12T21:01:22.479Z',
        startedAt: null,
        state: '{"foo":"bar"}',
        stateVersion: 1,
        status: 'idle',
        taskType: 'report',
        traceparent: 'apmTraceparent',
        partition: 225,
        apiKey: mockApiKey2,
        userScope: {
          apiKeyId: 'apiKeyId2',
          apiKeyCreatedBy: 'testUser',
          spaceId: brandSpaceId('testSpace'),
        },
      },
      references: [],
      version: '123',
    };

    const serviceAccountTask = {
      ...mockTask1,
      id: 'serviceAccountTask1',
      attributes: {
        ..._.omit(mockTask1.attributes, 'apiKey', 'userScope'),
        credential: serviceAccountCredential,
        encryptedCredential: 'encrypted-value',
      },
    };

    const tasksIdsToDelete = [randomId(), randomId()];

    beforeEach(() => {
      (coreStart.savedObjects.getUnsafeInternalClient as jest.Mock).mockReturnValue(
        invalidationSoClientMock
      );
      store = new TaskStore({
        logger,
        index: 'tasky',
        taskManagerId: '',
        serializer,
        esClient: elasticsearchServiceMock.createClusterClient().asInternalUser,
        definitions: taskDefinitions,
        savedObjectsRepository: savedObjectsClient,
        adHocTaskCounter,
        allowReadingInvalidState: false,
        savedObjectsService: coreStart.savedObjects,
        security: coreStart.security,
        canEncryptSavedObjects: true,
        getIsSecurityEnabled: () => true,
        executionContext: mockExecutionContextStart,
        apiKeyStrategy: new EsApiKeyStrategy(),
      });

      esoClient.createPointInTimeFinderDecryptedAsInternalUser = jest.fn().mockResolvedValue({
        close: jest.fn(),
        find: function* asyncGenerator() {
          yield { saved_objects: [mockTask1, mockTask2] };
        },
      });

      store.registerEncryptedSavedObjectsClient(esoClient);
    });

    test('removes the tasks with the specified ids', async () => {
      savedObjectsClient.bulkGet.mockResolvedValueOnce({
        saved_objects: [mockTask1, mockTask2],
      });
      const result = await store.bulkRemove(tasksIdsToDelete);
      expect(result).toBeUndefined();
      expect(savedObjectsClient.bulkDelete).toHaveBeenCalledWith(
        [
          { type: 'task', id: tasksIdsToDelete[0] },
          { type: 'task', id: tasksIdsToDelete[1] },
        ],
        { refresh: false }
      );
    });

    test('bulk marks API keys for invalidation for tasks with API keys', async () => {
      savedObjectsClient.bulkGet.mockResolvedValueOnce({
        saved_objects: [mockTask1, mockTask2],
      });
      const result = await store.bulkRemove(['task1', 'task2']);
      expect(result).toBeUndefined();
      expect(invalidationSoClientMock.bulkCreate).toHaveBeenCalledWith([
        {
          attributes: { apiKeyId: 'apiKeyId1', createdAt: expect.any(String) },
          type: 'api_key_to_invalidate',
        },
        {
          attributes: { apiKeyId: 'apiKeyId2', createdAt: expect.any(String) },
          type: 'api_key_to_invalidate',
        },
      ]);
    });

    test('does not mark anything for invalidation when only service account tasks are removed', async () => {
      savedObjectsClient.bulkGet.mockResolvedValueOnce({
        saved_objects: [serviceAccountTask],
      });
      await store.bulkRemove([serviceAccountTask.id]);
      expect(savedObjectsClient.bulkDelete).toHaveBeenCalledWith(
        [{ type: 'task', id: serviceAccountTask.id }],
        { refresh: false }
      );
      expect(invalidationSoClientMock.bulkCreate).not.toHaveBeenCalled();
    });

    test('marks only the API key of the API key task when removed with a service account task', async () => {
      savedObjectsClient.bulkGet.mockResolvedValueOnce({
        saved_objects: [mockTask1, serviceAccountTask],
      });
      await store.bulkRemove([mockTask1.id, serviceAccountTask.id]);
      expect(savedObjectsClient.bulkDelete).toHaveBeenCalledWith(
        [
          { type: 'task', id: mockTask1.id },
          { type: 'task', id: serviceAccountTask.id },
        ],
        { refresh: false }
      );
      expect(invalidationSoClientMock.bulkCreate).toHaveBeenCalledWith([
        {
          attributes: { apiKeyId: 'apiKeyId1', createdAt: expect.any(String) },
          type: 'api_key_to_invalidate',
        },
      ]);
    });

    test('pushes error from saved objects client to errors$', async () => {
      savedObjectsClient.bulkGet.mockResolvedValueOnce({
        saved_objects: [mockTask1, mockTask2],
      });
      const firstErrorPromise = store.errors$.pipe(first()).toPromise();
      savedObjectsClient.bulkDelete.mockRejectedValue(new Error('Failure'));
      await expect(store.bulkRemove(tasksIdsToDelete)).rejects.toThrowErrorMatchingInlineSnapshot(
        `"Failure"`
      );
      expect(await firstErrorPromise).toMatchInlineSnapshot(`[Error: Failure]`);
    });

    test('removes nothing when a task has invalid JSON', async () => {
      savedObjectsClient.bulkGet.mockResolvedValueOnce({
        saved_objects: [
          mockTask1,
          { ...mockTask2, attributes: { ...mockTask2.attributes, params: '{invalid' } },
        ],
      });
      await expect(store.bulkRemove(['task1', 'task2'])).rejects.toThrow(
        `Task "task2"'s params field has invalid JSON: {invalid`
      );
      expect(invalidationSoClientMock.bulkCreate).not.toHaveBeenCalled();
      expect(savedObjectsClient.bulkDelete).not.toHaveBeenCalled();
    });

    test('removes nothing when the API keys cannot be decrypted', async () => {
      savedObjectsClient.bulkGet.mockResolvedValueOnce({
        saved_objects: [mockTask1, mockTask2],
      });
      esoClient.createPointInTimeFinderDecryptedAsInternalUser = jest
        .fn()
        .mockRejectedValue(new Error('Decryption unavailable'));
      await expect(store.bulkRemove(['task1', 'task2'])).rejects.toThrow('Decryption unavailable');
      expect(invalidationSoClientMock.bulkCreate).not.toHaveBeenCalled();
      expect(savedObjectsClient.bulkDelete).not.toHaveBeenCalled();
    });

    test('marks API keys for invalidation when task has uiamApiKey but no apiKey', async () => {
      const getApiKeyIdsForInvalidation = jest
        .fn()
        .mockReturnValue([{ apiKeyId: 'uiamApiKeyId', uiamApiKey: 'essu_uiam-api-key' }]);
      const markForInvalidation = jest.fn().mockResolvedValue(undefined);
      const spyStrategy = {
        shouldGrantUiam: true,
        typeToUse: 'uiam',
        grantApiKeys: jest.fn(),
        getApiKeyForFakeRequest: jest.fn(),
        getApiKeyIdsForInvalidation,
        markForInvalidation,
      };

      const uiamOnlyStore = new TaskStore({
        logger,
        index: 'tasky',
        taskManagerId: '',
        serializer,
        esClient: elasticsearchServiceMock.createClusterClient().asInternalUser,
        definitions: taskDefinitions,
        savedObjectsRepository: savedObjectsClient,
        adHocTaskCounter,
        allowReadingInvalidState: false,
        savedObjectsService: coreStart.savedObjects,
        security: coreStart.security,
        canEncryptSavedObjects: true,
        getIsSecurityEnabled: () => true,
        executionContext: mockExecutionContextStart,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        apiKeyStrategy: spyStrategy as any,
      });

      const uiamOnlyTask = {
        id: 'task-uiam-only',
        type: 'task',
        attributes: {
          attempts: 0,
          params: '{"hello":"world"}',
          retryAt: null,
          runAt: '2019-02-12T21:01:22.479Z',
          scheduledAt: '2019-02-12T21:01:22.479Z',
          startedAt: null,
          state: '{"foo":"bar"}',
          stateVersion: 1,
          status: 'idle',
          taskType: 'report',
          traceparent: 'apmTraceparent',
          partition: 225,
          uiamApiKey: 'essu_uiam-api-key',
          userScope: {
            apiKeyId: 'apiKeyId',
            uiamApiKeyId: 'uiamApiKeyId',
            apiKeyCreatedByUser: false,
            spaceId: brandSpaceId('testSpace'),
          },
        },
        references: [],
        version: '123',
      };

      esoClient.createPointInTimeFinderDecryptedAsInternalUser = jest.fn().mockResolvedValue({
        close: jest.fn(),
        find: function* asyncGenerator() {
          yield { saved_objects: [uiamOnlyTask] };
        },
      });

      uiamOnlyStore.registerEncryptedSavedObjectsClient(esoClient);

      savedObjectsClient.bulkGet.mockResolvedValueOnce({
        saved_objects: [uiamOnlyTask],
      });

      await uiamOnlyStore.bulkRemove(['task-uiam-only']);

      expect(getApiKeyIdsForInvalidation).toHaveBeenCalledTimes(1);
      const [[calledWith]] = getApiKeyIdsForInvalidation.mock.calls;
      expect(calledWith).toMatchObject({
        id: 'task-uiam-only',
        uiamApiKey: 'essu_uiam-api-key',
      });
      expect(calledWith.apiKey).toBeUndefined();
      expect(markForInvalidation).toHaveBeenCalledWith(
        [{ apiKeyId: 'uiamApiKeyId', uiamApiKey: 'essu_uiam-api-key' }],
        expect.anything(),
        expect.anything()
      );
    });
  });

  describe('get', () => {
    let store: TaskStore;

    beforeAll(() => {
      store = new TaskStore({
        logger: mockLogger(),
        index: 'tasky',
        taskManagerId: '',
        serializer,
        esClient: elasticsearchServiceMock.createClusterClient().asInternalUser,
        definitions: taskDefinitions,
        savedObjectsRepository: savedObjectsClient,
        adHocTaskCounter,
        allowReadingInvalidState: false,
        savedObjectsService: coreStart.savedObjects,
        security: coreStart.security,
        getIsSecurityEnabled: () => true,
        executionContext: mockExecutionContextStart,
        apiKeyStrategy: new EsApiKeyStrategy(),
      });
    });

    test('gets the task with the specified id', async () => {
      const task = {
        runAt: mockedDate,
        scheduledAt: mockedDate,
        startedAt: null,
        retryAt: null,
        id: randomId(),
        params: { hello: 'world' },
        state: { foo: 'bar' },
        stateVersion: 1,
        taskType: 'report',
        attempts: 3,
        status: 'idle' as TaskStatus,
        version: '123',
        ownerId: null,
      };

      savedObjectsClient.get.mockImplementation(async (type: string, objectId: string) => ({
        id: objectId,
        type,
        attributes: {
          ..._.omit(task, 'id'),
          ..._.mapValues(_.pick(task, ['params', 'state']), (value) => JSON.stringify(value)),
        },
        references: [],
        version: '123',
      }));

      const result = await store.get(task.id);

      expect(result).toEqual(task);

      expect(savedObjectsClient.get).toHaveBeenCalledWith('task', task.id);
    });

    function mockStoredCost(cost: string) {
      savedObjectsClient.get.mockImplementation(async (type: string, objectId: string) => ({
        id: objectId,
        type,
        attributes: {
          runAt: mockedDate,
          scheduledAt: mockedDate,
          startedAt: null,
          retryAt: null,
          params: '{}',
          state: '{}',
          taskType: 'report',
          attempts: 0,
          status: 'idle',
          ownerId: null,
          cost,
        },
        references: [],
        version: '123',
      }));
    }

    test('returns the stored cost as a TaskCost', async () => {
      mockStoredCost('extralarge');

      const result = await store.get(randomId());

      expect(result.cost).toEqual(TaskCost.ExtraLarge);
    });

    test('returns a stored cost that it does not recognize as unrecognizedCost', async () => {
      // a cost tier added by a newer version of Kibana
      mockStoredCost('huge');

      const result = await store.get(randomId());

      expect(result).not.toHaveProperty('cost');
      expect(result.unrecognizedCost).toEqual('huge');
    });

    test('pushes error from saved objects client to errors$', async () => {
      const firstErrorPromise = store.errors$.pipe(first()).toPromise();
      savedObjectsClient.get.mockRejectedValue(new Error('Failure'));
      await expect(store.get(randomId())).rejects.toThrowErrorMatchingInlineSnapshot(`"Failure"`);
      expect(await firstErrorPromise).toMatchInlineSnapshot(`[Error: Failure]`);
    });
  });

  describe('taskExists', () => {
    let store: TaskStore;

    beforeAll(() => {
      store = new TaskStore({
        logger: mockLogger(),
        index: 'tasky',
        taskManagerId: '',
        serializer,
        esClient: elasticsearchServiceMock.createClusterClient().asInternalUser,
        definitions: taskDefinitions,
        savedObjectsRepository: savedObjectsClient,
        adHocTaskCounter,
        allowReadingInvalidState: false,
        savedObjectsService: coreStart.savedObjects,
        security: coreStart.security,
        getIsSecurityEnabled: () => true,
        executionContext: mockExecutionContextStart,
        apiKeyStrategy: new EsApiKeyStrategy(),
      });

      store.registerEncryptedSavedObjectsClient(esoClient);
    });

    test('returns true without decrypting the task when it exists', async () => {
      savedObjectsClient.get.mockResolvedValueOnce({
        id: 'id',
        type: 'task',
        attributes: {},
        references: [],
        version: '123',
      });

      await expect(store.taskExists('id')).resolves.toBe(true);

      expect(savedObjectsClient.get).toHaveBeenCalledWith('task', 'id');
      expect(esoClient.createPointInTimeFinderDecryptedAsInternalUser).not.toHaveBeenCalled();
    });

    test('returns false when the task does not exist', async () => {
      savedObjectsClient.get.mockRejectedValueOnce(
        SavedObjectsErrorHelpers.createGenericNotFoundError('task', 'id')
      );

      await expect(store.taskExists('id')).resolves.toBe(false);
    });

    test('pushes any other error from saved objects client to errors$', async () => {
      const firstErrorPromise = store.errors$.pipe(first()).toPromise();
      savedObjectsClient.get.mockRejectedValueOnce(new Error('Failure'));

      await expect(store.taskExists('id')).rejects.toThrow('Failure');
      expect(await firstErrorPromise).toMatchInlineSnapshot(`[Error: Failure]`);
    });
  });

  describe('getCredential', () => {
    let store: TaskStore;

    beforeAll(() => {
      store = new TaskStore({
        logger: mockLogger(),
        index: 'tasky',
        taskManagerId: '',
        serializer,
        esClient: elasticsearchServiceMock.createClusterClient().asInternalUser,
        definitions: taskDefinitions,
        savedObjectsRepository: savedObjectsClient,
        adHocTaskCounter,
        allowReadingInvalidState: false,
        savedObjectsService: coreStart.savedObjects,
        security: coreStart.security,
        getIsSecurityEnabled: () => true,
        executionContext: mockExecutionContextStart,
        apiKeyStrategy: new EsApiKeyStrategy(),
      });

      store.registerEncryptedSavedObjectsClient(esoClient);
    });

    test.each([
      ['the stored credential', { credential: serviceAccountCredential }, serviceAccountCredential],
      ['undefined for a task without a credential', {}, undefined],
    ])('returns %s without decrypting the task', async (description, attributes, expected) => {
      savedObjectsClient.get.mockResolvedValueOnce({
        id: 'id',
        type: 'task',
        attributes,
        references: [],
        version: '123',
      });

      await expect(store.getCredential('id')).resolves.toEqual(expected);

      expect(savedObjectsClient.get).toHaveBeenCalledWith('task', 'id');
      expect(esoClient.getDecryptedAsInternalUser).not.toHaveBeenCalled();
    });

    test('throws a not found error without pushing it to errors$', async () => {
      const errors = jest.fn();
      const subscription = store.errors$.subscribe(errors);
      savedObjectsClient.get.mockRejectedValueOnce(
        SavedObjectsErrorHelpers.createGenericNotFoundError('task', 'id')
      );

      await expect(store.getCredential('id')).rejects.toMatchObject({
        output: { statusCode: 404 },
      });

      subscription.unsubscribe();
      expect(errors).not.toHaveBeenCalled();
    });

    test('pushes any other error from saved objects client to errors$', async () => {
      const firstErrorPromise = store.errors$.pipe(first()).toPromise();
      savedObjectsClient.get.mockRejectedValueOnce(new Error('Failure'));

      await expect(store.getCredential('id')).rejects.toThrow('Failure');
      expect(await firstErrorPromise).toMatchInlineSnapshot(`[Error: Failure]`);
    });
  });

  describe('getVerifiedCredential', () => {
    const encryptionError = new Error('Unable to decrypt attribute "encryptedCredential"');
    const isEncryptionError = (error: Error) => error === encryptionError;

    const createStore = (canEncryptSavedObjects: boolean) =>
      new TaskStore({
        logger: mockLogger(),
        index: 'tasky',
        taskManagerId: '',
        serializer,
        esClient: elasticsearchServiceMock.createClusterClient().asInternalUser,
        definitions: taskDefinitions,
        savedObjectsRepository: savedObjectsClient,
        adHocTaskCounter,
        allowReadingInvalidState: false,
        savedObjectsService: coreStart.savedObjects,
        security: coreStart.security,
        canEncryptSavedObjects,
        getIsSecurityEnabled: () => true,
        executionContext: mockExecutionContextStart,
        apiKeyStrategy: new EsApiKeyStrategy(),
      });

    let store: TaskStore;

    beforeEach(() => {
      store = createStore(true);
      store.registerEncryptedSavedObjectsClient(esoClient, isEncryptionError);
    });

    const mockDecryptedTask = (attributes: Record<string, unknown>) =>
      esoClient.getDecryptedAsInternalUser.mockResolvedValueOnce({
        id: 'id',
        type: 'task',
        attributes,
        references: [],
        version: '123',
      });

    test('returns the credential of the decrypted task', async () => {
      mockDecryptedTask({ credential: serviceAccountCredential, encryptedCredential: 'canary' });

      await expect(store.getVerifiedCredential('id')).resolves.toEqual(
        asOk(serviceAccountCredential)
      );

      expect(esoClient.getDecryptedAsInternalUser).toHaveBeenCalledWith('task', 'id');
    });

    test('returns an error without pushing it to errors$ when decryption fails', async () => {
      const errors = jest.fn();
      const subscription = store.errors$.subscribe(errors);
      esoClient.getDecryptedAsInternalUser.mockRejectedValueOnce(encryptionError);

      await expect(store.getVerifiedCredential('id')).resolves.toEqual(
        asErr(
          new Error(
            'Task credential failed its integrity check: Unable to decrypt attribute "encryptedCredential"'
          )
        )
      );

      subscription.unsubscribe();
      expect(errors).not.toHaveBeenCalled();
    });

    test.each([
      ['credential', { encryptedCredential: 'canary' }],
      ['encryptedCredential', { credential: serviceAccountCredential }],
    ])('returns an error when the task has no %s', async (_description, attributes) => {
      mockDecryptedTask(attributes);

      await expect(store.getVerifiedCredential('id')).resolves.toEqual(
        asErr(new Error('Task credential failed its integrity check: the credential is incomplete'))
      );
    });

    test('throws a not found error without pushing it to errors$', async () => {
      const errors = jest.fn();
      const subscription = store.errors$.subscribe(errors);
      esoClient.getDecryptedAsInternalUser.mockRejectedValueOnce(
        SavedObjectsErrorHelpers.createGenericNotFoundError('task', 'id')
      );

      await expect(store.getVerifiedCredential('id')).rejects.toMatchObject({
        output: { statusCode: 404 },
      });

      subscription.unsubscribe();
      expect(errors).not.toHaveBeenCalled();
    });

    test('pushes any other error to errors$', async () => {
      const firstErrorPromise = store.errors$.pipe(first()).toPromise();
      esoClient.getDecryptedAsInternalUser.mockRejectedValueOnce(new Error('Failure'));

      await expect(store.getVerifiedCredential('id')).rejects.toThrow('Failure');
      expect(await firstErrorPromise).toMatchInlineSnapshot(`[Error: Failure]`);
    });

    test.each([
      [
        'saved objects cannot be encrypted',
        () => {
          const unableToEncryptStore = createStore(false);
          unableToEncryptStore.registerEncryptedSavedObjectsClient(esoClient, isEncryptionError);
          return unableToEncryptStore;
        },
      ],
      [
        'the client was registered without the encryption error predicate',
        () => {
          const noPredicateStore = createStore(true);
          noPredicateStore.registerEncryptedSavedObjectsClient(esoClient);
          return noPredicateStore;
        },
      ],
      ['the client was not registered', () => createStore(true)],
    ])('throws without reading the task when %s', async (_description, getStore) => {
      await expect(getStore().getVerifiedCredential('id')).rejects.toThrow(
        'Unable to verify the task credential because the Encrypted Saved Objects plugin has not been registered or is missing encryption key.'
      );

      expect(esoClient.getDecryptedAsInternalUser).not.toHaveBeenCalled();
    });

    test('keeps the encryption error predicate when the client is registered again without one', async () => {
      store.registerEncryptedSavedObjectsClient(esoClient);
      esoClient.getDecryptedAsInternalUser.mockRejectedValueOnce(encryptionError);

      await expect(store.getVerifiedCredential('id')).resolves.toEqual(
        asErr(
          new Error(
            'Task credential failed its integrity check: Unable to decrypt attribute "encryptedCredential"'
          )
        )
      );
    });
  });

  describe('bulkGet', () => {
    let store: TaskStore;

    beforeAll(() => {
      store = new TaskStore({
        logger: mockLogger(),
        index: 'tasky',
        taskManagerId: '',
        serializer,
        esClient: elasticsearchServiceMock.createClusterClient().asInternalUser,
        definitions: taskDefinitions,
        savedObjectsRepository: savedObjectsClient,
        adHocTaskCounter,
        allowReadingInvalidState: false,
        savedObjectsService: coreStart.savedObjects,
        security: coreStart.security,
        getIsSecurityEnabled: () => true,
        executionContext: mockExecutionContextStart,
        apiKeyStrategy: new EsApiKeyStrategy(),
      });
    });

    test('gets a task specified by id', async () => {
      savedObjectsClient.bulkGet.mockResolvedValue({ saved_objects: [] });
      await store.bulkGet(['1', '2']);
      expect(savedObjectsClient.bulkGet).toHaveBeenCalledWith([
        { type: 'task', id: '1' },
        { type: 'task', id: '2' },
      ]);
    });

    test('returns error when task not found', async () => {
      savedObjectsClient.bulkGet.mockResolvedValue({
        saved_objects: [
          {
            type: 'task',
            id: '1',
            attributes: {},
            references: [],
            error: {
              error: 'Oh no',
              message: 'Oh no',
              statusCode: 404,
            },
          },
        ],
      });
      const result = await store.bulkGet(['1']);
      expect(result).toEqual([
        asErr({
          type: 'task',
          id: '1',
          error: {
            error: 'Oh no',
            message: 'Oh no',
            statusCode: 404,
          },
        }),
      ]);
    });

    test('pushes error from saved objects client to errors$', async () => {
      const firstErrorPromise = store.errors$.pipe(first()).toPromise();
      savedObjectsClient.bulkGet.mockRejectedValue(new Error('Failure'));
      await expect(store.bulkGet([randomId()])).rejects.toThrowErrorMatchingInlineSnapshot(
        `"Failure"`
      );
      expect(await firstErrorPromise).toMatchInlineSnapshot(`[Error: Failure]`);
    });

    describe('API key decryption', () => {
      let esClient: ElasticsearchClientMock;
      let logger: ReturnType<typeof mockLogger>;
      let decryptingStore: TaskStore;

      const taskWithApiKey = (id: string, apiKey: string) => ({
        type: 'task',
        id,
        version: '123',
        references: [],
        attributes: {
          taskType: 'report',
          params: '{}',
          state: '{}',
          traceparent: '',
          attempts: 0,
          status: TaskStatus.Idle,
          scheduledAt: '2019-02-12T21:01:22.479Z',
          startedAt: null,
          retryAt: null,
          runAt: '2019-02-12T21:01:22.479Z',
          ownerId: null,
          apiKey,
          userScope: {
            apiKeyId: 'EJYCtpUBGuyFd3FroZmZ',
            spaceId: asSpaceId('default'),
            apiKeyCreatedByUser: false,
          },
        },
      });

      // Each call to the decrypting finder yields the next batch, so a test can describe a
      // first search that misses a key and a post-refresh search that finds it.
      const mockDecryptedApiKeys = (
        batches: Array<Record<string, string>>,
        apiKeyId = 'EJYCtpUBGuyFd3FroZmZ'
      ) => {
        let callCount = 0;
        esoClient.createPointInTimeFinderDecryptedAsInternalUser = jest
          .fn()
          .mockImplementation(() => {
            const batch = batches[callCount++] ?? {};
            return Promise.resolve({
              close: jest.fn(),
              find: function* finder() {
                yield {
                  saved_objects: Object.entries(batch).map(([id, apiKey]) => ({
                    id,
                    attributes: {
                      ...taskWithApiKey(id, apiKey).attributes,
                      userScope: { ...taskWithApiKey(id, apiKey).attributes.userScope, apiKeyId },
                    },
                  })),
                };
              },
            });
          });
      };

      const apiKeysOf = (tasks: Awaited<ReturnType<TaskStore['bulkGet']>>) =>
        tasks.map((task) => (isOk(task) ? task.value.apiKey : undefined));

      beforeEach(() => {
        logger = mockLogger();
        esClient = elasticsearchServiceMock.createClusterClient().asInternalUser;
        decryptingStore = new TaskStore({
          logger,
          index: 'tasky',
          taskManagerId: '',
          serializer,
          esClient,
          definitions: taskDefinitions,
          savedObjectsRepository: savedObjectsClient,
          adHocTaskCounter,
          allowReadingInvalidState: false,
          savedObjectsService: coreStart.savedObjects,
          security: coreStart.security,
          canEncryptSavedObjects: true,
          getIsSecurityEnabled: () => true,
          executionContext: mockExecutionContextStart,
          apiKeyStrategy: new EsApiKeyStrategy(),
        });
        decryptingStore.registerEncryptedSavedObjectsClient(esoClient);

        savedObjectsClient.bulkGet.mockResolvedValue({
          saved_objects: [
            taskWithApiKey('task1', 'encryptedKey1'),
            taskWithApiKey('task2', 'encryptedKey2'),
          ],
        });
      });

      test('returns tasks with decrypted API keys', async () => {
        mockDecryptedApiKeys([{ task1: 'decryptedKey1', task2: 'decryptedKey2' }]);

        expect(apiKeysOf(await decryptingStore.bulkGet(['task1', 'task2']))).toEqual([
          'decryptedKey1',
          'decryptedKey2',
        ]);
        expect(esClient.indices.refresh).not.toHaveBeenCalled();
      });

      test.each(['EJYCtpUBGuyFd3FroZmZ', ''])(
        'does not attach a key from a different snapshot when the stored key ID is %p',
        async (storedKeyId) => {
          const storedTask = taskWithApiKey('task1', 'encryptedKey');
          savedObjectsClient.bulkGet.mockResolvedValue({
            saved_objects: [
              {
                ...storedTask,
                attributes: {
                  ...storedTask.attributes,
                  userScope: { ...storedTask.attributes.userScope, apiKeyId: storedKeyId },
                },
              },
            ],
          });
          const refreshedKeyId = storedKeyId ? 'different-key-id' : '';
          mockDecryptedApiKeys([{ task1: 'refreshedKey' }], refreshedKeyId);
          const refreshedTask = taskWithApiKey('task1', 'refreshedKey');
          esoClient.getDecryptedAsInternalUser.mockResolvedValueOnce({
            ...refreshedTask,
            version: 'new-version',
            attributes: {
              ...refreshedTask.attributes,
              userScope: { ...refreshedTask.attributes.userScope, apiKeyId: refreshedKeyId },
            },
          });

          // The task changed after it was read, so callers that retry on conflicts read it again.
          expect((await decryptingStore.bulkGet(['task1']))[0]).toEqual(
            asErr({
              id: 'task1',
              type: 'task',
              error: expect.objectContaining({ statusCode: 409 }),
            })
          );
        }
      );

      test('reads the credential again for a key with no ID when the search is behind the claim', async () => {
        // A user-created Cloud key has no key ID, so it can only be matched by version. The claim
        // moves the task to a newer version than the search sees, so the credential is read again.
        const task = taskWithApiKey('task1', 'encrypted-key');
        const userScope = { ...task.attributes.userScope, apiKeyId: '', apiKeyCreatedByUser: true };
        savedObjectsClient.bulkGet.mockResolvedValue({
          saved_objects: [
            { ...task, version: 'after-claim', attributes: { ...task.attributes, userScope } },
          ],
        });
        esoClient.createPointInTimeFinderDecryptedAsInternalUser = jest.fn().mockResolvedValue({
          close: jest.fn(),
          find: function* finder() {
            yield {
              saved_objects: [
                {
                  ...task,
                  version: 'before-claim',
                  attributes: { ...task.attributes, apiKey: 'stale-key', userScope },
                },
              ],
            };
          },
        });
        esoClient.getDecryptedAsInternalUser.mockResolvedValueOnce({
          ...task,
          version: 'after-claim',
          attributes: { ...task.attributes, apiKey: 'decrypted-key', userScope },
        });

        expect(apiKeysOf(await decryptingStore.bulkGet(['task1']))).toEqual(['decrypted-key']);
        expect(esoClient.getDecryptedAsInternalUser).toHaveBeenCalledTimes(1);
      });

      test('returns the stored task when decryption returned metadata without a key for it', async () => {
        // A decrypting finder strips the key of an object it could not decrypt. That is a failure
        // to decrypt, not a credential from another snapshot, so there is nothing to pair.
        mockDecryptedApiKeys([{ task1: 'decryptedKey1', task2: '' }]);
        esoClient.getDecryptedAsInternalUser.mockRejectedValueOnce(new Error('decryption failed'));

        const result = await decryptingStore.bulkGet(['task1', 'task2']);

        expect(result[0]).toMatchObject(asOk({ id: 'task1', apiKey: 'decryptedKey1' }));
        expect(result[1]).toMatchObject(asOk({ id: 'task2', apiKey: 'encryptedKey2' }));
      });

      test('still fails the read when the finder returned a different credential and the re-read fails', async () => {
        mockDecryptedApiKeys([{ task1: 'staleKey' }], 'a-different-key-id');
        esoClient.getDecryptedAsInternalUser.mockRejectedValueOnce(new Error('decryption failed'));

        const result = await decryptingStore.bulkGet(['task1', 'task2']);

        expect(result[0]).toEqual(
          asErr({
            id: 'task1',
            type: 'task',
            error: expect.objectContaining({ statusCode: 500 }),
          })
        );
      });

      test('returns the stored task unchanged when no decrypted credential exists for it at all', async () => {
        // Nothing decrypted is available (for example the encryption key was lost), so there is no
        // credential from another snapshot that could be paired with this task.
        mockDecryptedApiKeys([{ task1: 'decryptedKey1' }]);
        esoClient.getDecryptedAsInternalUser.mockRejectedValueOnce(new Error('decryption failed'));

        const result = await decryptingStore.bulkGet(['task1', 'task2']);

        expect(result[0]).toMatchObject(asOk({ id: 'task1', apiKey: 'decryptedKey1' }));
        expect(result[1]).toMatchObject(asOk({ id: 'task2', apiKey: 'encryptedKey2' }));
      });

      describe('reads that do not build a credential', () => {
        // A decrypted key that matches neither read of the task. Only the claim and the schedule
        // update turn a decrypted key into a request, so every other read must not fail because
        // of it.
        const mismatchingKeyEverywhere = () => {
          mockDecryptedApiKeys([{ task1: 'staleKey' }], 'finder-key-id');
          esoClient.getDecryptedAsInternalUser.mockResolvedValue({
            ...taskWithApiKey('task1', 'newerKey'),
            version: 'newer-version',
            attributes: {
              ...taskWithApiKey('task1', 'newerKey').attributes,
              userScope: {
                ...taskWithApiKey('task1', 'newerKey').attributes.userScope,
                apiKeyId: 'realtime-key-id',
              },
            },
          });
        };

        test('get returns the task as stored instead of failing', async () => {
          savedObjectsClient.get.mockResolvedValueOnce(taskWithApiKey('task1', 'encryptedKey1'));
          mismatchingKeyEverywhere();

          await expect(decryptingStore.get('task1')).resolves.toMatchObject({
            id: 'task1',
            apiKey: 'encryptedKey1',
          });
        });

        test('remove still removes the task', async () => {
          savedObjectsClient.get.mockResolvedValueOnce(taskWithApiKey('task1', 'encryptedKey1'));
          savedObjectsClient.delete.mockResolvedValueOnce({});
          mismatchingKeyEverywhere();

          await expect(decryptingStore.remove('task1')).resolves.toBeUndefined();

          expect(savedObjectsClient.delete).toHaveBeenCalledWith('task', 'task1', {
            refresh: false,
          });
        });
      });

      describe('removal of a task whose UIAM key must be revoked', () => {
        // Revoking a UIAM key authenticates as that key, so what a removal queues has to be the
        // decrypted secret. A stored value is ciphertext and revokes nothing.
        const markForInvalidation = jest.fn();
        const createUiamTargetStrategy = () => {
          const strategy = new EsApiKeyStrategy();
          jest
            .spyOn(strategy, 'getApiKeyIdsForInvalidation')
            .mockImplementation(({ userScope, uiamApiKey }) =>
              userScope && !userScope.apiKeyCreatedByUser && userScope.uiamApiKeyId && uiamApiKey
                ? [{ apiKeyId: userScope.uiamApiKeyId, uiamApiKey }]
                : []
            );
          jest
            .spyOn(strategy, 'markForInvalidation')
            .mockImplementation(async (...args) => markForInvalidation(...args));
          return strategy;
        };

        let removingStore: TaskStore;

        const uiamTask = (id: string, uiamApiKey: string, uiamApiKeyId = 'uiam-key-id') => {
          const task = taskWithApiKey(id, 'unused');
          return {
            ...task,
            // A version `removeWhileCurrent` can decode into a conditional delete.
            version: 'WzQsMV0=',
            attributes: {
              ..._.omit(task.attributes, 'apiKey'),
              uiamApiKey,
              userScope: { ...task.attributes.userScope, apiKeyId: uiamApiKeyId, uiamApiKeyId },
            },
          };
        };

        const finderReturning = (task: Record<string, unknown>) => ({
          close: jest.fn(),
          find: function* finder() {
            yield { saved_objects: [task] };
          },
        });

        // A decrypted key that belongs to a different snapshot of the task.
        const otherSnapshot = () => uiamTask('task1', 'otherDecryptedUiamKey', 'other-key-id');
        const sameSnapshot = () => uiamTask('task1', 'decryptedUiamKey');

        beforeEach(() => {
          markForInvalidation.mockReset().mockResolvedValue(undefined);
          removingStore = new TaskStore({
            logger,
            index: 'tasky',
            taskManagerId: '',
            serializer,
            esClient,
            definitions: taskDefinitions,
            savedObjectsRepository: savedObjectsClient,
            adHocTaskCounter,
            allowReadingInvalidState: false,
            savedObjectsService: coreStart.savedObjects,
            security: coreStart.security,
            canEncryptSavedObjects: true,
            getIsSecurityEnabled: () => true,
            executionContext: mockExecutionContextStart,
            apiKeyStrategy: createUiamTargetStrategy(),
          });
          removingStore.registerEncryptedSavedObjectsClient(esoClient);
          savedObjectsClient.get.mockResolvedValue(uiamTask('task1', 'encryptedUiamKey'));
          savedObjectsClient.delete.mockResolvedValue({});
          esoClient.getDecryptedAsInternalUser.mockResolvedValue({
            ...otherSnapshot(),
            version: 'newer-version',
          });
        });

        test('does not delete the task or queue ciphertext when the key keeps mismatching', async () => {
          esoClient.createPointInTimeFinderDecryptedAsInternalUser = jest
            .fn()
            .mockResolvedValue(finderReturning(otherSnapshot()));

          await expect(removingStore.remove('task1')).rejects.toThrow(
            'Unable to decrypt the task API keys'
          );

          expect(savedObjectsClient.delete).not.toHaveBeenCalled();
          expect(markForInvalidation).not.toHaveBeenCalled();
          // It reads the task again before giving up.
          expect(savedObjectsClient.get.mock.calls.length).toBeGreaterThan(1);
        });

        test('queues the decrypted secret when a second read matches', async () => {
          esoClient.createPointInTimeFinderDecryptedAsInternalUser = jest
            .fn()
            .mockResolvedValueOnce(finderReturning(otherSnapshot()))
            .mockResolvedValue(finderReturning(sameSnapshot()));

          await removingStore.remove('task1');

          expect(markForInvalidation).toHaveBeenCalledTimes(1);
          expect(markForInvalidation.mock.calls[0][0]).toEqual([
            { apiKeyId: 'uiam-key-id', uiamApiKey: 'decryptedUiamKey' },
          ]);
          expect(savedObjectsClient.delete).toHaveBeenCalledWith('task', 'task1', {
            refresh: false,
          });
        });

        test('does not delete a task that is removed while it is current when the key keeps mismatching', async () => {
          esoClient.createPointInTimeFinderDecryptedAsInternalUser = jest
            .fn()
            .mockResolvedValue(finderReturning(otherSnapshot()));

          await expect(removingStore.remove('task1', async () => true)).rejects.toThrow(
            'Unable to decrypt the task API keys'
          );

          expect(esClient.delete).not.toHaveBeenCalled();
          expect(markForInvalidation).not.toHaveBeenCalled();
        });

        test('does not delete tasks in bulk when a UIAM key keeps mismatching', async () => {
          savedObjectsClient.bulkGet.mockResolvedValue({
            saved_objects: [uiamTask('task1', 'encryptedUiamKey')],
          });
          esoClient.createPointInTimeFinderDecryptedAsInternalUser = jest
            .fn()
            .mockResolvedValue(finderReturning(otherSnapshot()));

          await expect(removingStore.bulkRemove(['task1'])).rejects.toThrow(
            'Unable to decrypt the task API keys'
          );

          expect(savedObjectsClient.bulkDelete).not.toHaveBeenCalled();
          expect(markForInvalidation).not.toHaveBeenCalled();
        });

        describe('when neither read returns a secret', () => {
          // A decrypting finder strips the key of an object it could not decrypt. Whether the
          // task can ever be decrypted decides if reading it again can help.
          const finderThatCouldNotDecrypt = () =>
            finderReturning({
              ...uiamTask('task1', 'encryptedUiamKey'),
              attributes: _.omit(uiamTask('task1', 'x').attributes, 'uiamApiKey'),
            });

          test('reads again and then fails without deleting when the read failed for a reason that may pass', async () => {
            esoClient.createPointInTimeFinderDecryptedAsInternalUser = jest
              .fn()
              .mockResolvedValue(finderThatCouldNotDecrypt());
            esoClient.getDecryptedAsInternalUser.mockRejectedValue(new Error('connection refused'));

            await expect(removingStore.remove('task1')).rejects.toThrow(
              'Unable to decrypt the task API keys'
            );

            expect(savedObjectsClient.delete).not.toHaveBeenCalled();
            expect(markForInvalidation).not.toHaveBeenCalled();
            expect(savedObjectsClient.get.mock.calls.length).toBeGreaterThan(1);
          });

          test('still removes the task when the encryption itself failed, as reading again cannot help', async () => {
            const encryptionError = new Error('Unable to decrypt attribute "uiamApiKey"');
            removingStore.registerEncryptedSavedObjectsClient(
              esoClient,
              (error) => error === encryptionError
            );
            esoClient.createPointInTimeFinderDecryptedAsInternalUser = jest
              .fn()
              .mockResolvedValue(finderThatCouldNotDecrypt());
            esoClient.getDecryptedAsInternalUser.mockRejectedValue(encryptionError);

            await expect(removingStore.remove('task1')).resolves.toBeUndefined();

            expect(savedObjectsClient.delete).toHaveBeenCalled();
          });

          test('removes a task that needs no secret to be revoked whatever the failure', async () => {
            savedObjectsClient.get.mockResolvedValue(taskWithApiKey('task1', 'encryptedKey'));
            esoClient.createPointInTimeFinderDecryptedAsInternalUser = jest.fn().mockResolvedValue(
              finderReturning({
                ...taskWithApiKey('task1', 'x'),
                attributes: _.omit(taskWithApiKey('task1', 'x').attributes, 'apiKey'),
              })
            );
            esoClient.getDecryptedAsInternalUser.mockRejectedValue(new Error('connection refused'));

            await expect(removingStore.remove('task1')).resolves.toBeUndefined();

            expect(savedObjectsClient.delete).toHaveBeenCalled();
          });
        });

        test('still removes a task whose key needs no secret to be revoked', async () => {
          // An Elasticsearch key is revoked by its id alone.
          const esKeyTask = taskWithApiKey('task1', 'encryptedKey');
          savedObjectsClient.get.mockResolvedValue(esKeyTask);
          esoClient.createPointInTimeFinderDecryptedAsInternalUser = jest.fn().mockResolvedValue({
            close: jest.fn(),
            find: function* finder() {
              yield {
                saved_objects: [
                  {
                    ...taskWithApiKey('task1', 'decryptedKey'),
                    attributes: {
                      ...taskWithApiKey('task1', 'decryptedKey').attributes,
                      userScope: {
                        ...taskWithApiKey('task1', 'decryptedKey').attributes.userScope,
                        apiKeyId: 'other-key-id',
                      },
                    },
                  },
                ],
              };
            },
          });

          await expect(removingStore.remove('task1')).resolves.toBeUndefined();

          expect(savedObjectsClient.delete).toHaveBeenCalled();
        });
      });

      describe('fetch of a legacy task that has no key id to match on', () => {
        // A user-created Cloud key stored before bindings existed has an empty key id, so its
        // decrypted key can only be matched to the task by saved-object version. A search hit
        // only carries one when Elasticsearch is asked for it.
        const legacyAttributes = () => ({
          ...taskWithApiKey('task1', 'encryptedKey').attributes,
          userScope: {
            ...taskWithApiKey('task1', 'encryptedKey').attributes.userScope,
            apiKeyId: '',
            apiKeyCreatedByUser: true,
          },
        });

        const mockSearchThatOnlyAnswersWithVersionsWhenAsked = () => {
          esClient.search.mockImplementation((async (params: {
            seq_no_primary_term?: boolean;
          }) => ({
            hits: {
              total: 1,
              hits: [
                {
                  _id: 'task:task1',
                  _source: { type: 'task', task: legacyAttributes() },
                  ...(params.seq_no_primary_term ? { _seq_no: 5, _primary_term: 1 } : {}),
                },
              ],
            },
          })) as never);
          serializer.isRawSavedObject.mockReturnValueOnce(true);
          serializer.rawToSavedObject.mockImplementationOnce(
            (doc: { _seq_no?: number }) =>
              ({
                id: 'task1',
                type: 'task',
                references: [],
                attributes: legacyAttributes(),
                ...(doc._seq_no !== undefined ? { version: 'v5' } : {}),
              }) as never
          );
          esoClient.createPointInTimeFinderDecryptedAsInternalUser = jest.fn().mockResolvedValue({
            close: jest.fn(),
            find: function* finder() {
              yield {
                saved_objects: [
                  {
                    id: 'task1',
                    version: 'v5',
                    attributes: { ...legacyAttributes(), apiKey: 'decryptedKey' },
                  },
                ],
              };
            },
          });
        };

        test('asks Elasticsearch for the version of every task', async () => {
          mockSearchThatOnlyAnswersWithVersionsWhenAsked();

          await decryptingStore.fetch();

          expect(esClient.search).toHaveBeenCalledWith(
            expect.objectContaining({ seq_no_primary_term: true }),
            expect.anything()
          );
        });

        test('matches the decrypted key by that version without another read', async () => {
          mockSearchThatOnlyAnswersWithVersionsWhenAsked();

          const { docs } = await decryptingStore.fetch();

          expect(docs).toEqual([expect.objectContaining({ id: 'task1', apiKey: 'decryptedKey' })]);
          expect(esoClient.getDecryptedAsInternalUser).not.toHaveBeenCalled();
        });
      });

      test('returns all API keys when the first search misses a key, but finds it after refresh', async () => {
        jest.spyOn(esClient.indices, 'refresh').mockResolvedValue({} as never);
        mockDecryptedApiKeys([{ task1: 'decryptedKey1' }, { task2: 'decryptedKey2' }]);

        expect(apiKeysOf(await decryptingStore.bulkGet(['task1', 'task2']))).toEqual([
          'decryptedKey1',
          'decryptedKey2',
        ]);
        expect(esClient.indices.refresh).toHaveBeenCalledWith({ index: 'tasky' });
        expect(esoClient.createPointInTimeFinderDecryptedAsInternalUser).toHaveBeenCalledTimes(2);
        expect(logger.warn).toHaveBeenCalledWith(
          'Refreshing index to get recently created API keys for tasks'
        );
        expect(logger.error).not.toHaveBeenCalled();
      });

      test('returns partial API keys when a key is still missing after refresh', async () => {
        jest.spyOn(esClient.indices, 'refresh').mockResolvedValue({} as never);
        mockDecryptedApiKeys([{ task1: 'decryptedKey1' }, {}]);

        expect(apiKeysOf(await decryptingStore.bulkGet(['task1', 'task2']))).toEqual([
          'decryptedKey1',
          'encryptedKey2',
        ]);
        expect(esClient.indices.refresh).toHaveBeenCalledWith({ index: 'tasky' });
        expect(logger.error).toHaveBeenCalledWith(
          'Unable to obtain API key for task task2 after retry'
        );
      });

      test('returns partial API keys when the refresh fails', async () => {
        jest.spyOn(esClient.indices, 'refresh').mockRejectedValue(new Error('bad refresh'));
        mockDecryptedApiKeys([{ task1: 'decryptedKey1' }]);

        expect(apiKeysOf(await decryptingStore.bulkGet(['task1', 'task2']))).toEqual([
          'decryptedKey1',
          'encryptedKey2',
        ]);
        expect(logger.warn).toHaveBeenCalledWith(
          'Refreshing index to get recently created API keys for tasks'
        );
        expect(logger.error).toHaveBeenCalledWith('Error refreshing index tasky: bad refresh');
      });

      test('returns an unreadable task error for a task with invalid JSON, and the other tasks', async () => {
        const unreadableTask = taskWithApiKey('task2', 'encryptedKey2');
        savedObjectsClient.bulkGet.mockResolvedValue({
          saved_objects: [
            taskWithApiKey('task1', 'encryptedKey1'),
            { ...unreadableTask, attributes: { ...unreadableTask.attributes, params: '{invalid' } },
          ],
        });
        mockDecryptedApiKeys([{ task1: 'decryptedKey1' }]);

        const result = await decryptingStore.bulkGet(['task1', 'task2']);

        expect(apiKeysOf(result)).toEqual(['decryptedKey1', undefined]);
        expect(result[1]).toEqual(
          asErr({
            type: 'task',
            id: 'task2',
            error: {
              error: 'Internal Server Error',
              message: `Task "task2"'s params field has invalid JSON: {invalid`,
              statusCode: 500,
              metadata: { isUnreadableTask: true },
            },
          })
        );
      });

      test('returns errors for tasks with API keys when the API keys cannot be decrypted, and the other tasks', async () => {
        const taskWithoutApiKey = taskWithApiKey('task2', '');
        savedObjectsClient.bulkGet.mockResolvedValue({
          saved_objects: [
            taskWithApiKey('task1', 'encryptedKey1'),
            {
              ...taskWithoutApiKey,
              attributes: _.omit(taskWithoutApiKey.attributes, 'apiKey', 'userScope'),
            },
          ],
        });
        esoClient.createPointInTimeFinderDecryptedAsInternalUser = jest
          .fn()
          .mockRejectedValue(new Error('Decryption unavailable'));
        const firstErrorPromise = decryptingStore.errors$.pipe(first()).toPromise();

        const result = await decryptingStore.bulkGet(['task1', 'task2']);

        expect(result[0]).toEqual(
          asErr({
            type: 'task',
            id: 'task1',
            error: {
              error: 'Internal Server Error',
              message: "Unable to decrypt the task's API keys: Decryption unavailable",
              statusCode: 500,
            },
          })
        );
        expect(isOk(result[1]) && result[1].value.id).toBe('task2');
        expect(await firstErrorPromise).toEqual(new Error('Decryption unavailable'));
      });
    });
  });

  describe('getLifecycle', () => {
    test('returns the task status if the task exists ', async () => {
      expect.assertions(7);
      return Promise.all(
        Object.values(TaskStatus).map(async (status) => {
          const task = {
            runAt: mockedDate,
            scheduledAt: mockedDate,
            startedAt: null,
            retryAt: null,
            id: randomId(),
            params: { hello: 'world' },
            state: { foo: 'bar' },
            stateVersion: 1,
            taskType: 'report',
            attempts: 3,
            status: status as TaskStatus,
            version: '123',
            ownerId: null,
            traceparent: 'myTraceparent',
          };

          savedObjectsClient.get.mockImplementation(async (type: string, objectId: string) => ({
            id: objectId,
            type,
            attributes: {
              ..._.omit(task, 'id'),
              ..._.mapValues(_.pick(task, ['params', 'state']), (value) => JSON.stringify(value)),
            },
            references: [],
            version: '123',
          }));

          const store = new TaskStore({
            logger: mockLogger(),
            index: 'tasky',
            taskManagerId: '',
            serializer,
            esClient: elasticsearchServiceMock.createClusterClient().asInternalUser,
            definitions: taskDefinitions,
            savedObjectsRepository: savedObjectsClient,
            adHocTaskCounter,
            allowReadingInvalidState: false,
            savedObjectsService: coreStart.savedObjects,
            security: coreStart.security,
            getIsSecurityEnabled: () => true,
            executionContext: mockExecutionContextStart,
            apiKeyStrategy: new EsApiKeyStrategy(),
          });

          expect(await store.getLifecycle(task.id)).toEqual(status);
        })
      );
    });

    test('returns NotFound status if the task doesnt exists ', async () => {
      savedObjectsClient.get.mockRejectedValueOnce(
        SavedObjectsErrorHelpers.createGenericNotFoundError('type', 'id')
      );

      const store = new TaskStore({
        logger: mockLogger(),
        index: 'tasky',
        taskManagerId: '',
        serializer,
        esClient: elasticsearchServiceMock.createClusterClient().asInternalUser,
        definitions: taskDefinitions,
        savedObjectsRepository: savedObjectsClient,
        adHocTaskCounter,
        allowReadingInvalidState: false,
        savedObjectsService: coreStart.savedObjects,
        security: coreStart.security,
        getIsSecurityEnabled: () => true,
        executionContext: mockExecutionContextStart,
        apiKeyStrategy: new EsApiKeyStrategy(),
      });

      expect(await store.getLifecycle(randomId())).toEqual(TaskLifecycleResult.NotFound);
    });

    test('throws if an unknown error takes place ', async () => {
      savedObjectsClient.get.mockRejectedValueOnce(
        SavedObjectsErrorHelpers.createBadRequestError()
      );

      const store = new TaskStore({
        logger: mockLogger(),
        index: 'tasky',
        taskManagerId: '',
        serializer,
        esClient: elasticsearchServiceMock.createClusterClient().asInternalUser,
        definitions: taskDefinitions,
        savedObjectsRepository: savedObjectsClient,
        adHocTaskCounter,
        allowReadingInvalidState: false,
        savedObjectsService: coreStart.savedObjects,
        security: coreStart.security,
        getIsSecurityEnabled: () => true,
        executionContext: mockExecutionContextStart,
        apiKeyStrategy: new EsApiKeyStrategy(),
      });

      return expect(store.getLifecycle(randomId())).rejects.toThrow('Bad Request');
    });
  });

  describe('bulkSchedule', () => {
    let store: TaskStore;
    const logger = mockLogger();

    beforeEach(() => {
      store = new TaskStore({
        logger,
        index: 'tasky',
        taskManagerId: '',
        serializer,
        esClient: elasticsearchServiceMock.createClusterClient().asInternalUser,
        definitions: taskDefinitions,
        savedObjectsRepository: savedObjectsClient,
        adHocTaskCounter,
        allowReadingInvalidState: false,
        savedObjectsService: coreStart.savedObjects,
        security: coreStart.security,
        canEncryptSavedObjects: true,
        getIsSecurityEnabled: () => true,
        executionContext: mockExecutionContextStart,
        apiKeyStrategy: new EsApiKeyStrategy(),
      });

      store.registerEncryptedSavedObjectsClient(esoClient);
      savedObjectsClient.bulkGet.mockImplementation(async (objects) => ({
        saved_objects: objects.map(({ type, id }) => ({
          type,
          id,
          attributes: {},
          references: [],
          error: { statusCode: 404, error: 'Not Found', message: 'Not found' },
        })),
      }));
    });

    afterEach(() => {
      adHocTaskCounter.reset();
      jest.resetAllMocks();
    });

    async function testBulkSchedule(task: unknown) {
      savedObjectsClient.bulkCreate.mockImplementation(async () => ({
        saved_objects: [
          {
            id: 'testid',
            type: 'test',
            attributes: {
              attempts: 0,
              params: '{"hello":"world"}',
              retryAt: null,
              runAt: '2019-02-12T21:01:22.479Z',
              scheduledAt: '2019-02-12T21:01:22.479Z',
              startedAt: null,
              state: '{"foo":"bar"}',
              stateVersion: 1,
              status: 'idle',
              taskType: 'report',
              traceparent: 'apmTraceparent',
              partition: 225,
            },
            references: [],
            version: '123',
          },
        ],
      }));
      const result = await store.bulkSchedule(task as TaskInstance[]);

      expect(savedObjectsClient.bulkCreate).toHaveBeenCalledTimes(1);

      return result;
    }

    test('serializes the params and state', async () => {
      const task = {
        id: 'id',
        params: { hello: 'world' },
        state: { foo: 'bar' },
        taskType: 'report',
        traceparent: 'apmTraceparent',
      };
      const result = await testBulkSchedule([task]);

      expect(savedObjectsClient.bulkCreate).toHaveBeenCalledWith(
        [
          {
            id: 'id',
            type: 'task',
            attributes: {
              attempts: 0,
              params: '{"hello":"world"}',
              retryAt: null,
              runAt: '2019-02-12T21:01:22.479Z',
              scheduledAt: '2019-02-12T21:01:22.479Z',
              startedAt: null,
              state: '{"foo":"bar"}',
              status: 'idle',
              taskType: 'report',
              traceparent: 'apmTraceparent',
              partition: 225,
            },
          },
        ],
        {
          overwrite: false,
          refresh: false,
        }
      );

      expect(result).toEqual([
        {
          id: 'testid',
          attempts: 0,
          schedule: undefined,
          params: { hello: 'world' },
          retryAt: null,
          runAt: mockedDate,
          scheduledAt: mockedDate,
          scope: undefined,
          startedAt: null,
          state: { foo: 'bar' },
          stateVersion: 1,
          status: 'idle',
          taskType: 'report',
          user: undefined,
          version: '123',
          traceparent: 'apmTraceparent',
          partition: 225,
        },
      ]);
    });

    test('returns a concrete task instance', async () => {
      const task = {
        params: { hello: 'world' },
        state: { foo: 'bar' },
        taskType: 'report',
      };
      const result = await testBulkSchedule([task]);

      expect(result).toMatchObject([
        {
          ...task,
          id: 'testid',
        },
      ]);
    });

    test('bulk schedules tasks with API key if request is provided', async () => {
      const task1 = {
        id: 'task1',
        params: { hello: 'world' },
        state: { foo: 'bar' },
        taskType: 'report',
      };

      const task2 = {
        id: 'task2',
        params: { hello: 'world' },
        state: { foo: 'bar' },
        taskType: 'report',
      };

      const mockApiKey = Buffer.from('apiKeyId:apiKey').toString('base64');

      const mockUserScope = {
        apiKeyId: 'apiKeyId',
        apiKeyCreatedBy: 'testUser',
        spaceId: brandSpaceId('testSpace'),
      };

      const request = httpServerMock.createKibanaRequest();
      const apiKeyAndUserScopeMap = new Map();
      apiKeyAndUserScopeMap.set('task1', {
        apiKey: mockApiKey,
        userScope: mockUserScope,
      });
      apiKeyAndUserScopeMap.set('task2', {
        apiKey: mockApiKey,
        userScope: mockUserScope,
      });
      (getApiKeyAndUserScope as jest.Mock).mockResolvedValueOnce(apiKeyAndUserScopeMap);

      coreStart.savedObjects.getScopedClient.mockReturnValueOnce(scopedSavedObjectsClient);

      scopedSavedObjectsClient.bulkCreate.mockImplementationOnce(async () => ({
        saved_objects: [
          {
            id: 'task1',
            type: 'test',
            attributes: {
              attempts: 0,
              params: '{"hello":"world"}',
              retryAt: null,
              runAt: '2019-02-12T21:01:22.479Z',
              scheduledAt: '2019-02-12T21:01:22.479Z',
              startedAt: null,
              state: '{"foo":"bar"}',
              stateVersion: 1,
              status: 'idle',
              taskType: 'report',
              traceparent: 'apmTraceparent',
              partition: 225,
              apiKey: mockApiKey,
              userScope: mockUserScope,
            },
            references: [],
            version: '123',
          },
          {
            id: 'task2',
            type: 'test',
            attributes: {
              attempts: 0,
              params: '{"hello":"world"}',
              retryAt: null,
              runAt: '2019-02-12T21:01:22.479Z',
              scheduledAt: '2019-02-12T21:01:22.479Z',
              startedAt: null,
              state: '{"foo":"bar"}',
              stateVersion: 1,
              status: 'idle',
              taskType: 'report',
              traceparent: 'apmTraceparent',
              partition: 225,
              apiKey: mockApiKey,
              userScope: mockUserScope,
            },
            references: [],
            version: '123',
          },
        ],
      }));

      const result = await store.bulkSchedule([task1, task2], { request });

      expect(getApiKeyAndUserScope).toHaveBeenCalledWith(
        [task1, task2],
        request,
        coreStart.security,
        expect.objectContaining({ onApiKeyCreated: expect.any(Function) })
      );

      expect(savedObjectsClient.create).not.toHaveBeenCalled();

      expect(result).toEqual([
        {
          id: 'task1',
          attempts: 0,
          params: { hello: 'world' },
          retryAt: null,
          runAt: mockedDate,
          scheduledAt: mockedDate,
          startedAt: null,
          state: { foo: 'bar' },
          stateVersion: 1,
          status: 'idle',
          taskType: 'report',
          traceparent: 'apmTraceparent',
          partition: 225,
          apiKey: mockApiKey,
          userScope: mockUserScope,
          version: '123',
        },
        {
          id: 'task2',
          attempts: 0,
          params: { hello: 'world' },
          retryAt: null,
          runAt: mockedDate,
          scheduledAt: mockedDate,
          startedAt: null,
          state: { foo: 'bar' },
          stateVersion: 1,
          status: 'idle',
          taskType: 'report',
          traceparent: 'apmTraceparent',
          partition: 225,
          apiKey: mockApiKey,
          userScope: mockUserScope,
          version: '123',
        },
      ]);
    });

    test('invalidates every granted API key when the bulk create fails', async () => {
      const task1 = { id: 'task1', params: {}, state: { foo: 'bar' }, taskType: 'report' };
      const task2 = { id: 'task2', params: {}, state: { foo: 'bar' }, taskType: 'yawn' };

      const apiKeyAndUserScopeMap = new Map();
      apiKeyAndUserScopeMap.set('task1', {
        apiKey: Buffer.from('reportApiKeyId:apiKey').toString('base64'),
        userScope: { apiKeyId: 'reportApiKeyId', apiKeyCreatedByUser: false },
      });
      apiKeyAndUserScopeMap.set('task2', {
        apiKey: Buffer.from('yawnApiKeyId:apiKey').toString('base64'),
        userScope: { apiKeyId: 'yawnApiKeyId', apiKeyCreatedByUser: false },
      });
      (getApiKeyAndUserScope as jest.Mock).mockResolvedValueOnce(apiKeyAndUserScopeMap);

      coreStart.savedObjects.getScopedClient.mockReturnValueOnce(scopedSavedObjectsClient);
      coreStart.savedObjects.getUnsafeInternalClient.mockReturnValue(invalidationSoClientMock);
      scopedSavedObjectsClient.bulkCreate.mockRejectedValueOnce(new Error('Failure'));

      const request = httpServerMock.createKibanaRequest();

      await expect(store.bulkSchedule([task1, task2], { request })).rejects.toThrow('Failure');

      expect(invalidationSoClientMock.bulkCreate).toHaveBeenCalledWith([
        {
          attributes: { apiKeyId: 'reportApiKeyId', createdAt: expect.any(String) },
          type: 'api_key_to_invalidate',
        },
        {
          attributes: { apiKeyId: 'yawnApiKeyId', createdAt: expect.any(String) },
          type: 'api_key_to_invalidate',
        },
      ]);
    });

    test('invalidates API keys created before a later grant fails', async () => {
      const task1 = { id: 'task1', params: {}, state: { foo: 'bar' }, taskType: 'report' };
      const task2 = { id: 'task2', params: {}, state: { foo: 'bar' }, taskType: 'yawn' };
      (getApiKeyAndUserScope as jest.Mock).mockImplementationOnce(
        async (_tasks, _request, _security, options) => {
          options.onApiKeyCreated({ apiKeyId: 'partially-granted-key-id' });
          throw new Error('second grant failed');
        }
      );
      coreStart.savedObjects.getUnsafeInternalClient.mockReturnValue(invalidationSoClientMock);

      const request = httpServerMock.createKibanaRequest();
      await expect(store.bulkSchedule([task1, task2], { request })).rejects.toThrow(
        'second grant failed'
      );

      expect(scopedSavedObjectsClient.bulkCreate).not.toHaveBeenCalled();
      expect(invalidationSoClientMock.bulkCreate).toHaveBeenCalledWith([
        {
          attributes: { apiKeyId: 'partially-granted-key-id', createdAt: expect.any(String) },
          type: 'api_key_to_invalidate',
        },
      ]);
    });

    test('invalidates the granted API key of a task that failed to be created', async () => {
      const task1 = { id: 'task1', params: {}, state: { foo: 'bar' }, taskType: 'report' };
      const task2 = { id: 'task2', params: {}, state: { foo: 'bar' }, taskType: 'yawn' };

      const createdApiKey = Buffer.from('reportApiKeyId:apiKey').toString('base64');
      const createdUserScope = { apiKeyId: 'reportApiKeyId', apiKeyCreatedByUser: false };

      const apiKeyAndUserScopeMap = new Map();
      apiKeyAndUserScopeMap.set('task1', { apiKey: createdApiKey, userScope: createdUserScope });
      apiKeyAndUserScopeMap.set('task2', {
        apiKey: Buffer.from('yawnApiKeyId:apiKey').toString('base64'),
        userScope: { apiKeyId: 'yawnApiKeyId', apiKeyCreatedByUser: false },
      });
      (getApiKeyAndUserScope as jest.Mock).mockResolvedValueOnce(apiKeyAndUserScopeMap);

      coreStart.savedObjects.getScopedClient.mockReturnValueOnce(scopedSavedObjectsClient);
      coreStart.savedObjects.getUnsafeInternalClient.mockReturnValue(invalidationSoClientMock);
      scopedSavedObjectsClient.bulkCreate.mockImplementationOnce(async () => ({
        saved_objects: [
          {
            id: 'task1',
            type: 'task',
            attributes: {
              attempts: 0,
              params: '{}',
              retryAt: null,
              runAt: '2019-02-12T21:01:22.479Z',
              scheduledAt: '2019-02-12T21:01:22.479Z',
              startedAt: null,
              state: '{"foo":"bar"}',
              status: 'idle',
              taskType: 'report',
              partition: 225,
              apiKey: createdApiKey,
              userScope: createdUserScope,
            },
            references: [],
            version: '123',
          },
          {
            id: 'task2',
            type: 'task',
            attributes: {},
            references: [],
            error: {
              error: 'Conflict',
              message: 'Saved object [task/task2] conflict',
              statusCode: 409,
            },
          },
        ],
      }));

      const request = httpServerMock.createKibanaRequest();

      await expect(store.bulkSchedule([task1, task2], { request })).rejects.toMatchObject({
        statusCode: 409,
      });

      // Only the key of the task that was not written. The key of the task that was created
      // stays untouched, even though both were granted in the same call.
      expect(invalidationSoClientMock.bulkCreate).toHaveBeenCalledWith([
        {
          attributes: { apiKeyId: 'yawnApiKeyId', createdAt: expect.any(String) },
          type: 'api_key_to_invalidate',
        },
      ]);
    });

    test('invalidates the granted API key when an id-less task fails to be created', async () => {
      const task = { params: {}, state: { foo: 'bar' }, taskType: 'report' };
      let generatedTaskId: string | undefined;
      (getApiKeyAndUserScope as jest.Mock).mockImplementationOnce(async ([taskWithId]) => {
        generatedTaskId = taskWithId.id;
        return new Map([
          [
            generatedTaskId,
            {
              apiKey: Buffer.from('generatedApiKeyId:apiKey').toString('base64'),
              userScope: { apiKeyId: 'generatedApiKeyId', apiKeyCreatedByUser: false },
            },
          ],
        ]);
      });
      coreStart.savedObjects.getScopedClient.mockReturnValueOnce(scopedSavedObjectsClient);
      coreStart.savedObjects.getUnsafeInternalClient.mockReturnValue(invalidationSoClientMock);
      scopedSavedObjectsClient.bulkCreate.mockImplementationOnce(async (objects) => {
        const createdId = objects[0].id;
        if (!createdId) {
          throw new Error('Expected TaskStore to assign an id before bulk create');
        }
        return {
          saved_objects: [
            {
              id: createdId,
              type: 'task',
              attributes: {},
              references: [],
              error: {
                error: 'Conflict',
                message: 'Saved object conflict',
                statusCode: 409,
              },
            },
          ],
        };
      });

      const request = httpServerMock.createKibanaRequest();
      await expect(store.bulkSchedule([task], { request })).rejects.toMatchObject({
        statusCode: 409,
      });

      expect(generatedTaskId).toEqual(expect.any(String));
      expect(invalidationSoClientMock.bulkCreate).toHaveBeenCalledWith([
        {
          attributes: { apiKeyId: 'generatedApiKeyId', createdAt: expect.any(String) },
          type: 'api_key_to_invalidate',
        },
      ]);
    });

    test('queues a key shared by several failed tasks for invalidation only once', async () => {
      const task1 = { id: 'task1', params: {}, state: { foo: 'bar' }, taskType: 'report' };
      const task2 = { id: 'task2', params: {}, state: { foo: 'bar' }, taskType: 'report' };

      // Keys are granted per task type, so both tasks carry the same key set.
      const sharedApiKeyFields = {
        apiKey: Buffer.from('reportApiKeyId:apiKey').toString('base64'),
        userScope: { apiKeyId: 'reportApiKeyId', apiKeyCreatedByUser: false },
      };
      const apiKeyAndUserScopeMap = new Map();
      apiKeyAndUserScopeMap.set('task1', sharedApiKeyFields);
      apiKeyAndUserScopeMap.set('task2', sharedApiKeyFields);
      (getApiKeyAndUserScope as jest.Mock).mockResolvedValueOnce(apiKeyAndUserScopeMap);

      coreStart.savedObjects.getScopedClient.mockReturnValueOnce(scopedSavedObjectsClient);
      coreStart.savedObjects.getUnsafeInternalClient.mockReturnValue(invalidationSoClientMock);
      scopedSavedObjectsClient.bulkCreate.mockRejectedValueOnce(new Error('Failure'));

      const request = httpServerMock.createKibanaRequest();

      await expect(store.bulkSchedule([task1, task2], { request })).rejects.toThrow('Failure');

      expect(invalidationSoClientMock.bulkCreate).toHaveBeenCalledWith([
        {
          attributes: { apiKeyId: 'reportApiKeyId', createdAt: expect.any(String) },
          type: 'api_key_to_invalidate',
        },
      ]);
    });

    test('invalidates the granted API key of a task omitted during local preparation', async () => {
      const task1 = { id: 'task1', params: {}, state: { foo: 'bar' }, taskType: 'report' };
      const task2 = { id: 'task2', params: {}, state: { foo: 'bar' }, taskType: 'yawn' };

      const apiKeyAndUserScopeMap = new Map();
      apiKeyAndUserScopeMap.set('task1', {
        apiKey: Buffer.from('reportApiKeyId:apiKey').toString('base64'),
        userScope: { apiKeyId: 'reportApiKeyId', apiKeyCreatedByUser: false },
      });
      apiKeyAndUserScopeMap.set('task2', {
        apiKey: Buffer.from('yawnApiKeyId:apiKey').toString('base64'),
        userScope: { apiKeyId: 'yawnApiKeyId', apiKeyCreatedByUser: false },
      });
      (getApiKeyAndUserScope as jest.Mock).mockResolvedValueOnce(apiKeyAndUserScopeMap);

      // task2 fails local validation, so it never reaches the bulk create.
      mockGetValidatedTaskInstanceForUpdating.mockImplementation((task) => {
        if ((task as TaskInstance).id === 'task2') {
          throw new Error('validation failed');
        }
        return task;
      });

      coreStart.savedObjects.getScopedClient.mockReturnValueOnce(scopedSavedObjectsClient);
      coreStart.savedObjects.getUnsafeInternalClient.mockReturnValue(invalidationSoClientMock);
      scopedSavedObjectsClient.bulkCreate.mockImplementationOnce(async () => ({
        saved_objects: [
          {
            id: 'task1',
            type: 'task',
            attributes: {
              attempts: 0,
              params: '{}',
              retryAt: null,
              runAt: '2019-02-12T21:01:22.479Z',
              scheduledAt: '2019-02-12T21:01:22.479Z',
              startedAt: null,
              state: '{"foo":"bar"}',
              status: 'idle',
              taskType: 'report',
              partition: 225,
            },
            references: [],
            version: '123',
          },
        ],
      }));

      const request = httpServerMock.createKibanaRequest();

      const result = await store.bulkSchedule([task1, task2], { request });

      expect(scopedSavedObjectsClient.bulkCreate).toHaveBeenCalledWith(
        [expect.objectContaining({ id: 'task1' })],
        { overwrite: false, refresh: false }
      );

      // The omitted task has no entry in the bulk response, but the key granted for it never
      // made it onto a task and must still be invalidated.
      expect(invalidationSoClientMock.bulkCreate).toHaveBeenCalledWith([
        {
          attributes: { apiKeyId: 'yawnApiKeyId', createdAt: expect.any(String) },
          type: 'api_key_to_invalidate',
        },
      ]);

      expect(result).toHaveLength(1);
    });

    test('invalidates every granted API key when a task type is not supported', async () => {
      const task1 = { id: 'task1', params: {}, state: { foo: 'bar' }, taskType: 'report' };
      const task2 = { id: 'task2', params: {}, state: { foo: 'bar' }, taskType: 'unregistered' };

      const apiKeyAndUserScopeMap = new Map();
      apiKeyAndUserScopeMap.set('task1', {
        apiKey: Buffer.from('reportApiKeyId:apiKey').toString('base64'),
        userScope: { apiKeyId: 'reportApiKeyId', apiKeyCreatedByUser: false },
      });
      apiKeyAndUserScopeMap.set('task2', {
        apiKey: Buffer.from('unregisteredApiKeyId:apiKey').toString('base64'),
        userScope: { apiKeyId: 'unregisteredApiKeyId', apiKeyCreatedByUser: false },
      });
      (getApiKeyAndUserScope as jest.Mock).mockResolvedValueOnce(apiKeyAndUserScopeMap);

      coreStart.savedObjects.getScopedClient.mockReturnValueOnce(scopedSavedObjectsClient);
      coreStart.savedObjects.getUnsafeInternalClient.mockReturnValue(invalidationSoClientMock);

      const request = httpServerMock.createKibanaRequest();

      await expect(store.bulkSchedule([task1, task2], { request })).rejects.toThrow(
        'Unsupported task type "unregistered"'
      );

      // Nothing was written, so every key granted in this call must be invalidated.
      expect(scopedSavedObjectsClient.bulkCreate).not.toHaveBeenCalled();
      expect(invalidationSoClientMock.bulkCreate).toHaveBeenCalledWith([
        {
          attributes: { apiKeyId: 'reportApiKeyId', createdAt: expect.any(String) },
          type: 'api_key_to_invalidate',
        },
        {
          attributes: { apiKeyId: 'unregisteredApiKeyId', createdAt: expect.any(String) },
          type: 'api_key_to_invalidate',
        },
      ]);
    });

    test('errors when bulk scheduling a task with API key if unable to encrypt SO', async () => {
      store = new TaskStore({
        logger: mockLogger(),
        index: 'tasky',
        taskManagerId: '',
        serializer,
        esClient: elasticsearchServiceMock.createClusterClient().asInternalUser,
        definitions: taskDefinitions,
        savedObjectsRepository: savedObjectsClient,
        adHocTaskCounter,
        allowReadingInvalidState: false,
        savedObjectsService: coreStart.savedObjects,
        security: coreStart.security,
        canEncryptSavedObjects: false,
        getIsSecurityEnabled: () => true,
        executionContext: mockExecutionContextStart,
        apiKeyStrategy: new EsApiKeyStrategy(),
      });

      const task1 = {
        id: 'task1',
        params: { hello: 'world' },
        state: { foo: 'bar' },
        taskType: 'report',
      };

      const request = httpServerMock.createKibanaRequest();

      await expect(store.bulkSchedule([task1 as TaskInstance], { request })).rejects.toThrow(
        'Unable to schedule task(s) with API keys because the Encrypted Saved Objects plugin has not been registered or is missing encryption key.'
      );
    });

    test('bulk schedule tasks without API key if request is provided but security disabled', async () => {
      store = new TaskStore({
        logger: mockLogger(),
        index: 'tasky',
        taskManagerId: '',
        serializer,
        esClient: elasticsearchServiceMock.createClusterClient().asInternalUser,
        definitions: taskDefinitions,
        savedObjectsRepository: savedObjectsClient,
        adHocTaskCounter,
        allowReadingInvalidState: false,
        savedObjectsService: coreStart.savedObjects,
        security: coreStart.security,
        canEncryptSavedObjects: true,
        getIsSecurityEnabled: () => false,
        executionContext: mockExecutionContextStart,
        apiKeyStrategy: new EsApiKeyStrategy(),
      });

      store.registerEncryptedSavedObjectsClient(esoClient);

      const task1 = {
        id: 'task1',
        params: { hello: 'world' },
        state: { foo: 'bar' },
        taskType: 'report',
      };

      const task2 = {
        id: 'task2',
        params: { hello: 'world' },
        state: { foo: 'bar' },
        taskType: 'report',
      };

      const request = httpServerMock.createKibanaRequest();

      savedObjectsClient.bulkCreate.mockImplementation(async () => ({
        saved_objects: [
          {
            id: 'task1',
            type: 'test',
            attributes: {
              attempts: 0,
              params: '{"hello":"world"}',
              retryAt: null,
              runAt: '2019-02-12T21:01:22.479Z',
              scheduledAt: '2019-02-12T21:01:22.479Z',
              startedAt: null,
              state: '{"foo":"bar"}',
              stateVersion: 1,
              status: 'idle',
              taskType: 'report',
              traceparent: 'apmTraceparent',
              partition: 225,
            },
            references: [],
            version: '123',
          },
          {
            id: 'task2',
            type: 'test',
            attributes: {
              attempts: 0,
              params: '{"hello":"world"}',
              retryAt: null,
              runAt: '2019-02-12T21:01:22.479Z',
              scheduledAt: '2019-02-12T21:01:22.479Z',
              startedAt: null,
              state: '{"foo":"bar"}',
              stateVersion: 1,
              status: 'idle',
              taskType: 'report',
              traceparent: 'apmTraceparent',
              partition: 225,
            },
            references: [],
            version: '123',
          },
        ],
      }));

      const result = await store.bulkSchedule([task1, task2], { request });

      expect(result).toEqual([
        {
          id: 'task1',
          attempts: 0,
          params: { hello: 'world' },
          retryAt: null,
          runAt: mockedDate,
          scheduledAt: mockedDate,
          startedAt: null,
          state: { foo: 'bar' },
          stateVersion: 1,
          status: 'idle',
          taskType: 'report',
          traceparent: 'apmTraceparent',
          partition: 225,
          version: '123',
        },
        {
          id: 'task2',
          attempts: 0,
          params: { hello: 'world' },
          retryAt: null,
          runAt: mockedDate,
          scheduledAt: mockedDate,
          startedAt: null,
          state: { foo: 'bar' },
          stateVersion: 1,
          status: 'idle',
          taskType: 'report',
          traceparent: 'apmTraceparent',
          partition: 225,
          version: '123',
        },
      ]);
    });

    test('errors if API key could not be created', async () => {
      const task = {
        id: 'id',
        params: { hello: 'world' },
        state: { foo: 'bar' },
        taskType: 'report',
        traceparent: 'apmTraceparent',
      };

      (getApiKeyAndUserScope as jest.Mock).mockRejectedValueOnce(
        new Error('Something went wrong!')
      );

      const request = httpServerMock.createKibanaRequest();

      await expect(store.bulkSchedule([task as TaskInstance], { request })).rejects.toThrow(
        'Something went wrong!'
      );

      expect(getApiKeyAndUserScope).toHaveBeenCalled();
    });

    test('errors if the task type is unknown', async () => {
      await expect(testBulkSchedule([{ taskType: 'nope', params: {}, state: {} }])).rejects.toThrow(
        /Unsupported task type "nope"/i
      );
    });

    test('pushes error from saved objects client to errors$', async () => {
      const task: TaskInstance = {
        id: 'id',
        params: { hello: 'world' },
        state: { foo: 'bar' },
        taskType: 'report',
      };

      const firstErrorPromise = store.errors$.pipe(first()).toPromise();
      savedObjectsClient.bulkCreate.mockRejectedValue(new Error('Failure'));
      await expect(store.bulkSchedule([task])).rejects.toThrowErrorMatchingInlineSnapshot(
        `"Failure"`
      );
      expect(await firstErrorPromise).toMatchInlineSnapshot(`[Error: Failure]`);
    });

    test('increments adHocTaskCounter', async () => {
      const task: TaskInstance = {
        id: 'id',
        params: { hello: 'world' },
        state: { foo: 'bar' },
        taskType: 'report',
      };

      const result = await testBulkSchedule([task]);
      expect(adHocTaskCounter.count).toEqual(result.length);
    });

    test('does not increment adHocTaskCounter if the task is recurring', async () => {
      const task: TaskInstance = {
        id: 'id',
        params: { hello: 'world' },
        state: { foo: 'bar' },
        taskType: 'report',
        schedule: { interval: '1m' },
      };

      await testBulkSchedule([task]);
      expect(adHocTaskCounter.count).toEqual(0);
    });

    test('skips the update with invalid interval', async () => {
      mockGetValidatedTaskInstanceFromReading.mockRestore();
      mockGetValidatedTaskInstanceForUpdating.mockRestore();

      const task1 = {
        id: 'id1',
        params: { hello: 'world' },
        state: { foo: 'bar' },
        taskType: 'report',
        traceparent: 'apmTraceparent',
      };

      const task2 = {
        id: 'id2',
        params: { hello: 'world' },
        state: { foo: 'bar' },
        taskType: 'report',
        traceparent: 'apmTraceparent',
        schedule: { interval: 'invalid' }, // Invalid interval
      };
      await testBulkSchedule([task1, task2]);

      expect(logger.error).toHaveBeenCalledWith(
        '[TaskStore] An error occured. Task id2 will not be updated. Error: [TaskValidator] Invalid interval "invalid". Interval must be of the form "{number}{cadence}" where number is an integer. Example: 5m.'
      );

      expect(savedObjectsClient.bulkCreate).toHaveBeenCalledWith(
        [
          {
            id: 'id1',
            type: 'task',
            attributes: {
              attempts: 0,
              params: '{"hello":"world"}',
              retryAt: null,
              runAt: '2019-02-12T21:01:22.479Z',
              scheduledAt: '2019-02-12T21:01:22.479Z',
              startedAt: null,
              state: '{"foo":"bar"}',
              status: 'idle',
              taskType: 'report',
              traceparent: 'apmTraceparent',
              partition: 49,
              stateVersion: 1,
            },
          },
        ],
        {
          overwrite: false,
          refresh: false,
        }
      );
    });

    describe('with runAs and existing tasks', () => {
      const serviceAccountSoClient = savedObjectsClientMock.create();
      const reportApiKeyFields = {
        apiKey: Buffer.from('reportApiKeyId:apiKey').toString('base64'),
        userScope: { apiKeyId: 'reportApiKeyId', apiKeyCreatedByUser: false },
      };
      const notFound = (id: string) => ({
        type: 'task',
        id,
        attributes: {},
        references: [],
        error: { statusCode: 404, error: 'Not Found', message: 'Not found' },
      });
      const echoBulkCreate = async (objects: Array<SavedObjectsBulkCreateObject<unknown>>) => ({
        saved_objects: objects.map(({ id = '', type, attributes }) => ({
          id,
          type,
          attributes,
          references: [],
          version: '123',
        })),
      });

      beforeEach(() => {
        (coreStart.security.serviceAccounts.isEnabled as jest.Mock).mockReturnValue(true);
        coreStart.savedObjects.getUnsafeInternalClient.mockImplementation(
          ({ includedHiddenTypes } = {}) =>
            includedHiddenTypes?.includes('task')
              ? serviceAccountSoClient
              : invalidationSoClientMock
        );
        coreStart.savedObjects.getScopedClient.mockReturnValue(scopedSavedObjectsClient);
        serviceAccountSoClient.bulkCreate.mockImplementation(echoBulkCreate);
        scopedSavedObjectsClient.bulkCreate.mockImplementation(echoBulkCreate);
        savedObjectsClient.bulkCreate.mockImplementation(echoBulkCreate);
      });

      test('grants API keys only to the tasks without runAs and keeps the order of the input', async () => {
        const apiKeyTask = { id: 'task1', params: {}, state: {}, taskType: 'report' };
        const serviceAccountTask = {
          id: 'task2',
          params: {},
          state: {},
          taskType: 'serviceAccountTask',
          runAs,
        };
        (getApiKeyAndUserScope as jest.Mock).mockResolvedValueOnce(
          new Map([['task1', reportApiKeyFields]])
        );
        const request = httpServerMock.createKibanaRequest();

        const result = await store.bulkSchedule([apiKeyTask, serviceAccountTask], { request });

        expect(savedObjectsClient.bulkGet).toHaveBeenCalledWith([{ type: 'task', id: 'task1' }]);
        expect(getApiKeyAndUserScope).toHaveBeenCalledWith(
          [apiKeyTask],
          request,
          coreStart.security,
          expect.anything()
        );
        expect(serviceAccountSoClient.bulkCreate).toHaveBeenCalledWith(
          [
            {
              type: 'task',
              id: 'task2',
              attributes: expect.objectContaining({
                credential: serviceAccountCredential,
                encryptedCredential: expect.any(String),
              }),
            },
          ],
          { refresh: false, overwrite: false }
        );
        expect(serviceAccountSoClient.bulkCreate.mock.calls[0][0][0].attributes).not.toHaveProperty(
          'apiKey'
        );
        expect(scopedSavedObjectsClient.bulkCreate).toHaveBeenCalledWith(
          [
            {
              type: 'task',
              id: 'task1',
              attributes: expect.objectContaining(reportApiKeyFields),
            },
          ],
          { refresh: false, overwrite: false }
        );
        expect(invalidationSoClientMock.bulkCreate).not.toHaveBeenCalled();
        expect(result.map(({ id }) => id)).toEqual(['task1', 'task2']);
      });

      test('does not read the tasks with generated ids', async () => {
        await store.bulkSchedule([{ params: {}, state: {}, taskType: 'report' }]);

        expect(savedObjectsClient.bulkGet).not.toHaveBeenCalled();
        expect(savedObjectsClient.bulkCreate).toHaveBeenCalledWith(
          [expect.objectContaining({ id: expect.any(String) })],
          { refresh: false, overwrite: false }
        );
      });

      test('overwrites an existing task without a credential at the version that was read', async () => {
        const newTask = { id: 'task1', params: {}, state: {}, taskType: 'report' };
        const existingTask = { id: 'task2', params: {}, state: {}, taskType: 'report' };
        savedObjectsClient.bulkGet.mockResolvedValueOnce({
          saved_objects: [
            notFound('task1'),
            {
              type: 'task',
              id: 'task2',
              attributes: { taskType: 'report', apiKey: 'encrypted-api-key' },
              references: [],
              version: 'WzEsMV0=',
            },
          ],
        });

        const result = await store.bulkSchedule([newTask, existingTask]);

        expect(savedObjectsClient.bulkCreate).toHaveBeenCalledTimes(2);
        expect(savedObjectsClient.bulkCreate).toHaveBeenNthCalledWith(
          1,
          [{ type: 'task', id: 'task2', version: 'WzEsMV0=', attributes: expect.any(Object) }],
          { refresh: false, overwrite: true }
        );
        expect(savedObjectsClient.bulkCreate).toHaveBeenNthCalledWith(
          2,
          [{ type: 'task', id: 'task1', attributes: expect.any(Object) }],
          { refresh: false, overwrite: false }
        );
        expect(result.map(({ id }) => id)).toEqual(['task1', 'task2']);
      });

      test.each([
        ['credential', { credential: serviceAccountCredential }],
        ['encryptedCredential', { encryptedCredential: 'encrypted-credential' }],
      ])(
        'returns a conflict without granting an API key for an existing task with %s',
        async (description, credentialFields) => {
          const existingTask = { id: 'task1', params: {}, state: {}, taskType: 'report' };
          const newTask = { id: 'task2', params: {}, state: {}, taskType: 'report' };
          savedObjectsClient.bulkGet.mockResolvedValueOnce({
            saved_objects: [
              {
                type: 'task',
                id: 'task1',
                attributes: { taskType: 'report', ...credentialFields },
                references: [],
                version: 'WzEsMV0=',
              },
              notFound('task2'),
            ],
          });
          (getApiKeyAndUserScope as jest.Mock).mockResolvedValueOnce(
            new Map([['task2', reportApiKeyFields]])
          );
          const request = httpServerMock.createKibanaRequest();

          await expect(store.bulkSchedule([existingTask, newTask], { request })).rejects.toEqual({
            statusCode: 409,
            error: 'Conflict',
            message: `Task "task1" has a credential and can't be overwritten. Remove it and schedule it again.`,
          });

          expect(getApiKeyAndUserScope).toHaveBeenCalledWith(
            [newTask],
            request,
            coreStart.security,
            expect.anything()
          );
          expect(scopedSavedObjectsClient.bulkCreate).toHaveBeenCalledTimes(1);
          expect(scopedSavedObjectsClient.bulkCreate).toHaveBeenCalledWith(
            [expect.objectContaining({ id: 'task2' })],
            { refresh: false, overwrite: false }
          );
          expect(invalidationSoClientMock.bulkCreate).not.toHaveBeenCalled();
        }
      );

      test('invalidates only the API keys of the write that failed', async () => {
        const newTask = { id: 'task1', params: {}, state: {}, taskType: 'report' };
        const existingTask = { id: 'task2', params: {}, state: {}, taskType: 'yawn' };
        savedObjectsClient.bulkGet.mockResolvedValueOnce({
          saved_objects: [
            notFound('task1'),
            {
              type: 'task',
              id: 'task2',
              attributes: { taskType: 'yawn' },
              references: [],
              version: 'WzEsMV0=',
            },
          ],
        });
        (getApiKeyAndUserScope as jest.Mock).mockResolvedValueOnce(
          new Map([
            ['task1', reportApiKeyFields],
            [
              'task2',
              {
                apiKey: Buffer.from('yawnApiKeyId:apiKey').toString('base64'),
                userScope: { apiKeyId: 'yawnApiKeyId', apiKeyCreatedByUser: false },
              },
            ],
          ])
        );
        scopedSavedObjectsClient.bulkCreate
          .mockImplementationOnce(echoBulkCreate)
          .mockRejectedValueOnce(new Error('Failure'));
        const request = httpServerMock.createKibanaRequest();

        await expect(store.bulkSchedule([newTask, existingTask], { request })).rejects.toThrow(
          'Failure'
        );

        expect(scopedSavedObjectsClient.bulkCreate).toHaveBeenNthCalledWith(
          1,
          [expect.objectContaining({ id: 'task2' })],
          { refresh: false, overwrite: true }
        );
        expect(invalidationSoClientMock.bulkCreate).toHaveBeenCalledWith([
          {
            attributes: { apiKeyId: 'reportApiKeyId', createdAt: expect.any(String) },
            type: 'api_key_to_invalidate',
          },
        ]);
        expect(adHocTaskCounter.count).toEqual(0);
      });

      test('grants no API key when reading the existing tasks fails', async () => {
        const firstErrorPromise = store.errors$.pipe(first()).toPromise();
        savedObjectsClient.bulkGet.mockRejectedValueOnce(new Error('Failure'));
        const request = httpServerMock.createKibanaRequest();

        await expect(
          store.bulkSchedule([{ id: 'task1', params: {}, state: {}, taskType: 'report' }], {
            request,
          })
        ).rejects.toThrow('Failure');

        expect(await firstErrorPromise).toEqual(new Error('Failure'));
        expect(getApiKeyAndUserScope).not.toHaveBeenCalled();
        expect(scopedSavedObjectsClient.bulkCreate).not.toHaveBeenCalled();
      });

      test('errors before granting any API key when runAs is not allowed', async () => {
        (coreStart.security.serviceAccounts.isEnabled as jest.Mock).mockReturnValue(false);
        const request = httpServerMock.createKibanaRequest();

        await expect(
          store.bulkSchedule(
            [
              { id: 'task1', params: {}, state: {}, taskType: 'report' },
              { id: 'task2', params: {}, state: {}, taskType: 'serviceAccountTask', runAs },
            ],
            { request }
          )
        ).rejects.toThrow(
          'Unable to schedule task(s) with runAs because service accounts are disabled.'
        );

        expect(getApiKeyAndUserScope).not.toHaveBeenCalled();
        expect(serviceAccountSoClient.bulkCreate).not.toHaveBeenCalled();
        expect(scopedSavedObjectsClient.bulkCreate).not.toHaveBeenCalled();
      });
    });
  });

  describe('TaskValidator', () => {
    test(`should pass allowReadingInvalidState:false accordingly`, async () => {
      const logger = mockLogger();
      mockGetValidatedTaskInstanceFromReading.mockRestore();
      mockGetValidatedTaskInstanceForUpdating.mockRestore();

      const task = {
        id: 'id',
        params: { hello: 'world' },
        state: { foo: 'bar' },
        taskType: 'report',
        traceparent: 'apmTraceparent',
      };

      const store = new TaskStore({
        logger,
        index: 'tasky',
        taskManagerId: '',
        serializer,
        esClient: elasticsearchServiceMock.createClusterClient().asInternalUser,
        definitions: taskDefinitions,
        savedObjectsRepository: savedObjectsClient,
        adHocTaskCounter,
        allowReadingInvalidState: false,
        savedObjectsService: coreStart.savedObjects,
        security: coreStart.security,
        getIsSecurityEnabled: () => true,
        executionContext: mockExecutionContextStart,
        apiKeyStrategy: new EsApiKeyStrategy(),
      });

      savedObjectsClient.create.mockImplementation(async (type: string, attributes: unknown) => ({
        id: 'id',
        type,
        attributes: {
          taskType: 'report',
          traceparent: 'apmTraceparent',
          state: JSON.stringify({
            foo: 1, // Invalid state
          }),
        },
        references: [],
        version: '123',
      }));

      // allowReadingInvalidState: false, should throw an error
      await expect(store.schedule(task as TaskInstance)).rejects.toThrow(
        `[TaskValidator] failed to migrate to version 1 because the data returned from the up migration doesn't match the schema: [foo]: expected value of type [string] but got [number]`
      );
    });

    test(`should pass allowReadingInvalidState:true accordingly`, async () => {
      const logger = mockLogger();
      mockGetValidatedTaskInstanceFromReading.mockRestore();
      mockGetValidatedTaskInstanceForUpdating.mockRestore();

      const task = {
        id: 'id',
        params: { hello: 'world' },
        state: { foo: 'bar' },
        taskType: 'report',
        traceparent: 'apmTraceparent',
      };

      const store = new TaskStore({
        logger,
        index: 'tasky',
        taskManagerId: '',
        serializer,
        esClient: elasticsearchServiceMock.createClusterClient().asInternalUser,
        definitions: taskDefinitions,
        savedObjectsRepository: savedObjectsClient,
        adHocTaskCounter,
        allowReadingInvalidState: true,
        savedObjectsService: coreStart.savedObjects,
        security: coreStart.security,
        getIsSecurityEnabled: () => true,
        executionContext: mockExecutionContextStart,
        apiKeyStrategy: new EsApiKeyStrategy(),
      });

      savedObjectsClient.create.mockImplementation(async (type: string, attributes: unknown) => ({
        id: 'id',
        type,
        attributes: {
          taskType: 'report',
          traceparent: 'apmTraceparent',
          state: JSON.stringify({
            foo: 1, // Invalid state
          }),
        },
        references: [],
        version: '123',
      }));

      // allowReadingInvalidState: true, should not throw but log a debug message
      await store.schedule(task as TaskInstance);

      expect(logger.debug).toHaveBeenCalledWith(
        "[report][id] Failed to validate the task's state. Allowing read operation to proceed because allow_reading_invalid_state is true. Error: [TaskValidator] failed to migrate to version 1 because the data returned from the up migration doesn't match the schema: [foo]: expected value of type [string] but got [number]"
      );
    });
  });

  describe('bulkGetVersions', () => {
    let store: TaskStore;
    let esClient: ReturnType<typeof elasticsearchServiceMock.createClusterClient>['asInternalUser'];

    beforeAll(() => {
      esClient = elasticsearchServiceMock.createClusterClient().asInternalUser;
      store = new TaskStore({
        logger: mockLogger(),
        index: 'tasky',
        taskManagerId: '',
        serializer,
        esClient,
        definitions: taskDefinitions,
        savedObjectsRepository: savedObjectsClient,
        adHocTaskCounter,
        allowReadingInvalidState: false,
        savedObjectsService: coreStart.savedObjects,
        security: coreStart.security,
        getIsSecurityEnabled: () => true,
        executionContext: mockExecutionContextStart,
        apiKeyStrategy: new EsApiKeyStrategy(),
      });
    });

    test('should return the version of the tasks when found', async () => {
      esClient.mget.mockResponse({
        docs: [
          {
            _index: 'ignored-1',
            _id: 'task:some-task-a',
            _version: 424242,
            _seq_no: 123,
            _primary_term: 1,
            found: true,
          },
          {
            _index: 'ignored-2',
            _id: 'task:some-task-b',
            _version: 31415,
            _seq_no: 456,
            _primary_term: 2,
            found: true,
          },
        ],
      });

      const result = await store.bulkGetVersions(['task:some-task-a', 'task:some-task-b']);
      expect(result).toMatchInlineSnapshot(`
        Array [
          Object {
            "esId": "task:some-task-a",
            "primaryTerm": 1,
            "seqNo": 123,
          },
          Object {
            "esId": "task:some-task-b",
            "primaryTerm": 2,
            "seqNo": 456,
          },
        ]
      `);
    });

    test('should handle errors and missing tasks', async () => {
      esClient.mget.mockResponse({
        docs: [
          {
            _index: 'ignored-1',
            _id: 'task:some-task-a',
            _version: 424242,
            _seq_no: 123,
            _primary_term: 1,
            found: true,
          },
          {
            _index: 'ignored-2',
            _id: 'task:some-task-b',
            found: false,
          },
          {
            _index: 'ignored-3',
            _id: 'task:some-task-c',
            error: {
              type: 'index_not_found_exception',
              reason: 'no such index "ignored-4"',
            },
          },
        ],
      });

      const result = await store.bulkGetVersions([
        'task:some-task-a',
        'task:some-task-b',
        'task:some-task-c',
      ]);
      expect(result).toMatchInlineSnapshot(`
        Array [
          Object {
            "esId": "task:some-task-a",
            "primaryTerm": 1,
            "seqNo": 123,
          },
          Object {
            "error": "task \\"task:some-task-b\\" not found",
            "esId": "task:some-task-b",
          },
          Object {
            "error": "error getting version for task:some-task-c: index_not_found_exception: no such index \\"ignored-4\\"",
            "esId": "task:some-task-c",
          },
        ]
      `);
    });
  });

  describe('getDocVersions', () => {
    let store: TaskStore;
    let esClient: ReturnType<typeof elasticsearchServiceMock.createClusterClient>['asInternalUser'];

    beforeAll(() => {
      esClient = elasticsearchServiceMock.createClusterClient().asInternalUser;
      store = new TaskStore({
        logger: mockLogger(),
        index: 'tasky',
        taskManagerId: '',
        serializer,
        esClient,
        definitions: taskDefinitions,
        savedObjectsRepository: savedObjectsClient,
        adHocTaskCounter,
        allowReadingInvalidState: false,
        savedObjectsService: coreStart.savedObjects,
        security: coreStart.security,
        getIsSecurityEnabled: () => true,
        executionContext: mockExecutionContextStart,
        apiKeyStrategy: new EsApiKeyStrategy(),
      });
    });

    test('should return the version as expected, with errors included', async () => {
      esClient.mget.mockResponse({
        docs: [
          {
            _index: 'ignored-1',
            _id: 'task:some-task-a',
            _version: 424242,
            _seq_no: 123,
            _primary_term: 1,
            found: true,
          },
          {
            _index: 'ignored-2',
            _id: 'task:some-task-b',
            found: false,
          },
          {
            _index: 'ignored-3',
            _id: 'task:some-task-c',
            error: {
              type: 'index_not_found_exception',
              reason: 'no such index "ignored-4"',
            },
          },
        ],
      });

      const result = await store.getDocVersions([
        'task:some-task-a',
        'task:some-task-b',
        'task:some-task-c',
      ]);
      expect(result).toMatchInlineSnapshot(`
        Map {
          "task:some-task-a" => Object {
            "esId": "task:some-task-a",
            "primaryTerm": 1,
            "seqNo": 123,
          },
          "task:some-task-b" => Object {
            "error": "task \\"task:some-task-b\\" not found",
            "esId": "task:some-task-b",
          },
          "task:some-task-c" => Object {
            "error": "error getting version for task:some-task-c: index_not_found_exception: no such index \\"ignored-4\\"",
            "esId": "task:some-task-c",
          },
        }
      `);
    });
  });
});
