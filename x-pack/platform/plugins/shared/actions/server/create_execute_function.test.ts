/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest, Logger } from '@kbn/core/server';
import { DEFAULT_SPACE_ID } from '@kbn/core-spaces-common';
import { v4 as uuidv4 } from 'uuid';
import { taskManagerMock } from '@kbn/task-manager-plugin/server/mocks';
import { createBulkExecutionEnqueuerFunction } from './create_execute_function';
import { loggingSystemMock, savedObjectsClientMock } from '@kbn/core/server/mocks';
import { actionTypeRegistryMock } from './action_type_registry.mock';
import {
  asHttpRequestExecutionSource,
  asSavedObjectExecutionSource,
} from './lib/action_execution_source';
import { actionsConfigMock } from './actions_config.mock';
import { TaskPriority } from '@kbn/task-manager-plugin/server';
import { createMockInMemoryConnector } from './application/connector/mocks';

const mockTaskManager = taskManagerMock.createStart();
const savedObjectsClient = savedObjectsClientMock.create();
const request = {} as KibanaRequest;
const mockActionsConfig = actionsConfigMock.create();
const mockLogger = loggingSystemMock.create().get() as jest.Mocked<Logger>;

beforeEach(() => {
  jest.resetAllMocks();
  mockTaskManager.aggregate.mockResolvedValue({
    took: 1,
    timed_out: false,
    _shards: { total: 1, successful: 1, skipped: 0, failed: 0 },
    hits: { total: { value: 0, relation: 'eq' }, max_score: null, hits: [] },
    aggregations: {},
  });
  mockActionsConfig.getMaxQueued.mockReturnValue(10);
});

