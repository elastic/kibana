/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import { loggingSystemMock, savedObjectsRepositoryMock } from '@kbn/core/server/mocks';
import { getApiKeyIdsToInvalidate } from './get_api_key_ids_to_invalidate';
import type {
  EncryptedSavedObjectsClient,
  EncryptedSavedObjectsClientOptions,
} from '@kbn/encrypted-saved-objects-shared';
import { savedObjectsClientMock } from '@kbn/core-saved-objects-api-server-mocks';

const internalSavedObjectsRepository = savedObjectsRepositoryMock.create();
const logger = loggingSystemMock.createLogger();

const mockInvalidatePendingApiKeyObject1 = {
  id: '1',
  type: 'api_key_pending_invalidation',
  attributes: {
    apiKeyId: 'abcd====!',
    createdAt: '2024-04-11T17:08:44.035Z',
  },
  references: [],
};
const mockInvalidatePendingApiKeyObject2 = {
  id: '2',
  type: 'api_key_pending_invalidation',
  attributes: {
    apiKeyId: 'xyz!==!',
    createdAt: '2024-04-11T17:08:44.035Z',
  },
  references: [],
};

const mockInvalidatePendingUIAMApiKeyObject = {
  id: '2',
  type: 'api_key_pending_invalidation',
  attributes: {
    apiKeyId: '111',
    createdAt: '2024-04-11T17:08:44.035Z',
    uiamApiKey: 'essu_test_uiam_api_key',
  },
  references: [],
};

function createEncryptedSavedObjectsClientMock(opts?: EncryptedSavedObjectsClientOptions) {
  return {
    getDecryptedAsInternalUser: jest.fn(),
    createPointInTimeFinderDecryptedAsInternalUser: jest.fn((findOptions, deps) =>
      savedObjectsClientMock.create().createPointInTimeFinder(findOptions, deps)
    ),
  } as unknown as jest.Mocked<EncryptedSavedObjectsClient>;
}

