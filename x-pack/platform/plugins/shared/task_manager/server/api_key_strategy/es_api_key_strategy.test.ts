/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SavedObjectsBulkCreateObject } from '@kbn/core/server';
import { loggingSystemMock, savedObjectsClientMock } from '@kbn/core/server/mocks';
import type { SavedObjectError } from '@kbn/core-saved-objects-common';
import { ApiKeyType } from '../config';
import type { ConcreteTaskInstance } from '../task';
import { TaskStatus } from '../task';
import { EsApiKeyStrategy } from './es_api_key_strategy';
import { taskManagerUiamTelemetry } from '../otel/uiam_telemetry';
import { asSpaceId } from '@kbn/core-spaces-common';

const mockTaskInstance = (overrides: Partial<ConcreteTaskInstance> = {}): ConcreteTaskInstance => ({
  id: 'task-1',
  taskType: 'report',
  params: {},
  state: {},
  scheduledAt: new Date(),
  attempts: 0,
  status: TaskStatus.Running,
  runAt: new Date(),
  startedAt: new Date(),
  retryAt: null,
  ownerId: null,
  ...overrides,
});

describe('EsApiKeyStrategy', () => {
  const strategy = new EsApiKeyStrategy();

  test('shouldGrantUiam is false', () => {
    expect(strategy.shouldGrantUiam).toBe(false);
  });

  test('typeToUse is ES', () => {
    expect(strategy.typeToUse).toBe(ApiKeyType.ES);
  });

  describe('getApiKeyForFakeRequest', () => {
    let recordTaskRunSpy: jest.SpyInstance;

    beforeEach(() => {
      recordTaskRunSpy = jest
        .spyOn(taskManagerUiamTelemetry, 'recordTaskRun')
        .mockImplementation(() => {});
    });

    afterEach(() => {
      recordTaskRunSpy.mockRestore();
    });

    test('returns apiKey from task instance and records an ES task run', () => {
      const task = mockTaskInstance({ apiKey: 'es-encoded-key' });
      expect(strategy.getApiKeyForFakeRequest(task)).toBe('es-encoded-key');
      expect(recordTaskRunSpy).toHaveBeenCalledWith('es_api_key', 'config');
    });

    test('returns undefined and does not record a task run when task has no keys', () => {
      const task = mockTaskInstance();
      expect(strategy.getApiKeyForFakeRequest(task)).toBeUndefined();
      // Non-user-scoped tasks must not be recorded on the task_run counter.
      expect(recordTaskRunSpy).not.toHaveBeenCalled();
    });

    test('records a "none" task run for a user-scoped task without an ES apiKey', () => {
      const task = mockTaskInstance({
        userScope: {
          apiKeyId: 'es-key-id',
          spaceId: asSpaceId('default'),
          apiKeyCreatedByUser: false,
        },
      });
      expect(strategy.getApiKeyForFakeRequest(task)).toBeUndefined();
      expect(recordTaskRunSpy).toHaveBeenCalledWith('none', 'not_set');
    });

    test('skips telemetry when recordTelemetry is false', () => {
      const task = mockTaskInstance({ apiKey: 'es-encoded-key' });
      expect(strategy.getApiKeyForFakeRequest(task, { recordTelemetry: false })).toBe(
        'es-encoded-key'
      );
      expect(recordTaskRunSpy).not.toHaveBeenCalled();
    });
  });

  describe('getApiKeyIdsForInvalidation', () => {
    test('returns ES apiKeyId from userScope', () => {
      const task = mockTaskInstance({
        apiKey: 'es-key',
        userScope: {
          apiKeyId: 'es-key-id',
          spaceId: asSpaceId('default'),
          apiKeyCreatedByUser: false,
        },
      });

      expect(strategy.getApiKeyIdsForInvalidation(task)).toEqual([{ apiKeyId: 'es-key-id' }]);
    });

    test('returns empty array when userScope is missing', () => {
      const task = mockTaskInstance({ apiKey: 'es-key' });
      expect(strategy.getApiKeyIdsForInvalidation(task)).toEqual([]);
    });

    test('returns empty array when apiKeyCreatedByUser is true', () => {
      const task = mockTaskInstance({
        apiKey: 'es-key',
        userScope: {
          apiKeyId: 'es-key-id',
          spaceId: asSpaceId('default'),
          apiKeyCreatedByUser: true,
        },
      });

      expect(strategy.getApiKeyIdsForInvalidation(task)).toEqual([]);
    });

    test('also emits a UIAM invalidation target when task has a residual uiamApiKey (post-rollback)', () => {
      // Simulates a task scheduled under EsAndUiamApiKeyStrategy that now has
      // a lingering UIAM key after the deployment rolled back to EsApiKeyStrategy.
      const task = mockTaskInstance({
        apiKey: 'es-key',
        uiamApiKey: 'essu_uiam-key',
        userScope: {
          apiKeyId: 'es-key-id',
          uiamApiKeyId: 'uiam-key-id',
          spaceId: asSpaceId('default'),
          apiKeyCreatedByUser: false,
        },
      });

      expect(strategy.getApiKeyIdsForInvalidation(task)).toEqual([
        { apiKeyId: 'es-key-id' },
        { apiKeyId: 'uiam-key-id', uiamApiKey: 'essu_uiam-key' },
      ]);
    });

    test('does not emit UIAM target when userScope.uiamApiKeyId is present but uiamApiKey value is missing', () => {
      const task = mockTaskInstance({
        apiKey: 'es-key',
        userScope: {
          apiKeyId: 'es-key-id',
          uiamApiKeyId: 'uiam-key-id',
          spaceId: asSpaceId('default'),
          apiKeyCreatedByUser: false,
        },
      });

      expect(strategy.getApiKeyIdsForInvalidation(task)).toEqual([{ apiKeyId: 'es-key-id' }]);
    });

    test('returns empty array when apiKeyCreatedByUser is true even if a residual uiamApiKey is present', () => {
      const task = mockTaskInstance({
        apiKey: 'es-key',
        uiamApiKey: 'essu_uiam-key',
        userScope: {
          apiKeyId: 'es-key-id',
          uiamApiKeyId: 'uiam-key-id',
          spaceId: asSpaceId('default'),
          apiKeyCreatedByUser: true,
        },
      });

      expect(strategy.getApiKeyIdsForInvalidation(task)).toEqual([]);
    });
  });

  describe('markForInvalidation', () => {
    const rejectedWrite = {
      error: 'Internal Server Error',
      message: 'Unexpected bulk response [429] es_rejected_execution_exception: rejected',
      statusCode: 500,
    };

    const toQueueWriteResult = (
      { type, attributes }: SavedObjectsBulkCreateObject<unknown>,
      error?: SavedObjectError
    ) => ({ id: 'queued', type, attributes, references: [], ...(error ? { error } : {}) });

    const createInvalidationSoClient = () => {
      const soClient = savedObjectsClientMock.create();
      soClient.bulkCreate.mockImplementation(
        async (objects: Array<SavedObjectsBulkCreateObject<unknown>>) => ({
          saved_objects: objects.map((object) => toQueueWriteResult(object)),
        })
      );
      return soClient;
    };

    test('creates invalidation SOs for ES keys', async () => {
      const logger = loggingSystemMock.createLogger();
      const soClient = createInvalidationSoClient();

      await strategy.markForInvalidation(
        [{ apiKeyId: 'key-1' }, { apiKeyId: 'key-2' }],
        logger,
        soClient
      );

      expect(soClient.bulkCreate).toHaveBeenCalledWith([
        {
          attributes: { apiKeyId: 'key-1', createdAt: expect.any(String) },
          type: 'api_key_to_invalidate',
        },
        {
          attributes: { apiKeyId: 'key-2', createdAt: expect.any(String) },
          type: 'api_key_to_invalidate',
        },
      ]);
    });

    test('creates one invalidation SO for a key that several tasks share', async () => {
      const logger = loggingSystemMock.createLogger();
      const soClient = createInvalidationSoClient();

      await strategy.markForInvalidation(
        [
          { apiKeyId: 'key-1' },
          { apiKeyId: 'uiam-key-1', uiamApiKey: 'essu_uiam-key' },
          { apiKeyId: 'key-1' },
          { apiKeyId: 'uiam-key-1', uiamApiKey: 'essu_uiam-key' },
        ],
        logger,
        soClient
      );

      expect(soClient.bulkCreate).toHaveBeenCalledWith([
        {
          attributes: { apiKeyId: 'key-1', createdAt: expect.any(String) },
          type: 'api_key_to_invalidate',
        },
        {
          attributes: {
            apiKeyId: 'uiam-key-1',
            createdAt: expect.any(String),
            uiamApiKey: 'essu_uiam-key',
          },
          type: 'api_key_to_invalidate',
        },
      ]);
    });

    test('keeps an invalidation SO for each running task that holds the same key', async () => {
      const logger = loggingSystemMock.createLogger();
      const soClient = createInvalidationSoClient();
      const taskStartedAt = '2026-10-05T00:00:00.000Z';

      await strategy.markForInvalidation(
        [
          { apiKeyId: 'key-1', taskId: 'task-1', taskStartedAt },
          { apiKeyId: 'key-1', taskId: 'task-2', taskStartedAt },
          { apiKeyId: 'key-1' },
        ],
        logger,
        soClient
      );

      expect(soClient.bulkCreate).toHaveBeenCalledWith([
        {
          attributes: {
            apiKeyId: 'key-1',
            createdAt: expect.any(String),
            taskId: 'task-1',
            taskStartedAt,
          },
          type: 'api_key_to_invalidate',
        },
        {
          attributes: {
            apiKeyId: 'key-1',
            createdAt: expect.any(String),
            taskId: 'task-2',
            taskStartedAt,
          },
          type: 'api_key_to_invalidate',
        },
        {
          attributes: { apiKeyId: 'key-1', createdAt: expect.any(String) },
          type: 'api_key_to_invalidate',
        },
      ]);
    });

    test('does nothing when targets array is empty', async () => {
      const logger = loggingSystemMock.createLogger();
      const soClient = createInvalidationSoClient();

      await strategy.markForInvalidation([], logger, soClient);

      expect(soClient.bulkCreate).not.toHaveBeenCalled();
    });

    test('logs error when bulkCreate fails', async () => {
      const logger = loggingSystemMock.createLogger();
      const soClient = createInvalidationSoClient();
      soClient.bulkCreate.mockRejectedValueOnce(new Error('SO error'));

      await strategy.markForInvalidation([{ apiKeyId: 'key-1' }], logger, soClient);

      expect(logger.error).toHaveBeenCalledWith(
        expect.stringContaining('Failed to bulk mark 1 API keys for invalidation')
      );
    });

    test('retries only the queue writes that were rejected', async () => {
      const logger = loggingSystemMock.createLogger();
      const soClient = createInvalidationSoClient();
      soClient.bulkCreate.mockImplementationOnce(
        async ([first, second]: Array<SavedObjectsBulkCreateObject<unknown>>) => ({
          saved_objects: [toQueueWriteResult(first), toQueueWriteResult(second, rejectedWrite)],
        })
      );

      await strategy.markForInvalidation(
        [{ apiKeyId: 'key-1' }, { apiKeyId: 'key-2' }],
        logger,
        soClient
      );

      expect(soClient.bulkCreate).toHaveBeenCalledTimes(2);
      const [[firstWrite], [retriedWrite]] = soClient.bulkCreate.mock.calls;
      expect(firstWrite).toHaveLength(2);
      expect(retriedWrite).toEqual([firstWrite[1]]);
      expect(retriedWrite[0].attributes).toEqual({
        apiKeyId: 'key-2',
        createdAt: expect.any(String),
      });
      expect(logger.error).not.toHaveBeenCalled();
    });

    test('logs the keys whose queue write is still rejected after the retries', async () => {
      const logger = loggingSystemMock.createLogger();
      const soClient = createInvalidationSoClient();
      soClient.bulkCreate.mockImplementation(
        async (objects: Array<SavedObjectsBulkCreateObject<unknown>>) => ({
          saved_objects: objects.map((object) =>
            toQueueWriteResult(
              object,
              (object.attributes as { apiKeyId: string }).apiKeyId === 'key-1'
                ? undefined
                : rejectedWrite
            )
          ),
        })
      );

      await strategy.markForInvalidation(
        [
          { apiKeyId: 'key-1' },
          { apiKeyId: 'key-2' },
          { apiKeyId: 'uiam-key-1', uiamApiKey: 'essu_uiam-key' },
        ],
        logger,
        soClient
      );

      expect(soClient.bulkCreate).toHaveBeenCalledTimes(3);
      expect(logger.error).toHaveBeenCalledTimes(1);
      expect(logger.error).toHaveBeenCalledWith(
        `Failed to mark API keys ["key-2", "uiam-key-1"] for invalidation after 3 attempts: ${rejectedWrite.message}`
      );
    });

    test('waits longer before each retry of a rejected queue write', async () => {
      jest.useFakeTimers();
      try {
        const soClient = createInvalidationSoClient();
        soClient.bulkCreate.mockImplementation(
          async (objects: Array<SavedObjectsBulkCreateObject<unknown>>) => ({
            saved_objects: objects.map((object) => toQueueWriteResult(object, rejectedWrite)),
          })
        );

        const marked = strategy.markForInvalidation(
          [{ apiKeyId: 'key-1' }],
          loggingSystemMock.createLogger(),
          soClient
        );

        await jest.advanceTimersByTimeAsync(249);
        expect(soClient.bulkCreate).toHaveBeenCalledTimes(1);
        await jest.advanceTimersByTimeAsync(1);
        expect(soClient.bulkCreate).toHaveBeenCalledTimes(2);
        await jest.advanceTimersByTimeAsync(499);
        expect(soClient.bulkCreate).toHaveBeenCalledTimes(2);
        await jest.advanceTimersByTimeAsync(1);
        expect(soClient.bulkCreate).toHaveBeenCalledTimes(3);
        await marked;
      } finally {
        jest.useRealTimers();
      }
    });

    test('logs error when a retry fails', async () => {
      const logger = loggingSystemMock.createLogger();
      const soClient = createInvalidationSoClient();
      soClient.bulkCreate
        .mockImplementationOnce(
          async ([first, second]: Array<SavedObjectsBulkCreateObject<unknown>>) => ({
            saved_objects: [toQueueWriteResult(first), toQueueWriteResult(second, rejectedWrite)],
          })
        )
        .mockRejectedValueOnce(new Error('SO error'));

      await strategy.markForInvalidation(
        [{ apiKeyId: 'key-1' }, { apiKeyId: 'key-2' }],
        logger,
        soClient
      );

      expect(soClient.bulkCreate).toHaveBeenCalledTimes(2);
      expect(logger.error).toHaveBeenCalledWith(
        'Failed to bulk mark 1 API keys for invalidation: SO error'
      );
    });
  });
});