describe('bulkExecute()', () => {
  test('schedules the action with all given parameters', async () => {
    const actionTypeRegistry = actionTypeRegistryMock.create();
    const executeFn = createBulkExecutionEnqueuerFunction({
      taskManager: mockTaskManager,
      actionTypeRegistry,
      isESOCanEncrypt: true,
      inMemoryConnectors: [],
      configurationUtilities: mockActionsConfig,
      logger: mockLogger,
    });
    savedObjectsClient.bulkGet.mockResolvedValueOnce({
      saved_objects: [
        {
          id: '123',
          type: 'action',
          attributes: {
            actionTypeId: 'mock-action',
          },
          references: [],
        },
      ],
    });
    savedObjectsClient.bulkCreate.mockResolvedValueOnce({
      saved_objects: [
        {
          id: '234',
          type: 'action_task_params',
          attributes: {
            actionId: '123',
          },
          references: [],
        },
      ],
    });
    await executeFn(savedObjectsClient, [
      {
        id: '123',
        params: { baz: false },
        spaceId: DEFAULT_SPACE_ID,
        executionId: '123abc',
        apiKey: Buffer.from('123:abc').toString('base64'),
        source: asHttpRequestExecutionSource(request),
        actionTypeId: 'mock-action',
      },
    ]);
    expect(mockTaskManager.bulkSchedule).toHaveBeenCalledTimes(1);
    expect(mockTaskManager.bulkSchedule.mock.calls[0]).toMatchInlineSnapshot(`
      Array [
        Array [
          Object {
            "params": Object {
              "actionTaskParamsId": "234",
              "spaceId": "default",
            },
            "scope": Array [
              "actions",
            ],
            "state": Object {},
            "taskType": "actions:mock-action",
          },
        ],
      ]
    `);
    expect(savedObjectsClient.bulkGet).toHaveBeenCalledWith([{ id: '123', type: 'action' }]);
    expect(savedObjectsClient.bulkCreate).toHaveBeenCalledWith(
      [
        {
          type: 'action_task_params',
          attributes: {
            actionId: '123',
            params: { baz: false },
            executionId: '123abc',
            source: 'HTTP_REQUEST',
            apiKey: Buffer.from('123:abc').toString('base64'),
          },
          references: [
            {
              id: '123',
              name: 'actionRef',
              type: 'action',
            },
          ],
        },
      ],
      { refresh: false }
    );
    expect(actionTypeRegistry.isActionExecutable).toHaveBeenCalledWith('123', 'mock-action', {
      notifyUsage: true,
    });
  });

  test('persists uiamApiKeyExternal on the action task params when provided', async () => {
    const actionTypeRegistry = actionTypeRegistryMock.create();
    const executeFn = createBulkExecutionEnqueuerFunction({
      taskManager: mockTaskManager,
      actionTypeRegistry,
      isESOCanEncrypt: true,
      inMemoryConnectors: [],
      configurationUtilities: mockActionsConfig,
      logger: mockLogger,
    });
    savedObjectsClient.bulkGet.mockResolvedValueOnce({
      saved_objects: [
        {
          id: '123',
          type: 'action',
          attributes: { actionTypeId: 'mock-action' },
          references: [],
        },
      ],
    });
    savedObjectsClient.bulkCreate.mockResolvedValueOnce({
      saved_objects: [
        {
          id: '234',
          type: 'action_task_params',
          attributes: { actionId: '123' },
          references: [],
        },
      ],
    });
    await executeFn(savedObjectsClient, [
      {
        id: '123',
        params: { baz: false },
        spaceId: DEFAULT_SPACE_ID,
        executionId: '123abc',
        apiKey: 'essu_user_created_key',
        uiamApiKeyExternal: true,
        source: asHttpRequestExecutionSource(request),
        actionTypeId: 'mock-action',
      },
    ]);
    expect(savedObjectsClient.bulkCreate).toHaveBeenCalledWith(
      [
        expect.objectContaining({
          type: 'action_task_params',
          attributes: expect.objectContaining({
            apiKey: 'essu_user_created_key',
            uiamApiKeyExternal: true,
          }),
        }),
      ],
      { refresh: false }
    );
  });

  test('persists uiamApiKeyId on the action task params when provided', async () => {
    const actionTypeRegistry = actionTypeRegistryMock.create();
    const executeFn = createBulkExecutionEnqueuerFunction({
      taskManager: mockTaskManager,
      actionTypeRegistry,
      isESOCanEncrypt: true,
      inMemoryConnectors: [],
      configurationUtilities: mockActionsConfig,
      logger: mockLogger,
    });
    savedObjectsClient.bulkGet.mockResolvedValueOnce({
      saved_objects: [
        {
          id: '123',
          type: 'action',
          attributes: { actionTypeId: 'mock-action' },
          references: [],
        },
      ],
    });
    savedObjectsClient.bulkCreate.mockResolvedValueOnce({
      saved_objects: [
        {
          id: '234',
          type: 'action_task_params',
          attributes: { actionId: '123' },
          references: [],
        },
      ],
    });
    await executeFn(savedObjectsClient, [
      {
        id: '123',
        params: { baz: false },
        spaceId: DEFAULT_SPACE_ID,
        executionId: '123abc',
        apiKey: 'essu_secret',
        uiamApiKeyId: 'uiam-key-id',
        source: asHttpRequestExecutionSource(request),
        actionTypeId: 'mock-action',
      },
    ]);
    // The alerting invalidation task looks the key up by id; `apiKey` itself is encrypted.
    expect(savedObjectsClient.bulkCreate).toHaveBeenCalledWith(
      [
        expect.objectContaining({
          type: 'action_task_params',
          attributes: expect.objectContaining({
            apiKey: 'essu_secret',
            uiamApiKeyId: 'uiam-key-id',
          }),
        }),
      ],
      { refresh: false }
    );
  });

  test('schedules the action with all given parameters and consumer', async () => {
    const actionTypeRegistry = actionTypeRegistryMock.create();
    const executeFn = createBulkExecutionEnqueuerFunction({
      taskManager: mockTaskManager,
      actionTypeRegistry,
      isESOCanEncrypt: true,
      inMemoryConnectors: [],
      configurationUtilities: mockActionsConfig,
      logger: mockLogger,
    });
    savedObjectsClient.bulkGet.mockResolvedValueOnce({
      saved_objects: [
        {
          id: '123',
          type: 'action',
          attributes: {
            actionTypeId: 'mock-action',
          },
          references: [],
        },
      ],
    });
    savedObjectsClient.bulkCreate.mockResolvedValueOnce({
      saved_objects: [
        {
          id: '234',
          type: 'action_task_params',
          attributes: {
            actionId: '123',
            consumer: 'test-consumer',
          },
          references: [],
        },
      ],
    });
    await executeFn(savedObjectsClient, [
      {
        id: '123',
        params: { baz: false },
        spaceId: DEFAULT_SPACE_ID,
        executionId: '123abc',
        consumer: 'test-consumer',
        apiKey: Buffer.from('123:abc').toString('base64'),
        source: asHttpRequestExecutionSource(request),
        actionTypeId: 'mock-action',
      },
    ]);
    expect(mockTaskManager.bulkSchedule).toHaveBeenCalledTimes(1);
    expect(mockTaskManager.bulkSchedule.mock.calls[0]).toMatchInlineSnapshot(`
      Array [
        Array [
          Object {
            "params": Object {
              "actionTaskParamsId": "234",
              "spaceId": "default",
            },
            "scope": Array [
              "actions",
            ],
            "state": Object {},
            "taskType": "actions:mock-action",
          },
        ],
      ]
    `);
    expect(savedObjectsClient.bulkGet).toHaveBeenCalledWith([{ id: '123', type: 'action' }]);
    expect(savedObjectsClient.bulkCreate).toHaveBeenCalledWith(
      [
        {
          type: 'action_task_params',
          attributes: {
            actionId: '123',
            params: { baz: false },
            executionId: '123abc',
            consumer: 'test-consumer',
            source: 'HTTP_REQUEST',
            apiKey: Buffer.from('123:abc').toString('base64'),
          },
          references: [
            {
              id: '123',
              name: 'actionRef',
              type: 'action',
            },
          ],
        },
      ],
      { refresh: false }
    );
    expect(actionTypeRegistry.isActionExecutable).toHaveBeenCalledWith('123', 'mock-action', {
      notifyUsage: true,
    });
  });

  test('schedules the action with all given parameters and relatedSavedObjects', async () => {
    const actionTypeRegistry = actionTypeRegistryMock.create();
    const executeFn = createBulkExecutionEnqueuerFunction({
      taskManager: mockTaskManager,
      actionTypeRegistry,
      isESOCanEncrypt: true,
      inMemoryConnectors: [],
      configurationUtilities: mockActionsConfig,
      logger: mockLogger,
    });
    savedObjectsClient.bulkGet.mockResolvedValueOnce({
      saved_objects: [
        {
          id: '123',
          type: 'action',
          attributes: {
            actionTypeId: 'mock-action',
          },
          references: [],
        },
      ],
    });
    savedObjectsClient.bulkCreate.mockResolvedValueOnce({
      saved_objects: [
        {
          id: '234',
          type: 'action_task_params',
          attributes: {},
          references: [],
        },
      ],
    });
    await executeFn(savedObjectsClient, [
      {
        id: '123',
        params: { baz: false },
        spaceId: DEFAULT_SPACE_ID,
        apiKey: Buffer.from('123:abc').toString('base64'),
        source: asHttpRequestExecutionSource(request),
        executionId: '123abc',
        relatedSavedObjects: [
          {
            id: 'some-id',
            namespace: 'some-namespace',
            type: 'some-type',
            typeId: 'some-typeId',
          },
        ],
        actionTypeId: 'mock-action',
      },
    ]);
    expect(savedObjectsClient.bulkCreate).toHaveBeenCalledWith(
      [
        {
          type: 'action_task_params',
          attributes: {
            actionId: '123',
            params: { baz: false },
            apiKey: Buffer.from('123:abc').toString('base64'),
            executionId: '123abc',
            source: 'HTTP_REQUEST',
            relatedSavedObjects: [
              {
                id: 'related_some-type_0',
                namespace: 'some-namespace',
                type: 'some-type',
                typeId: 'some-typeId',
              },
            ],
          },
          references: [
            {
              id: '123',
              name: 'actionRef',
              type: 'action',
            },
            {
              id: 'some-id',
              name: 'related_some-type_0',
              type: 'some-type',
            },
          ],
        },
      ],
      { refresh: false }
    );
  });

  test('schedules the action with all given parameters with a preconfigured action', async () => {
    const executeFn = createBulkExecutionEnqueuerFunction({
      taskManager: mockTaskManager,
      actionTypeRegistry: actionTypeRegistryMock.create(),
      isESOCanEncrypt: true,
      inMemoryConnectors: [
        createMockInMemoryConnector({
          id: '123',
          actionTypeId: 'mock-action-preconfigured',
          isPreconfigured: true,
          name: 'x',
        }),
      ],
      configurationUtilities: mockActionsConfig,
      logger: mockLogger,
    });
    const source = { type: 'alert', id: uuidv4() };

    savedObjectsClient.bulkGet.mockResolvedValueOnce({
      saved_objects: [
        {
          id: '123',
          type: 'action',
          attributes: {
            actionTypeId: 'mock-action',
          },
          references: [],
        },
      ],
    });
    savedObjectsClient.bulkCreate.mockResolvedValueOnce({
      saved_objects: [
        {
          id: '234',
          type: 'action_task_params',
          attributes: {
            actionId: '123',
          },
          references: [],
        },
      ],
    });
    await executeFn(savedObjectsClient, [
      {
        id: '123',
        params: { baz: false },
        spaceId: DEFAULT_SPACE_ID,
        executionId: '123abc',
        apiKey: Buffer.from('123:abc').toString('base64'),
        source: asSavedObjectExecutionSource(source),
        actionTypeId: 'mock-action',
      },
    ]);
    expect(mockTaskManager.bulkSchedule).toHaveBeenCalledTimes(1);
    expect(mockTaskManager.bulkSchedule.mock.calls[0]).toMatchInlineSnapshot(`
      Array [
        Array [
          Object {
            "params": Object {
              "actionTaskParamsId": "234",
              "spaceId": "default",
            },
            "scope": Array [
              "actions",
            ],
            "state": Object {},
            "taskType": "actions:mock-action-preconfigured",
          },
        ],
      ]
  `);
    expect(savedObjectsClient.get).not.toHaveBeenCalled();
    expect(savedObjectsClient.bulkCreate).toHaveBeenCalledWith(
      [
        {
          type: 'action_task_params',
          attributes: {
            actionId: '123',
            params: { baz: false },
            executionId: '123abc',
            source: 'SAVED_OBJECT',
            apiKey: Buffer.from('123:abc').toString('base64'),
          },
          references: [
            {
              id: source.id,
              name: 'source',
              type: source.type,
            },
          ],
        },
      ],
      { refresh: false }
    );
  });

  test('schedules the action with all given parameters with a system action', async () => {
    const executeFn = createBulkExecutionEnqueuerFunction({
      taskManager: mockTaskManager,
      actionTypeRegistry: actionTypeRegistryMock.create(),
      isESOCanEncrypt: true,
      inMemoryConnectors: [
        createMockInMemoryConnector({
          actionTypeId: 'test.system-action',
          id: 'system-connector-test.system-action',
          name: 'System action: test.system-action',
          isSystemAction: true,
        }),
      ],
      configurationUtilities: mockActionsConfig,
      logger: mockLogger,
    });
    const source = { type: 'alert', id: uuidv4() };

    savedObjectsClient.bulkGet.mockResolvedValueOnce({
      saved_objects: [
        {
          id: '123',
          type: 'action',
          attributes: {
            actionTypeId: 'test.system-action',
          },
          references: [],
        },
      ],
    });
    savedObjectsClient.bulkCreate.mockResolvedValueOnce({
      saved_objects: [
        {
          id: '234',
          type: 'action_task_params',
          attributes: {
            actionId: 'system-connector-test.system-action',
          },
          references: [],
        },
      ],
    });
    await executeFn(savedObjectsClient, [
      {
        id: 'system-connector-test.system-action',
        params: { baz: false },
        spaceId: DEFAULT_SPACE_ID,
        executionId: 'system-connector-.casesabc',
        apiKey: Buffer.from('system-connector-test.system-action:abc').toString('base64'),
        source: asSavedObjectExecutionSource(source),
        actionTypeId: 'mock-action',
      },
    ]);
    expect(mockTaskManager.bulkSchedule).toHaveBeenCalledTimes(1);
    expect(mockTaskManager.bulkSchedule.mock.calls[0]).toMatchInlineSnapshot(`
      Array [
        Array [
          Object {
            "params": Object {
              "actionTaskParamsId": "234",
              "spaceId": "default",
            },
            "scope": Array [
              "actions",
            ],
            "state": Object {},
            "taskType": "actions:test.system-action",
          },
        ],
      ]
    `);
    expect(savedObjectsClient.get).not.toHaveBeenCalled();
    expect(savedObjectsClient.bulkCreate).toHaveBeenCalledWith(
      [
        {
          type: 'action_task_params',
          attributes: {
            actionId: 'system-connector-test.system-action',
            params: { baz: false },
            executionId: 'system-connector-.casesabc',
            source: 'SAVED_OBJECT',
            apiKey: Buffer.from('system-connector-test.system-action:abc').toString('base64'),
          },
          references: [
            {
              id: source.id,
              name: 'source',
              type: source.type,
            },
          ],
        },
      ],
      { refresh: false }
    );
  });

  test('schedules the action with all given parameters with a preconfigured action and relatedSavedObjects', async () => {
    const executeFn = createBulkExecutionEnqueuerFunction({
      taskManager: mockTaskManager,
      actionTypeRegistry: actionTypeRegistryMock.create(),
      isESOCanEncrypt: true,
      inMemoryConnectors: [
        createMockInMemoryConnector({
          id: '123',
          actionTypeId: 'mock-action-preconfigured',
          isPreconfigured: true,
          name: 'x',
        }),
      ],
      configurationUtilities: mockActionsConfig,
      logger: mockLogger,
    });
    const source = { type: 'alert', id: uuidv4() };

    savedObjectsClient.bulkGet.mockResolvedValueOnce({
      saved_objects: [
        {
          id: '123',
          type: 'action',
          attributes: {
            actionTypeId: 'mock-action',
          },
          references: [],
        },
      ],
    });
    savedObjectsClient.bulkCreate.mockResolvedValueOnce({
      saved_objects: [
        {
          id: '234',
          type: 'action_task_params',
          attributes: {
            actionId: '123',
          },
          references: [],
        },
      ],
    });
    await executeFn(savedObjectsClient, [
      {
        id: '123',
        params: { baz: false },
        spaceId: DEFAULT_SPACE_ID,
        apiKey: Buffer.from('123:abc').toString('base64'),
        source: asSavedObjectExecutionSource(source),
        executionId: '123abc',
        relatedSavedObjects: [
          {
            id: 'some-id',
            namespace: 'some-namespace',
            type: 'some-type',
            typeId: 'some-typeId',
          },
        ],
        actionTypeId: 'mock-action',
      },
    ]);
    expect(mockTaskManager.bulkSchedule).toHaveBeenCalledTimes(1);
    expect(mockTaskManager.bulkSchedule.mock.calls[0]).toMatchInlineSnapshot(`
      Array [
        Array [
          Object {
            "params": Object {
              "actionTaskParamsId": "234",
              "spaceId": "default",
            },
            "scope": Array [
              "actions",
            ],
            "state": Object {},
            "taskType": "actions:mock-action-preconfigured",
          },
        ],
      ]
  `);
    expect(savedObjectsClient.get).not.toHaveBeenCalled();
    expect(savedObjectsClient.bulkCreate).toHaveBeenCalledWith(
      [
        {
          type: 'action_task_params',
          attributes: {
            actionId: '123',
            params: { baz: false },
            apiKey: Buffer.from('123:abc').toString('base64'),
            executionId: '123abc',
            source: 'SAVED_OBJECT',
            relatedSavedObjects: [
              {
                id: 'related_some-type_0',
                namespace: 'some-namespace',
                type: 'some-type',
                typeId: 'some-typeId',
              },
            ],
          },
          references: [
            {
              id: source.id,
              name: 'source',
              type: source.type,
            },
            {
              id: 'some-id',
              name: 'related_some-type_0',
              type: 'some-type',
            },
          ],
        },
      ],
      { refresh: false }
    );
  });

  test('schedules the action with all given parameters with a system action and relatedSavedObjects', async () => {
    const executeFn = createBulkExecutionEnqueuerFunction({
      taskManager: mockTaskManager,
      actionTypeRegistry: actionTypeRegistryMock.create(),
      isESOCanEncrypt: true,
      inMemoryConnectors: [
        createMockInMemoryConnector({
          actionTypeId: 'test.system-action',
          id: 'system-connector-test.system-action',
          name: 'System action: test.system-action',
          isSystemAction: true,
        }),
      ],
      configurationUtilities: mockActionsConfig,
      logger: mockLogger,
    });
    const source = { type: 'alert', id: uuidv4() };

    savedObjectsClient.bulkGet.mockResolvedValueOnce({
      saved_objects: [
        {
          id: '123',
          type: 'action',
          attributes: {
            actionTypeId: 'test.system-action',
          },
          references: [],
        },
      ],
    });
    savedObjectsClient.bulkCreate.mockResolvedValueOnce({
      saved_objects: [
        {
          id: '234',
          type: 'action_task_params',
          attributes: {
            actionId: 'system-connector-test.system-action',
          },
          references: [],
        },
      ],
    });
    await executeFn(savedObjectsClient, [
      {
        id: 'system-connector-test.system-action',
        params: { baz: false },
        spaceId: DEFAULT_SPACE_ID,
        apiKey: Buffer.from('system-connector-test.system-action:abc').toString('base64'),
        source: asSavedObjectExecutionSource(source),
        executionId: 'system-connector-.casesabc',
        relatedSavedObjects: [
          {
            id: 'some-id',
            namespace: 'some-namespace',
            type: 'some-type',
            typeId: 'some-typeId',
          },
        ],
        actionTypeId: 'mock-action',
      },
    ]);
    expect(mockTaskManager.bulkSchedule).toHaveBeenCalledTimes(1);
    expect(mockTaskManager.bulkSchedule.mock.calls[0]).toMatchInlineSnapshot(`
      Array [
        Array [
          Object {
            "params": Object {
              "actionTaskParamsId": "234",
              "spaceId": "default",
            },
            "scope": Array [
              "actions",
            ],
            "state": Object {},
            "taskType": "actions:test.system-action",
          },
        ],
      ]
    `);
    expect(savedObjectsClient.get).not.toHaveBeenCalled();
    expect(savedObjectsClient.bulkCreate).toHaveBeenCalledWith(
      [
        {
          type: 'action_task_params',
          attributes: {
            actionId: 'system-connector-test.system-action',
            params: { baz: false },
            apiKey: Buffer.from('system-connector-test.system-action:abc').toString('base64'),
            executionId: 'system-connector-.casesabc',
            source: 'SAVED_OBJECT',
            relatedSavedObjects: [
              {
                id: 'related_some-type_0',
                namespace: 'some-namespace',
                type: 'some-type',
                typeId: 'some-typeId',
              },
            ],
          },
          references: [
            {
              id: source.id,
              name: 'source',
              type: source.type,
            },
            {
              id: 'some-id',
              name: 'related_some-type_0',
              type: 'some-type',
            },
          ],
        },
      ],
      { refresh: false }
    );
  });

  test('throws when passing isESOCanEncrypt with false as a value', async () => {
    const executeFn = createBulkExecutionEnqueuerFunction({
      taskManager: mockTaskManager,
      isESOCanEncrypt: false,
      actionTypeRegistry: actionTypeRegistryMock.create(),
      inMemoryConnectors: [],
      configurationUtilities: mockActionsConfig,
      logger: mockLogger,
    });
    await expect(
      executeFn(savedObjectsClient, [
        {
          id: '123',
          params: { baz: false },
          spaceId: DEFAULT_SPACE_ID,
          executionId: '123abc',
          apiKey: null,
          source: asHttpRequestExecutionSource(request),
          actionTypeId: 'mock-action',
        },
      ])
    ).rejects.toThrowErrorMatchingInlineSnapshot(
      `"Unable to execute actions because the Encrypted Saved Objects plugin is missing encryption key. Please set xpack.encryptedSavedObjects.encryptionKey in the kibana.yml or use the bin/kibana-encryption-keys command."`
    );
  });

  test('filter outs the connectors when isMissingSecrets is true', async () => {
    const executeFn = createBulkExecutionEnqueuerFunction({
      taskManager: mockTaskManager,
      isESOCanEncrypt: true,
      actionTypeRegistry: actionTypeRegistryMock.create(),
      inMemoryConnectors: [],
      configurationUtilities: mockActionsConfig,
      logger: mockLogger,
    });
    savedObjectsClient.bulkGet.mockResolvedValueOnce({
      saved_objects: [
        {
          id: '123',
          type: 'action',
          attributes: {
            name: 'mock-action',
            isMissingSecrets: true,
            actionTypeId: 'mock-action',
          },
          references: [],
        },
        {
          id: '234',
          type: 'action',
          attributes: {
            name: 'mock-action-2',
            isMissingSecrets: false,
            actionTypeId: 'mock-action-2',
          },
          references: [],
        },
      ],
    });
    savedObjectsClient.bulkCreate.mockResolvedValueOnce({
      saved_objects: [
        {
          id: '234',
          type: 'action_task_params',
          attributes: {
            actionId: '123',
          },
          references: [],
        },
      ],
    });

    const result = await executeFn(savedObjectsClient, [
      {
        id: '123',
        params: { baz: false },
        spaceId: DEFAULT_SPACE_ID,
        executionId: '123abc',
        apiKey: null,
        source: asHttpRequestExecutionSource(request),
        actionTypeId: 'mock-action',
      },
      {
        id: '234',
        params: { baz: false },
        spaceId: DEFAULT_SPACE_ID,
        executionId: '123abc',
        apiKey: null,
        source: asHttpRequestExecutionSource(request),
        actionTypeId: 'mock-action-2',
      },
    ]);

    expect(result).toEqual({
      errors: false,
      items: [
        {
          actionTypeId: 'mock-action-2',
          id: '234',
          response: 'success',
        },
      ],
    });

    expect(mockLogger.warn).toHaveBeenCalledWith(
      'Skipped the actions for the connector: mock-action (123). Error: Unable to execute action because no secrets are defined for the "mock-action" connector.'
    );
  });

  test('skips the disabled action types', async () => {
    const mockedActionTypeRegistry = actionTypeRegistryMock.create();
    const executeFn = createBulkExecutionEnqueuerFunction({
      taskManager: mockTaskManager,
      isESOCanEncrypt: true,
      actionTypeRegistry: mockedActionTypeRegistry,
      inMemoryConnectors: [],
      configurationUtilities: mockActionsConfig,
      logger: mockLogger,
    });
    mockedActionTypeRegistry.ensureActionTypeEnabled.mockImplementation(() => {
      throw new Error('Fail');
    });
    savedObjectsClient.bulkGet.mockResolvedValueOnce({
      saved_objects: [
        {
          id: '123',
          type: 'action',
          attributes: {
            actionTypeId: 'mock-action',
            name: 'test-connector',
          },
          references: [],
        },
      ],
    });
    savedObjectsClient.bulkCreate.mockResolvedValueOnce({
      saved_objects: [
        {
          id: '234',
          type: 'action_task_params',
          attributes: {
            actionId: '123',
          },
          references: [],
        },
      ],
    });

    const result = await executeFn(savedObjectsClient, [
      {
        id: '123',
        params: { baz: false },
        spaceId: DEFAULT_SPACE_ID,
        executionId: '123abc',
        apiKey: null,
        source: asHttpRequestExecutionSource(request),
        actionTypeId: 'mock-action',
      },
    ]);

    expect(result).toEqual({
      errors: false,
      items: [],
    });

    expect(mockLogger.warn).toHaveBeenCalledWith(
      'Skipped the actions for the connector: test-connector (123). Error: Fail'
    );
  });

  test('should skip ensure action type if action type is preconfigured and license is valid', async () => {
    const mockedActionTypeRegistry = actionTypeRegistryMock.create();
    const executeFn = createBulkExecutionEnqueuerFunction({
      taskManager: mockTaskManager,
      isESOCanEncrypt: true,
      actionTypeRegistry: mockedActionTypeRegistry,
      inMemoryConnectors: [
        createMockInMemoryConnector({
          actionTypeId: 'mock-action',
          id: 'my-slack1',
          name: 'Slack #xyz',
          isPreconfigured: true,
        }),
      ],
      configurationUtilities: mockActionsConfig,
      logger: mockLogger,
    });
    mockedActionTypeRegistry.isActionExecutable.mockImplementation(() => true);
    savedObjectsClient.bulkGet.mockResolvedValueOnce({
      saved_objects: [
        {
          id: '123',
          type: 'action',
          attributes: {
            actionTypeId: 'mock-action',
          },
          references: [],
        },
      ],
    });
    savedObjectsClient.bulkCreate.mockResolvedValueOnce({
      saved_objects: [
        {
          id: '234',
          type: 'action_task_params',
          attributes: {
            actionId: '123',
          },
          references: [],
        },
      ],
    });

    await executeFn(savedObjectsClient, [
      {
        id: '123',
        params: { baz: false },
        spaceId: DEFAULT_SPACE_ID,
        executionId: '123abc',
        apiKey: null,
        source: asHttpRequestExecutionSource(request),
        actionTypeId: 'mock-action',
      },
    ]);

    expect(mockedActionTypeRegistry.ensureActionTypeEnabled).not.toHaveBeenCalled();
  });

  test('should skip ensure action type if action type is system action and license is valid', async () => {
    const mockedActionTypeRegistry = actionTypeRegistryMock.create();
    const executeFn = createBulkExecutionEnqueuerFunction({
      taskManager: mockTaskManager,
      isESOCanEncrypt: true,
      actionTypeRegistry: mockedActionTypeRegistry,
      inMemoryConnectors: [
        createMockInMemoryConnector({
          actionTypeId: 'test.system-action',
          id: 'system-connector-test.system-action',
          name: 'System action: test.system-action',
          isSystemAction: true,
        }),
      ],
      configurationUtilities: mockActionsConfig,
      logger: mockLogger,
    });
    mockedActionTypeRegistry.isActionExecutable.mockImplementation(() => true);
    savedObjectsClient.bulkGet.mockResolvedValueOnce({
      saved_objects: [
        {
          id: '123',
          type: 'action',
          attributes: {
            actionTypeId: 'test.system-action',
          },
          references: [],
        },
      ],
    });
    savedObjectsClient.bulkCreate.mockResolvedValueOnce({
      saved_objects: [
        {
          id: '234',
          type: 'action_task_params',
          attributes: {
            actionId: '123',
          },
          references: [],
        },
      ],
    });

    await executeFn(savedObjectsClient, [
      {
        id: '123',
        params: { baz: false },
        spaceId: DEFAULT_SPACE_ID,
        executionId: '123abc',
        apiKey: null,
        source: asHttpRequestExecutionSource(request),
        actionTypeId: 'mock-action',
      },
    ]);

    expect(mockedActionTypeRegistry.ensureActionTypeEnabled).not.toHaveBeenCalled();
  });

  test('returns queuedActionsLimitError response when the max number of queued actions has been reached', async () => {
    mockTaskManager.aggregate.mockResolvedValue({
      took: 1,
      timed_out: false,
      _shards: { total: 1, successful: 1, skipped: 0, failed: 0 },
      hits: { total: { value: 2, relation: 'eq' }, max_score: null, hits: [] },
      aggregations: {},
    });
    mockActionsConfig.getMaxQueued.mockReturnValueOnce(2);
    const executeFn = createBulkExecutionEnqueuerFunction({
      taskManager: mockTaskManager,
      actionTypeRegistry: actionTypeRegistryMock.create(),
      isESOCanEncrypt: true,
      inMemoryConnectors: [],
      configurationUtilities: mockActionsConfig,
      logger: mockLogger,
    });
    savedObjectsClient.bulkGet.mockResolvedValueOnce({
      saved_objects: [],
    });
    savedObjectsClient.bulkCreate.mockResolvedValueOnce({
      saved_objects: [],
    });
    expect(
      await executeFn(savedObjectsClient, [
        {
          id: '123',
          params: { baz: false },
          spaceId: DEFAULT_SPACE_ID,
          executionId: '123abc',
          apiKey: null,
          source: asHttpRequestExecutionSource(request),
          actionTypeId: 'mock-action',
        },
      ])
    ).toMatchInlineSnapshot(`
      Object {
        "errors": true,
        "items": Array [
          Object {
            "actionTypeId": "mock-action",
            "id": "123",
            "response": "queuedActionsLimitError",
            "uuid": undefined,
          },
        ],
      }
    `);
    expect(mockTaskManager.bulkSchedule).toHaveBeenCalledTimes(1);
    expect(mockTaskManager.bulkSchedule.mock.calls[0]).toMatchInlineSnapshot(`
      Array [
        Array [],
      ]
    `);
  });

  test('skips the actions of a connector that is not found and schedules the rest', async () => {
    const executeFn = createBulkExecutionEnqueuerFunction({
      taskManager: mockTaskManager,
      actionTypeRegistry: actionTypeRegistryMock.create(),
      isESOCanEncrypt: true,
      inMemoryConnectors: [],
      configurationUtilities: mockActionsConfig,
      logger: mockLogger,
    });
    savedObjectsClient.bulkGet.mockResolvedValueOnce({
      saved_objects: [
        {
          id: '123',
          type: 'action',
          attributes: { actionTypeId: 'mock-action' },
          references: [],
        },
        {
          id: '456',
          type: 'action',
          attributes: {},
          references: [],
          error: {
            error: 'Not Found',
            message: 'Saved object [action/456] not found',
            statusCode: 404,
          },
        },
      ],
    });
    savedObjectsClient.bulkCreate.mockResolvedValueOnce({
      saved_objects: [
        {
          id: '234',
          type: 'action_task_params',
          attributes: { actionId: '123' },
          references: [],
        },
      ],
    });

    const result = await executeFn(savedObjectsClient, [
      {
        id: '123',
        uuid: 'aaa',
        params: { baz: false },
        spaceId: DEFAULT_SPACE_ID,
        executionId: '123abc',
        apiKey: null,
        source: asHttpRequestExecutionSource(request),
        actionTypeId: 'mock-action',
      },
      {
        id: '456',
        uuid: 'bbb',
        params: { baz: false },
        spaceId: DEFAULT_SPACE_ID,
        executionId: '123abc',
        apiKey: null,
        source: asHttpRequestExecutionSource(request),
        actionTypeId: 'mock-action',
      },
    ]);

    expect(result).toEqual({
      errors: true,
      items: [
        { id: '123', uuid: 'aaa', actionTypeId: 'mock-action', response: 'success' },
        {
          id: '456',
          uuid: 'bbb',
          actionTypeId: 'mock-action',
          response: 'connectorNotFoundError',
        },
      ],
    });
    expect(savedObjectsClient.bulkCreate).toHaveBeenCalledTimes(1);
    expect(savedObjectsClient.bulkCreate.mock.calls[0][0]).toHaveLength(1);
    expect(savedObjectsClient.bulkCreate.mock.calls[0][0][0].attributes).toEqual(
      expect.objectContaining({ actionId: '123' })
    );
    expect(mockTaskManager.bulkSchedule).toHaveBeenCalledTimes(1);
    expect(mockTaskManager.bulkSchedule.mock.calls[0][0]).toHaveLength(1);
    expect(mockLogger.warn).toHaveBeenCalledWith(
      'Skipped the actions for the connector: 456. Error: connector not found.'
    );
  });

  test('throws when fetching a connector fails with an error other than not found', async () => {
    const executeFn = createBulkExecutionEnqueuerFunction({
      taskManager: mockTaskManager,
      actionTypeRegistry: actionTypeRegistryMock.create(),
      isESOCanEncrypt: true,
      inMemoryConnectors: [],
      configurationUtilities: mockActionsConfig,
      logger: mockLogger,
    });
    const error = { error: 'Forbidden', message: 'Forbidden', statusCode: 403 };
    savedObjectsClient.bulkGet.mockResolvedValueOnce({
      saved_objects: [{ id: '123', type: 'action', attributes: {}, references: [], error }],
    });

    await expect(
      executeFn(savedObjectsClient, [
        {
          id: '123',
          params: { baz: false },
          spaceId: DEFAULT_SPACE_ID,
          executionId: '123abc',
          apiKey: null,
          source: asHttpRequestExecutionSource(request),
          actionTypeId: 'mock-action',
        },
      ])
    ).rejects.toEqual(error);
    expect(mockTaskManager.bulkSchedule).not.toHaveBeenCalled();
  });

  test('passes through action uuid if provided', async () => {
    mockTaskManager.aggregate.mockResolvedValue({
      took: 1,
      timed_out: false,
      _shards: { total: 1, successful: 1, skipped: 0, failed: 0 },
      hits: { total: { value: 2, relation: 'eq' }, max_score: null, hits: [] },
      aggregations: {},
    });
    mockActionsConfig.getMaxQueued.mockReturnValueOnce(3);
    const executeFn = createBulkExecutionEnqueuerFunction({
      taskManager: mockTaskManager,
      actionTypeRegistry: actionTypeRegistryMock.create(),
      isESOCanEncrypt: true,
      inMemoryConnectors: [],
      configurationUtilities: mockActionsConfig,
      logger: mockLogger,
    });
    savedObjectsClient.bulkGet.mockResolvedValueOnce({
      saved_objects: [
        { id: '123', type: 'action', attributes: { actionTypeId: 'mock-action' }, references: [] },
      ],
    });
    savedObjectsClient.bulkCreate.mockResolvedValueOnce({
      saved_objects: [
        { id: '234', type: 'action_task_params', attributes: { actionId: '123' }, references: [] },
      ],
    });
    expect(
      await executeFn(savedObjectsClient, [
        {
          id: '123',
          params: { baz: false },
          spaceId: DEFAULT_SPACE_ID,
          executionId: '123abc',
          apiKey: null,
          source: asHttpRequestExecutionSource(request),
          actionTypeId: 'mock-action',
          uuid: 'aaa',
        },
        {
          id: '123',
          params: { baz: false },
          spaceId: DEFAULT_SPACE_ID,
          executionId: '456xyz',
          apiKey: null,
          source: asHttpRequestExecutionSource(request),
          actionTypeId: 'mock-action',
          uuid: 'bbb',
        },
      ])
    ).toMatchInlineSnapshot(`
      Object {
        "errors": true,
        "items": Array [
          Object {
            "actionTypeId": "mock-action",
            "id": "123",
            "response": "success",
            "uuid": "aaa",
          },
          Object {
            "actionTypeId": "mock-action",
            "id": "123",
            "response": "queuedActionsLimitError",
            "uuid": "bbb",
          },
        ],
      }
    `);
    expect(mockTaskManager.bulkSchedule).toHaveBeenCalledTimes(1);
    expect(mockTaskManager.bulkSchedule.mock.calls[0]).toMatchInlineSnapshot(`
      Array [
        Array [
          Object {
            "params": Object {
              "actionTaskParamsId": "234",
              "spaceId": "default",
            },
            "scope": Array [
              "actions",
            ],
            "state": Object {},
            "taskType": "actions:mock-action",
          },
        ],
      ]
    `);
  });

  test('uses priority if specified', async () => {
    mockTaskManager.aggregate.mockResolvedValue({
      took: 1,
      timed_out: false,
      _shards: { total: 1, successful: 1, skipped: 0, failed: 0 },
      hits: { total: { value: 2, relation: 'eq' }, max_score: null, hits: [] },
      aggregations: {},
    });
    mockActionsConfig.getMaxQueued.mockReturnValueOnce(3);
    const executeFn = createBulkExecutionEnqueuerFunction({
      taskManager: mockTaskManager,
      actionTypeRegistry: actionTypeRegistryMock.create(),
      isESOCanEncrypt: true,
      inMemoryConnectors: [],
      configurationUtilities: mockActionsConfig,
      logger: mockLogger,
    });
    savedObjectsClient.bulkGet.mockResolvedValueOnce({
      saved_objects: [
        { id: '123', type: 'action', attributes: { actionTypeId: 'mock-action' }, references: [] },
      ],
    });
    savedObjectsClient.bulkCreate.mockResolvedValueOnce({
      saved_objects: [
        { id: '234', type: 'action_task_params', attributes: { actionId: '123' }, references: [] },
      ],
    });
    expect(
      await executeFn(savedObjectsClient, [
        {
          id: '123',
          params: { baz: false },
          spaceId: DEFAULT_SPACE_ID,
          executionId: '123abc',
          apiKey: null,
          source: asHttpRequestExecutionSource(request),
          actionTypeId: 'mock-action',
          priority: TaskPriority.Maintenance,
        },
        {
          id: '123',
          params: { baz: false },
          spaceId: DEFAULT_SPACE_ID,
          executionId: '456xyz',
          apiKey: null,
          source: asHttpRequestExecutionSource(request),
          actionTypeId: 'mock-action',
        },
      ])
    ).toMatchInlineSnapshot(`
      Object {
        "errors": true,
        "items": Array [
          Object {
            "actionTypeId": "mock-action",
            "id": "123",
            "response": "success",
            "uuid": undefined,
          },
          Object {
            "actionTypeId": "mock-action",
            "id": "123",
            "response": "queuedActionsLimitError",
            "uuid": undefined,
          },
        ],
      }
    `);
    expect(mockTaskManager.bulkSchedule).toHaveBeenCalledTimes(1);
    expect(mockTaskManager.bulkSchedule.mock.calls[0]).toMatchInlineSnapshot(`
      Array [
        Array [
          Object {
            "params": Object {
              "actionTaskParamsId": "234",
              "spaceId": "default",
            },
            "priority": 1,
            "scope": Array [
              "actions",
            ],
            "state": Object {},
            "taskType": "actions:mock-action",
          },
        ],
      ]
    `);
  });

  test('does not validate params when enqueueing', async () => {
    const parse = jest.fn();
    const customValidator = jest.fn();
    const actionTypeRegistry = actionTypeRegistryMock.create();
    actionTypeRegistry.get.mockReturnValue({
      id: 'mock-action',
      name: 'Mock',
      minimumLicenseRequired: 'basic',
      supportedFeatureIds: ['alerting'],
      validate: {
        config: { schema: { parse } },
        secrets: { schema: { parse } },
        params: { schema: { parse }, customValidator },
      },
      executor: jest.fn(),
    });
    const executeFn = createBulkExecutionEnqueuerFunction({
      taskManager: mockTaskManager,
      actionTypeRegistry,
      isESOCanEncrypt: true,
      inMemoryConnectors: [],
      configurationUtilities: mockActionsConfig,
      logger: mockLogger,
    });
    savedObjectsClient.bulkGet.mockResolvedValueOnce({
      saved_objects: [
        {
          id: '123',
          type: 'action',
          attributes: { actionTypeId: 'mock-action', specVersion: '1.0' },
          references: [],
        },
      ],
    });
    savedObjectsClient.bulkCreate.mockResolvedValueOnce({
      saved_objects: [
        { id: '234', type: 'action_task_params', attributes: { actionId: '123' }, references: [] },
      ],
    });

    await executeFn(savedObjectsClient, [
      {
        id: '123',
        params: { baz: false },
        spaceId: DEFAULT_SPACE_ID,
        executionId: '123abc',
        apiKey: null,
        source: asHttpRequestExecutionSource(request),
        actionTypeId: 'mock-action',
      },
    ]);

    expect(mockTaskManager.bulkSchedule).toHaveBeenCalledTimes(1);
    expect(parse).not.toHaveBeenCalled();
    expect(customValidator).not.toHaveBeenCalled();
  });

  test('uses apiKeyId if specified', async () => {
    mockTaskManager.aggregate.mockResolvedValue({
      took: 1,
      timed_out: false,
      _shards: { total: 1, successful: 1, skipped: 0, failed: 0 },
      hits: { total: { value: 2, relation: 'eq' }, max_score: null, hits: [] },
      aggregations: {},
    });
    mockActionsConfig.getMaxQueued.mockReturnValueOnce(3);
    const executeFn = createBulkExecutionEnqueuerFunction({
      taskManager: mockTaskManager,
      actionTypeRegistry: actionTypeRegistryMock.create(),
      isESOCanEncrypt: true,
      inMemoryConnectors: [],
      configurationUtilities: mockActionsConfig,
      logger: mockLogger,
    });
    savedObjectsClient.bulkGet.mockResolvedValueOnce({
      saved_objects: [
        { id: '123', type: 'action', attributes: { actionTypeId: 'mock-action' }, references: [] },
      ],
    });
    savedObjectsClient.bulkCreate.mockResolvedValueOnce({
      saved_objects: [
        { id: '234', type: 'action_task_params', attributes: { actionId: '123' }, references: [] },
      ],
    });
    expect(
      await executeFn(savedObjectsClient, [
        {
          id: '123',
          params: { baz: false },
          spaceId: DEFAULT_SPACE_ID,
          executionId: '123abc',
          apiKey: null,
          source: asHttpRequestExecutionSource(request),
          actionTypeId: 'mock-action',
          apiKeyId: '235qgbdbqet',
        },
        {
          id: '123',
          params: { baz: false },
          spaceId: DEFAULT_SPACE_ID,
          executionId: '456xyz',
          apiKey: null,
          source: asHttpRequestExecutionSource(request),
          actionTypeId: 'mock-action',
          apiKeyId: '235qgbdbqet',
        },
      ])
    ).toMatchInlineSnapshot(`
      Object {
        "errors": true,
        "items": Array [
          Object {
            "actionTypeId": "mock-action",
            "id": "123",
            "response": "success",
            "uuid": undefined,
          },
          Object {
            "actionTypeId": "mock-action",
            "id": "123",
            "response": "queuedActionsLimitError",
            "uuid": undefined,
          },
        ],
      }
    `);

    expect(savedObjectsClient.bulkCreate).toHaveBeenCalledWith(
      [
        {
          attributes: {
            actionId: '123',
            apiKey: null,
            apiKeyId: '235qgbdbqet',
            consumer: undefined,
            executionId: '123abc',
            params: {
              baz: false,
            },
            relatedSavedObjects: undefined,
            source: 'HTTP_REQUEST',
          },
          references: [
            {
              id: '123',
              name: 'actionRef',
              type: 'action',
            },
          ],
          type: 'action_task_params',
        },
      ],
      { refresh: false }
    );
    expect(mockTaskManager.bulkSchedule).toHaveBeenCalledTimes(1);
    expect(mockTaskManager.bulkSchedule.mock.calls[0]).toMatchInlineSnapshot(`
      Array [
        Array [
          Object {
            "params": Object {
              "actionTaskParamsId": "234",
              "spaceId": "default",
            },
            "scope": Array [
              "actions",
            ],
            "state": Object {},
            "taskType": "actions:mock-action",
          },
        ],
      ]
    `);
  });

  describe('ensureConnectorsExecutable', () => {
    const createExecuteFn = () =>
      createBulkExecutionEnqueuerFunction({
        taskManager: mockTaskManager,
        actionTypeRegistry: actionTypeRegistryMock.create(),
        isESOCanEncrypt: true,
        inMemoryConnectors: [
          createMockInMemoryConnector({
            id: 'in-memory',
            actionTypeId: 'mock-action',
            isPreconfigured: true,
            name: 'x',
          }),
        ],
        configurationUtilities: mockActionsConfig,
        logger: mockLogger,
      });

    const action = (id: string) => ({
      id,
      params: { baz: false },
      spaceId: DEFAULT_SPACE_ID,
      executionId: '123abc',
      apiKey: null,
      source: asHttpRequestExecutionSource(request),
      actionTypeId: 'mock-action',
    });

    test('gets only the stored connectors that were found, once each', async () => {
      const ensureConnectorsExecutable = jest.fn().mockResolvedValue(undefined);
      savedObjectsClient.bulkGet.mockResolvedValueOnce({
        saved_objects: [
          {
            id: '123',
            type: 'action',
            attributes: { actionTypeId: 'mock-action', name: 'my connector' },
            references: [],
          },
          {
            id: '456',
            type: 'action',
            attributes: {},
            references: [],
            error: { error: 'Not Found', message: 'not found', statusCode: 404 },
          },
        ],
      });
      savedObjectsClient.bulkCreate.mockResolvedValueOnce({
        saved_objects: [
          {
            id: '234',
            type: 'action_task_params',
            attributes: { actionId: '123' },
            references: [],
          },
        ],
      });

      const result = await createExecuteFn()(
        savedObjectsClient,
        [action('123'), action('123'), action('456'), action('in-memory')],
        ensureConnectorsExecutable
      );

      expect(ensureConnectorsExecutable).toHaveBeenCalledTimes(1);
      expect(ensureConnectorsExecutable).toHaveBeenCalledWith([
        { id: '123', name: 'my connector' },
      ]);
      expect(result.items.filter((item) => item.response === 'connectorNotFoundError')).toEqual([
        expect.objectContaining({ id: '456' }),
      ]);
    });

    test('is not called when there are no stored connectors', async () => {
      const ensureConnectorsExecutable = jest.fn().mockResolvedValue(undefined);
      savedObjectsClient.bulkCreate.mockResolvedValueOnce({ saved_objects: [] });

      await createExecuteFn()(
        savedObjectsClient,
        [action('in-memory')],
        ensureConnectorsExecutable
      );

      expect(ensureConnectorsExecutable).not.toHaveBeenCalled();
    });

    test('stops before anything is queued when it throws', async () => {
      const error = new Error('denied');
      const ensureConnectorsExecutable = jest.fn().mockRejectedValue(error);
      savedObjectsClient.bulkGet.mockResolvedValueOnce({
        saved_objects: [
          {
            id: '123',
            type: 'action',
            attributes: { actionTypeId: 'mock-action' },
            references: [],
          },
        ],
      });

      await expect(
        createExecuteFn()(savedObjectsClient, [action('123')], ensureConnectorsExecutable)
      ).rejects.toBe(error);
      expect(savedObjectsClient.bulkCreate).not.toHaveBeenCalled();
      expect(mockTaskManager.bulkSchedule).not.toHaveBeenCalled();
    });

    test('keeps the behavior without a callback', async () => {
      savedObjectsClient.bulkGet.mockResolvedValueOnce({
        saved_objects: [
          {
            id: '123',
            type: 'action',
            attributes: { actionTypeId: 'mock-action' },
            references: [],
          },
        ],
      });
      savedObjectsClient.bulkCreate.mockResolvedValueOnce({
        saved_objects: [
          {
            id: '234',
            type: 'action_task_params',
            attributes: { actionId: '123' },
            references: [],
          },
        ],
      });

      await createExecuteFn()(savedObjectsClient, [action('123')]);

      expect(mockTaskManager.bulkSchedule).toHaveBeenCalledTimes(1);
    });
  });
});