describe('getApiKeyIdsToInvalidate', () => {
  beforeEach(() => {
    // The repository mock is shared, so drop calls recorded by earlier tests.
    jest.clearAllMocks();
    internalSavedObjectsRepository.createPointInTimeFinder.mockImplementation(() => ({
      find: async function* find() {},
      close: jest.fn().mockResolvedValue(undefined),
    }));
  });

  describe('with encryptedSavedObjectsClient', () => {
    afterEach(() => {
      jest.clearAllMocks();
    });
    const encryptedSavedObjectsClient = createEncryptedSavedObjectsClientMock();

    test('should get decrypted api key pending invalidation saved object', async () => {
      encryptedSavedObjectsClient.getDecryptedAsInternalUser.mockResolvedValueOnce(
        mockInvalidatePendingApiKeyObject1
      );
      encryptedSavedObjectsClient.getDecryptedAsInternalUser.mockResolvedValueOnce(
        mockInvalidatePendingApiKeyObject2
      );

      const result = await getApiKeyIdsToInvalidate({
        apiKeySOsPendingInvalidation: {
          saved_objects: [
            {
              id: '1',
              type: 'api_key_pending_invalidation',
              attributes: { apiKeyId: 'encryptedencrypted', createdAt: '2024-04-11T17:08:44.035Z' },
              references: [],
            },
            {
              id: '2',
              type: 'api_key_pending_invalidation',
              attributes: { apiKeyId: 'encryptedencrypted', createdAt: '2024-04-11T17:08:44.035Z' },
              references: [],
            },
          ],
        },
        encryptedSavedObjectsClient,
        logger,
        savedObjectsClient: internalSavedObjectsRepository,
        savedObjectType: 'api_key_pending_invalidation',
        savedObjectTypesToQuery: [],
      });

      expect(encryptedSavedObjectsClient.getDecryptedAsInternalUser).toHaveBeenCalledTimes(2);
      expect(encryptedSavedObjectsClient.getDecryptedAsInternalUser).toHaveBeenNthCalledWith(
        1,
        'api_key_pending_invalidation',
        '1'
      );
      expect(encryptedSavedObjectsClient.getDecryptedAsInternalUser).toHaveBeenNthCalledWith(
        2,
        'api_key_pending_invalidation',
        '2'
      );
      expect(internalSavedObjectsRepository.find).not.toHaveBeenCalled();
      expect(result).toEqual({
        apiKeyIdsToInvalidate: [
          { id: '1', apiKeyId: 'abcd====!' },
          { id: '2', apiKeyId: 'xyz!==!' },
        ],
        apiKeyIdsToExclude: [],
      });
    });

    test('should get decrypted UIAM api key pending invalidation saved object', async () => {
      encryptedSavedObjectsClient.getDecryptedAsInternalUser.mockResolvedValueOnce(
        mockInvalidatePendingApiKeyObject1
      );
      encryptedSavedObjectsClient.getDecryptedAsInternalUser.mockResolvedValueOnce(
        mockInvalidatePendingUIAMApiKeyObject
      );

      const result = await getApiKeyIdsToInvalidate({
        apiKeySOsPendingInvalidation: {
          saved_objects: [
            {
              id: '1',
              type: 'api_key_pending_invalidation',
              attributes: { apiKeyId: 'encryptedencrypted', createdAt: '2024-04-11T17:08:44.035Z' },
              references: [],
            },
            {
              id: '2',
              type: 'api_key_pending_invalidation',
              attributes: {
                apiKeyId: '111',
                createdAt: '2024-04-11T17:08:44.035Z',
                uiamApiKey: 'essu_test_uiam_api_key',
              },
              references: [],
            },
          ],
        },
        encryptedSavedObjectsClient,
        logger,
        savedObjectsClient: internalSavedObjectsRepository,
        savedObjectType: 'api_key_pending_invalidation',
        savedObjectTypesToQuery: [],
      });

      expect(encryptedSavedObjectsClient.getDecryptedAsInternalUser).toHaveBeenCalledTimes(2);
      expect(encryptedSavedObjectsClient.getDecryptedAsInternalUser).toHaveBeenNthCalledWith(
        1,
        'api_key_pending_invalidation',
        '1'
      );
      expect(encryptedSavedObjectsClient.getDecryptedAsInternalUser).toHaveBeenNthCalledWith(
        2,
        'api_key_pending_invalidation',
        '2'
      );
      expect(internalSavedObjectsRepository.find).not.toHaveBeenCalled();
      expect(result).toEqual({
        apiKeyIdsToInvalidate: [{ id: '1', apiKeyId: 'abcd====!' }],
        uiamApiKeysToInvalidate: [
          { id: '2', apiKeyId: '111', uiamApiKey: 'essu_test_uiam_api_key' },
        ],
        apiKeyIdsToExclude: [],
      });
    });
  });

  describe('without encryptedSavedObjectsClient', () => {
    test('should use saved object information', async () => {
      const result = await getApiKeyIdsToInvalidate({
        apiKeySOsPendingInvalidation: {
          saved_objects: [
            {
              id: '3',
              type: 'api_key_to_invalidate',
              attributes: { apiKeyId: 'abc', createdAt: '2024-04-11T17:08:44.035Z' },
              references: [],
            },
            {
              id: '4',
              type: 'api_key_to_invalidate',
              attributes: { apiKeyId: 'def', createdAt: '2024-04-11T17:08:44.035Z' },
              references: [],
            },
          ],
        },
        logger,
        savedObjectsClient: internalSavedObjectsRepository,
        savedObjectType: 'api_key_to_invalidate',
        savedObjectTypesToQuery: [],
      });

      expect(internalSavedObjectsRepository.find).not.toHaveBeenCalled();
      expect(result).toEqual({
        apiKeyIdsToInvalidate: [
          { id: '3', apiKeyId: 'abc' },
          { id: '4', apiKeyId: 'def' },
        ],
        apiKeyIdsToExclude: [],
      });
    });
  });

  test('should exclude some api key IDs when they are still in use by AD_HOC_RUN_SAVED_OBJECT_TYPE', async () => {
    const encryptedSavedObjectsClient = createEncryptedSavedObjectsClientMock();
    encryptedSavedObjectsClient.getDecryptedAsInternalUser.mockResolvedValueOnce(
      mockInvalidatePendingApiKeyObject1
    );
    encryptedSavedObjectsClient.getDecryptedAsInternalUser.mockResolvedValueOnce(
      mockInvalidatePendingApiKeyObject2
    );
    // first call to find aggregates any AD_HOC_RUN_SAVED_OBJECT_TYPE SOs by apiKeyId
    internalSavedObjectsRepository.find.mockResolvedValueOnce({
      saved_objects: [],
      total: 2,
      page: 1,
      per_page: 10,
      aggregations: {
        apiKeyId: {
          doc_count_error_upper_bound: 0,
          sum_other_doc_count: 0,
          buckets: [{ key: 'abcd====!', doc_count: 1 }],
        },
      },
    });

    const result = await getApiKeyIdsToInvalidate({
      apiKeySOsPendingInvalidation: {
        saved_objects: [
          {
            id: '1',
            type: 'api_key_pending_invalidation',
            attributes: { apiKeyId: 'encryptedencrypted', createdAt: '2024-04-11T17:08:44.035Z' },
            references: [],
          },
          {
            id: '2',
            type: 'api_key_pending_invalidation',
            attributes: { apiKeyId: 'encryptedencrypted', createdAt: '2024-04-11T17:08:44.035Z' },
            references: [],
          },
        ],
      },
      encryptedSavedObjectsClient,
      logger,
      savedObjectsClient: internalSavedObjectsRepository,
      savedObjectType: 'api_key_pending_invalidation',
      savedObjectTypesToQuery: [
        { type: 'ad_hoc_run_params', apiKeyAttributePath: 'ad_hoc_run_params.attributes.apiKeyId' },
      ],
    });

    expect(encryptedSavedObjectsClient.getDecryptedAsInternalUser).toHaveBeenCalledTimes(2);
    expect(encryptedSavedObjectsClient.getDecryptedAsInternalUser).toHaveBeenNthCalledWith(
      1,
      'api_key_pending_invalidation',
      '1'
    );
    expect(encryptedSavedObjectsClient.getDecryptedAsInternalUser).toHaveBeenNthCalledWith(
      2,
      'api_key_pending_invalidation',
      '2'
    );
    expect(internalSavedObjectsRepository.find).toHaveBeenCalledWith({
      type: 'ad_hoc_run_params',
      perPage: 0,
      filter: `ad_hoc_run_params.attributes.apiKeyId: "abcd====!" OR ad_hoc_run_params.attributes.apiKeyId: "xyz!==!"`,
      namespaces: ['*'],
      aggs: {
        apiKeyId: {
          terms: {
            field: `ad_hoc_run_params.attributes.apiKeyId`,
            size: 100,
          },
        },
      },
    });
    expect(result).toEqual({
      apiKeyIdsToInvalidate: [{ id: '2', apiKeyId: 'xyz!==!' }],
      apiKeyIdsToExclude: [{ id: '1', apiKeyId: 'abcd====!' }],
    });
  });

  test('should exclude some api key IDs when they are still in use by ACTION_TASK_PARAMS_SAVED_OBJECT_TYPE', async () => {
    const encryptedSavedObjectsClient = createEncryptedSavedObjectsClientMock();
    encryptedSavedObjectsClient.getDecryptedAsInternalUser.mockResolvedValueOnce(
      mockInvalidatePendingApiKeyObject1
    );
    encryptedSavedObjectsClient.getDecryptedAsInternalUser.mockResolvedValueOnce(
      mockInvalidatePendingApiKeyObject2
    );
    internalSavedObjectsRepository.find.mockResolvedValueOnce({
      saved_objects: [],
      total: 2,
      page: 1,
      per_page: 10,
      aggregations: {
        apiKeyId: {
          doc_count_error_upper_bound: 0,
          sum_other_doc_count: 0,
          buckets: [{ key: 'abcd====!', doc_count: 1 }],
        },
      },
    });

    const result = await getApiKeyIdsToInvalidate({
      apiKeySOsPendingInvalidation: {
        saved_objects: [
          {
            id: '1',
            type: 'api_key_pending_invalidation',
            attributes: { apiKeyId: 'encryptedencrypted', createdAt: '2024-04-11T17:08:44.035Z' },
            references: [],
          },
          {
            id: '2',
            type: 'api_key_pending_invalidation',
            attributes: { apiKeyId: 'encryptedencrypted', createdAt: '2024-04-11T17:08:44.035Z' },
            references: [],
          },
        ],
      },
      encryptedSavedObjectsClient,
      logger,
      savedObjectsClient: internalSavedObjectsRepository,
      savedObjectType: 'api_key_pending_invalidation',
      savedObjectTypesToQuery: [
        {
          type: 'action_task_params',
          apiKeyAttributePath: 'action_task_params.attributes.apiKeyId',
        },
      ],
    });

    expect(encryptedSavedObjectsClient.getDecryptedAsInternalUser).toHaveBeenCalledTimes(2);
    expect(encryptedSavedObjectsClient.getDecryptedAsInternalUser).toHaveBeenNthCalledWith(
      1,
      'api_key_pending_invalidation',
      '1'
    );
    expect(encryptedSavedObjectsClient.getDecryptedAsInternalUser).toHaveBeenNthCalledWith(
      2,
      'api_key_pending_invalidation',
      '2'
    );
    expect(internalSavedObjectsRepository.find).toHaveBeenCalledWith({
      type: 'action_task_params',
      perPage: 0,
      filter: `action_task_params.attributes.apiKeyId: "abcd====!" OR action_task_params.attributes.apiKeyId: "xyz!==!"`,
      namespaces: ['*'],
      aggs: {
        apiKeyId: {
          terms: {
            field: `action_task_params.attributes.apiKeyId`,
            size: 100,
          },
        },
      },
    });
    expect(result).toEqual({
      apiKeyIdsToInvalidate: [{ id: '2', apiKeyId: 'xyz!==!' }],
      apiKeyIdsToExclude: [{ id: '1', apiKeyId: 'abcd====!' }],
    });
  });

  test('should exclude some api key IDs when they are still in use by TASK_SAVED_OBJECT_TYPE', async () => {
    internalSavedObjectsRepository.find.mockResolvedValueOnce({
      saved_objects: [],
      total: 2,
      page: 1,
      per_page: 10,
      aggregations: {
        apiKeyId: {
          doc_count_error_upper_bound: 0,
          sum_other_doc_count: 0,
          buckets: [{ key: 'abcdefghijklmnop', doc_count: 1 }],
        },
      },
    });

    const result = await getApiKeyIdsToInvalidate({
      apiKeySOsPendingInvalidation: {
        saved_objects: [
          {
            id: '1',
            type: 'api_key_to_invalidate',
            attributes: { apiKeyId: 'xyzaaaakkk', createdAt: '2024-04-11T17:08:44.035Z' },
            references: [],
          },
          {
            id: '2',
            type: 'api_key_to_invalidate',
            attributes: { apiKeyId: 'abcdefghijklmnop', createdAt: '2024-04-11T17:08:44.035Z' },
            references: [],
          },
        ],
      },
      logger,
      savedObjectsClient: internalSavedObjectsRepository,
      savedObjectType: 'api_key_pending_invalidation',
      savedObjectTypesToQuery: [
        {
          type: 'task',
          apiKeyAttributePath: 'task.attributes.userScope.apiKeyId',
        },
      ],
    });

    expect(internalSavedObjectsRepository.find).toHaveBeenCalledWith({
      type: 'task',
      perPage: 0,
      filter: `task.attributes.userScope.apiKeyId: "xyzaaaakkk" OR task.attributes.userScope.apiKeyId: "abcdefghijklmnop"`,
      namespaces: ['*'],
      aggs: {
        apiKeyId: {
          terms: {
            field: `task.attributes.userScope.apiKeyId`,
            size: 100,
          },
        },
      },
    });
    expect(result).toEqual({
      apiKeyIdsToInvalidate: [{ id: '1', apiKeyId: 'xyzaaaakkk' }],
      apiKeyIdsToExclude: [{ id: '2', apiKeyId: 'abcdefghijklmnop' }],
    });
  });

  describe('keys replaced during a task run', () => {
    const taskStartedAt = '2026-10-05T00:00:00.000Z';
    const futureRetryAt = new Date(Date.now() + 60 * 60 * 1000).toISOString();
    const pastRetryAt = new Date(Date.now() - 60 * 1000).toISOString();

    const pendingSO = (id: string, apiKeyId: string, taskId?: string) => ({
      id,
      type: 'api_key_to_invalidate',
      score: 0,
      attributes: {
        apiKeyId,
        createdAt: '2024-04-11T17:08:44.035Z',
        ...(taskId ? { taskId, taskStartedAt } : {}),
      },
      references: [],
    });

    const runningTaskSO = (
      id: string,
      attributes: { status: string; startedAt: string | null; retryAt: string | null }
    ) => ({ id, type: 'task', attributes, references: [] });

    const getResult = (savedObjects: Array<ReturnType<typeof pendingSO>>) =>
      getApiKeyIdsToInvalidate({
        apiKeySOsPendingInvalidation: {
          saved_objects: savedObjects,
        },
        logger,
        savedObjectsClient: internalSavedObjectsRepository,
        savedObjectType: 'api_key_to_invalidate',
        savedObjectTypesToQuery: [],
      });

    afterEach(() => {
      jest.clearAllMocks();
    });

    test('excludes the key while the same run is still in progress', async () => {
      internalSavedObjectsRepository.bulkGet.mockResolvedValueOnce({
        saved_objects: [
          runningTaskSO('task-1', {
            status: 'running',
            startedAt: taskStartedAt,
            retryAt: futureRetryAt,
          }),
        ],
      });

      const result = await getResult([pendingSO('1', 'key-1', 'task-1'), pendingSO('2', 'key-2')]);

      expect(internalSavedObjectsRepository.bulkGet).toHaveBeenCalledWith([
        { type: 'task', id: 'task-1' },
      ]);
      expect(result).toEqual({
        apiKeyIdsToInvalidate: [{ id: '2', apiKeyId: 'key-2' }],
        apiKeyIdsToExclude: [{ id: '1', apiKeyId: 'key-1' }],
      });
    });

    test('excludes other pending entries for the same key while the run is in progress', async () => {
      internalSavedObjectsRepository.bulkGet.mockResolvedValueOnce({
        saved_objects: [
          runningTaskSO('task-1', {
            status: 'running',
            startedAt: taskStartedAt,
            retryAt: futureRetryAt,
          }),
        ],
      });

      const result = await getResult([pendingSO('1', 'key-1', 'task-1'), pendingSO('2', 'key-1')]);

      expect(result).toEqual({
        apiKeyIdsToInvalidate: [],
        apiKeyIdsToExclude: [
          { id: '1', apiKeyId: 'key-1' },
          { id: '2', apiKeyId: 'key-1' },
        ],
      });
    });

    test.each([
      ['a new run has started', { status: 'running', startedAt: '2026-10-05T01:00:00.000Z' }],
      ['the task is idle', { status: 'idle', startedAt: null }],
      ['retryAt has passed', { status: 'running', startedAt: taskStartedAt, retryAt: pastRetryAt }],
    ])('invalidates the key when %s', async (_, taskAttributes) => {
      internalSavedObjectsRepository.bulkGet.mockResolvedValueOnce({
        saved_objects: [runningTaskSO('task-1', { retryAt: futureRetryAt, ...taskAttributes })],
      });

      const result = await getResult([pendingSO('1', 'key-1', 'task-1')]);

      expect(result).toEqual({
        apiKeyIdsToInvalidate: [{ id: '1', apiKeyId: 'key-1' }],
        apiKeyIdsToExclude: [],
      });
    });

    test('invalidates the key when the task no longer exists', async () => {
      internalSavedObjectsRepository.bulkGet.mockResolvedValueOnce({
        saved_objects: [
          {
            id: 'task-1',
            type: 'task',
            error: { statusCode: 404, error: 'Not Found', message: 'Not found' },
            attributes: undefined,
            references: [],
          },
        ],
      });

      const result = await getResult([pendingSO('1', 'key-1', 'task-1')]);

      expect(result).toEqual({
        apiKeyIdsToInvalidate: [{ id: '1', apiKeyId: 'key-1' }],
        apiKeyIdsToExclude: [],
      });
    });

    test('does not look up tasks when no key was replaced during a run', async () => {
      await getResult([pendingSO('1', 'key-1')]);

      expect(internalSavedObjectsRepository.bulkGet).not.toHaveBeenCalled();
    });

    test('excludes a key when a newer object still belongs to the same run', async () => {
      internalSavedObjectsRepository.createPointInTimeFinder.mockImplementation(() => ({
        find: async function* find() {
          yield {
            saved_objects: [pendingSO('2', 'key-1', 'task-1')],
            total: 1,
            per_page: 1,
            page: 1,
          };
        },
        close: jest.fn().mockResolvedValue(undefined),
      }));
      internalSavedObjectsRepository.bulkGet.mockResolvedValueOnce({
        saved_objects: [
          runningTaskSO('task-1', {
            status: 'running',
            startedAt: taskStartedAt,
            retryAt: futureRetryAt,
          }),
        ],
      });

      const result = await getResult([pendingSO('1', 'key-1')]);

      expect(internalSavedObjectsRepository.createPointInTimeFinder).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'api_key_to_invalidate',
          filter: 'api_key_to_invalidate.attributes.apiKeyId: "key-1"',
          sort: [
            { field: 'createdAt', order: 'asc' },
            { field: '_shard_doc', order: 'asc' },
          ],
        })
      );
      expect(result).toEqual({
        apiKeyIdsToInvalidate: [],
        apiKeyIdsToExclude: [{ id: '1', apiKeyId: 'key-1' }],
      });
    });
  });

  test.each(['api_key_pending_invalidation', 'alerting_api_key_pending_invalidation'])(
    'does not look up pending objects for %s',
    async (savedObjectType) => {
      await getApiKeyIdsToInvalidate({
        apiKeySOsPendingInvalidation: {
          saved_objects: [
            {
              id: '1',
              type: savedObjectType,
              attributes: {
                apiKeyId: 'abcd====!',
                createdAt: '2024-04-11T17:08:44.035Z',
              },
              references: [],
            },
          ],
        },
        logger,
        savedObjectsClient: internalSavedObjectsRepository,
        savedObjectType,
        savedObjectTypesToQuery: [],
      });

      expect(internalSavedObjectsRepository.createPointInTimeFinder).not.toHaveBeenCalled();
    }
  );

  describe('pending invalidations that cannot be decrypted', () => {
    const encryptedSO = (id: string) => ({
      id,
      type: 'api_key_pending_invalidation',
      attributes: { apiKeyId: 'encryptedencrypted', createdAt: '2024-04-11T17:08:44.035Z' },
      references: [],
    });

    const getResult = (
      encryptedSavedObjectsClient: jest.Mocked<EncryptedSavedObjectsClient>,
      ids: string[]
    ) =>
      getApiKeyIdsToInvalidate({
        apiKeySOsPendingInvalidation: { saved_objects: ids.map(encryptedSO) },
        encryptedSavedObjectsClient,
        logger,
        savedObjectsClient: internalSavedObjectsRepository,
        savedObjectType: 'api_key_pending_invalidation',
        savedObjectTypesToQuery: [
          {
            type: 'ad_hoc_run_params',
            apiKeyAttributePath: 'ad_hoc_run_params.attributes.apiKeyId',
          },
        ],
      });

    beforeEach(() => {
      jest.clearAllMocks();
      internalSavedObjectsRepository.find.mockReset();
      internalSavedObjectsRepository.find.mockResolvedValue({
        saved_objects: [],
        total: 0,
        page: 1,
        per_page: 0,
        aggregations: { apiKeyId: { buckets: [] } },
      });
    });

    afterEach(() => {
      internalSavedObjectsRepository.find.mockReset();
    });

    test('should leave out one that cannot be decrypted and return the others', async () => {
      const encryptedSavedObjectsClient = createEncryptedSavedObjectsClientMock();
      encryptedSavedObjectsClient.getDecryptedAsInternalUser.mockImplementationOnce(() => {
        throw new Error('Unable to decrypt attribute "apiKeyId"');
      });
      encryptedSavedObjectsClient.getDecryptedAsInternalUser.mockResolvedValueOnce(
        mockInvalidatePendingApiKeyObject2
      );

      const result = await getResult(encryptedSavedObjectsClient, ['1', '2']);

      expect(result).toEqual({
        apiKeyIdsToInvalidate: [{ id: '2', apiKeyId: 'xyz!==!' }],
        apiKeyIdsToExclude: [],
      });
      expect(logger.error).toHaveBeenCalledTimes(1);
      expect(logger.error).toHaveBeenCalledWith(
        'Failed to decrypt pending API key invalidation "1": Unable to decrypt attribute "apiKeyId"'
      );
    });

    test('should leave out one that no longer exists without logging an error', async () => {
      const encryptedSavedObjectsClient = createEncryptedSavedObjectsClientMock();
      encryptedSavedObjectsClient.getDecryptedAsInternalUser.mockRejectedValueOnce(
        SavedObjectsErrorHelpers.createGenericNotFoundError('api_key_pending_invalidation', '1')
      );
      encryptedSavedObjectsClient.getDecryptedAsInternalUser.mockResolvedValueOnce(
        mockInvalidatePendingApiKeyObject2
      );

      const result = await getResult(encryptedSavedObjectsClient, ['1', '2']);

      expect(result).toEqual({
        apiKeyIdsToInvalidate: [{ id: '2', apiKeyId: 'xyz!==!' }],
        apiKeyIdsToExclude: [],
      });
      expect(logger.error).not.toHaveBeenCalled();
    });

    test('should fail when one cannot be read', async () => {
      const encryptedSavedObjectsClient = createEncryptedSavedObjectsClientMock();
      encryptedSavedObjectsClient.getDecryptedAsInternalUser.mockRejectedValueOnce(
        SavedObjectsErrorHelpers.decorateEsUnavailableError(
          new Error('Elasticsearch is unavailable')
        )
      );
      encryptedSavedObjectsClient.getDecryptedAsInternalUser.mockResolvedValueOnce(
        mockInvalidatePendingApiKeyObject2
      );

      await expect(getResult(encryptedSavedObjectsClient, ['1', '2'])).rejects.toThrow(
        'Elasticsearch is unavailable'
      );

      // It is not reported as one that cannot be decrypted.
      expect(logger.error).not.toHaveBeenCalled();
      expect(internalSavedObjectsRepository.find).not.toHaveBeenCalled();
    });

    test('should not look for API keys in use when none can be decrypted', async () => {
      const encryptedSavedObjectsClient = createEncryptedSavedObjectsClientMock();
      encryptedSavedObjectsClient.getDecryptedAsInternalUser.mockRejectedValue(
        new Error('Unable to decrypt attribute "apiKeyId"')
      );

      const result = await getResult(encryptedSavedObjectsClient, ['1', '2']);

      expect(result).toEqual({ apiKeyIdsToInvalidate: [], apiKeyIdsToExclude: [] });
      expect(logger.error).toHaveBeenCalledTimes(2);
      expect(internalSavedObjectsRepository.find).not.toHaveBeenCalled();
    });
  });

  test('should throw error if malformed savedObjectsClient.find response', async () => {
    const encryptedSavedObjectsClient = createEncryptedSavedObjectsClientMock();
    encryptedSavedObjectsClient.getDecryptedAsInternalUser.mockResolvedValueOnce(
      mockInvalidatePendingApiKeyObject1
    );

    internalSavedObjectsRepository.find.mockResolvedValueOnce({
      saved_objects: [],
      total: 2,
      page: 1,
      per_page: 10,
      // missing aggregations
    });

    const result = await getApiKeyIdsToInvalidate({
      apiKeySOsPendingInvalidation: {
        saved_objects: [
          {
            id: '1',
            type: 'api_key_pending_invalidation',
            attributes: {
              apiKeyId: 'encryptedencrypted',
              createdAt: '2024-04-11T17:08:44.035Z',
            },
            references: [],
          },
        ],
      },
      encryptedSavedObjectsClient,
      logger,
      savedObjectsClient: internalSavedObjectsRepository,
      savedObjectType: 'api_key_pending_invalidation',
      savedObjectTypesToQuery: [
        {
          type: 'task',
          apiKeyAttributePath: 'task.attributes.userScope.apiKeyId',
        },
      ],
    });

    expect(result).toEqual({
      apiKeyIdsToInvalidate: [{ id: '1', apiKeyId: 'abcd====!' }],
      apiKeyIdsToExclude: [],
    });
  });

  test('should exclude older markers when a fresher marker for the same ES or UIAM key is still within removalDelay', async () => {
    const now = Date.now();
    const twoHoursAgo = new Date(now - 2 * 60 * 60 * 1000).toISOString();
    const oneMinuteAgo = new Date(now - 60 * 1000).toISOString();

    internalSavedObjectsRepository.createPointInTimeFinder.mockImplementationOnce(() => ({
      find: async function* find() {
        yield {
          page: 1,
          per_page: 100,
          total: 5,
          saved_objects: [
            {
              id: 'old-es-marker',
              type: 'api_key_to_invalidate',
              attributes: { apiKeyId: 'es-key-1', createdAt: twoHoursAgo },
              references: [],
              score: 0,
            },
            {
              id: 'fresh-es-marker',
              type: 'api_key_to_invalidate',
              attributes: { apiKeyId: 'es-key-1', createdAt: oneMinuteAgo },
              references: [],
              score: 0,
            },
            {
              id: 'old-uiam-marker',
              type: 'api_key_to_invalidate',
              attributes: {
                apiKeyId: 'uiam-key-1',
                createdAt: twoHoursAgo,
                uiamApiKey: 'essu_uiam_secret',
              },
              references: [],
              score: 0,
            },
            {
              id: 'fresh-uiam-marker',
              type: 'api_key_to_invalidate',
              attributes: {
                apiKeyId: 'uiam-key-1',
                createdAt: oneMinuteAgo,
                uiamApiKey: 'essu_uiam_secret',
              },
              references: [],
              score: 0,
            },
            {
              id: 'aged-es-marker',
              type: 'api_key_to_invalidate',
              attributes: { apiKeyId: 'es-key-ready', createdAt: twoHoursAgo },
              references: [],
              score: 0,
            },
          ],
        };
      },
      close: jest.fn().mockResolvedValue(undefined),
    }));

    const result = await getApiKeyIdsToInvalidate({
      apiKeySOsPendingInvalidation: {
        saved_objects: [
          {
            id: 'old-es-marker',
            type: 'api_key_to_invalidate',
            attributes: { apiKeyId: 'es-key-1', createdAt: twoHoursAgo },
            references: [],
          },
          {
            id: 'old-uiam-marker',
            type: 'api_key_to_invalidate',
            attributes: {
              apiKeyId: 'uiam-key-1',
              createdAt: twoHoursAgo,
              uiamApiKey: 'essu_uiam_secret',
            },
            references: [],
          },
          {
            id: 'aged-es-marker',
            type: 'api_key_to_invalidate',
            attributes: { apiKeyId: 'es-key-ready', createdAt: twoHoursAgo },
            references: [],
          },
        ],
      },
      logger,
      removalDelay: '1h',
      savedObjectsClient: internalSavedObjectsRepository,
      savedObjectType: 'api_key_to_invalidate',
      savedObjectTypesToQuery: [],
    });

    expect(result).toEqual({
      apiKeyIdsToInvalidate: [{ id: 'aged-es-marker', apiKeyId: 'es-key-ready' }],
      apiKeyIdsToExclude: [
        { id: 'old-es-marker', apiKeyId: 'es-key-1' },
        { id: 'old-uiam-marker', apiKeyId: 'uiam-key-1' },
      ],
    });
  });

  test('should throw error if savedObjectsClient.find throws error', async () => {
    internalSavedObjectsRepository.find.mockImplementationOnce(() => {
      throw new Error('failfail');
    });
    await expect(
      getApiKeyIdsToInvalidate({
        apiKeySOsPendingInvalidation: {
          saved_objects: [
            {
              id: '1',
              type: 'api_key_to_invalidate',
              attributes: {
                apiKeyId: 'abdedfasd',
                createdAt: '2024-04-11T17:08:44.035Z',
              },
              references: [],
            },
          ],
        },
        logger,
        savedObjectsClient: internalSavedObjectsRepository,
        savedObjectType: 'api_key_pending_invalidation',
        savedObjectTypesToQuery: [
          {
            type: 'task',
            apiKeyAttributePath: 'task.attributes.userScope.apiKeyId',
          },
        ],
      })
    ).rejects.toThrowErrorMatchingInlineSnapshot(`"failfail"`);
  });
});
