/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import sinon from 'sinon';
import type { KibanaRequest, SavedObjectsFindResult } from '@kbn/core/server';
import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import { HTTPAuthorizationHeader, isUiamCredential } from '@kbn/core-security-server';
import { loggingSystemMock, savedObjectsRepositoryMock } from '@kbn/core/server/mocks';
import type {
  EncryptedSavedObjectsClient,
  EncryptedSavedObjectsClientOptions,
} from '@kbn/encrypted-saved-objects-shared';
import { savedObjectsClientMock } from '@kbn/core-saved-objects-api-server-mocks';
import type { ApiKeyToInvalidate } from '../../saved_objects/schemas/api_key_to_invalidate';
import { runInvalidate } from './run_invalidate';

let clock: sinon.SinonFakeTimers;
const logger: ReturnType<typeof loggingSystemMock.createLogger> = loggingSystemMock.createLogger();
let internalSavedObjectsRepository: ReturnType<typeof savedObjectsRepositoryMock.create>;
const invalidateApiKeyFn = jest.fn();
const pit = { id: 'pit-id', keepAlive: '2m' };

interface TaskSavedObject {
  id: string;
  type: string;
  attributes: { status: string; startedAt: string | null; retryAt: string };
  references: [];
}
// What the lookups of the keys that a running task still holds find: the pending invalidations
// with the same API key ids, and the tasks they name.
let pendingInvalidationsForApiKeyIds: Array<SavedObjectsFindResult<ApiKeyToInvalidate>>;
let tasks: TaskSavedObject[];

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

function createEncryptedSavedObjectsClientMock(opts?: EncryptedSavedObjectsClientOptions) {
  return {
    getDecryptedAsInternalUser: jest.fn(),
    createPointInTimeFinderDecryptedAsInternalUser: jest.fn((findOptions, deps) =>
      savedObjectsClientMock.create().createPointInTimeFinder(findOptions, deps)
    ),
  } as unknown as jest.Mocked<EncryptedSavedObjectsClient>;
}
const encryptedSavedObjectsClient = createEncryptedSavedObjectsClientMock();

describe('runInvalidate', () => {
  beforeAll(() => {
    clock = sinon.useFakeTimers(new Date('2021-01-01T12:00:00.000Z'));
  });
  afterAll(() => clock.restore());
  beforeEach(() => {
    jest.resetAllMocks();
    clock.reset();
    // Created after the reset, which would drop the point in time finder of the mock. The finder
    // reads its pages with `find`.
    internalSavedObjectsRepository = savedObjectsRepositoryMock.create();
    internalSavedObjectsRepository.openPointInTimeForType.mockResolvedValue({ id: pit.id });
    pendingInvalidationsForApiKeyIds = [];
    tasks = [];
    // The queue is read with the finder of the mock. The pending invalidations with the same API
    // key ids are read with a finder of their own. Both pass a sort list; the lookup is the one
    // whose filter names apiKeyId.
    const createQueueFinder =
      internalSavedObjectsRepository.createPointInTimeFinder.getMockImplementation();
    internalSavedObjectsRepository.createPointInTimeFinder.mockImplementation(
      (findOptions, dependencies) => {
        const isApiKeyIdLookup =
          typeof findOptions.filter === 'string' && findOptions.filter.includes('apiKeyId');
        if (createQueueFinder && !isApiKeyIdLookup) {
          return createQueueFinder(findOptions, dependencies);
        }
        return {
          find: async function* find() {
            if (pendingInvalidationsForApiKeyIds.length > 0) {
              yield {
                saved_objects: pendingInvalidationsForApiKeyIds,
                total: pendingInvalidationsForApiKeyIds.length,
                per_page: pendingInvalidationsForApiKeyIds.length,
                page: 1,
              };
            }
          },
          close: jest.fn().mockResolvedValue(undefined),
        };
      }
    );
    // Reads a task from `tasks`, and a pending invalidation back from the page that `find`
    // returned it in.
    internalSavedObjectsRepository.bulkGet.mockImplementation(async (objects = []) => {
      const notFound = ({ id, type }: { id: string; type: string }) => ({
        id,
        type,
        error: { statusCode: 404, error: 'Not Found', message: 'Not found' },
      });
      if (objects.length > 0 && objects.every(({ type }) => type === 'task')) {
        return {
          saved_objects: objects.map(
            (object) => tasks.find(({ id }) => id === object.id) ?? notFound(object)
          ),
        };
      }
      const pages = await Promise.allSettled(
        internalSavedObjectsRepository.find.mock.results.map(({ value }) => value)
      );
      const pendingInvalidations = pages.flatMap((page) =>
        page.status === 'fulfilled' ? (page.value?.saved_objects ?? []) : []
      );
      return {
        saved_objects: objects.map(
          (object) => pendingInvalidations.find(({ id }) => id === object.id) ?? notFound(object)
        ),
      };
    });
  });

  [
    {
      type: 'api_key_pending_invalidation',
      encrypted: true,
      savedObjectTypes: [
        {
          type: 'ad_hoc_run_params',
          apiKeyAttributePath: `ad_hoc_run_params.attributes.apiKeyId`,
        },
        {
          type: 'action_task_params',
          apiKeyAttributePath: `action_task_params.attributes.apiKeyId`,
        },
      ],
    },
    {
      type: 'api_key_to_invalidate',
      encrypted: true,
      savedObjectTypes: [
        { type: 'task', apiKeyAttributePath: 'task.attributes.userScope.apiKeyId' },
      ],
    },
  ].forEach(
    ({
      type,
      encrypted,
      savedObjectTypes,
    }: {
      type: string;
      encrypted: boolean;
      savedObjectTypes: { type: string; apiKeyAttributePath: string }[];
    }) => {
      const label = `SO ${type} encrypted=${encrypted}`;
      const findApiKeyId1 = encrypted ? 'encryptedencrypted' : 'abcd====!';
      const findApiKeyId2 = encrypted ? 'encryptedencrypted' : 'xyz!==!';

      const expectedFilter = `${type}.attributes.createdAt <= "2021-01-01T11:00:00.000Z"`;

      test(`${label} - should succeed when there are no API keys to invalidate`, async () => {
        internalSavedObjectsRepository.find.mockResolvedValueOnce({
          saved_objects: [],
          total: 0,
          page: 1,
          per_page: 100,
        });
        const result = await runInvalidate({
          ...(encrypted ? { encryptedSavedObjectsClient } : {}),
          removalDelay: '1h',
          invalidateApiKeyFn,
          logger,
          savedObjectsClient: internalSavedObjectsRepository,
          savedObjectType: type,
          savedObjectTypesToQuery: savedObjectTypes,
        });
        expect(result.totalInvalidated).toEqual(0);
        expect(result.missingApiKeyRetries).toEqual({});

        expect(internalSavedObjectsRepository.find).toHaveBeenCalledTimes(1);

        expect(internalSavedObjectsRepository.find).toHaveBeenCalledWith(
          {
            type,
            filter: expectedFilter,
            fields: ['createdAt'],
            pit,
            sort: [
              { field: 'createdAt', order: 'desc' },
              { field: '_shard_doc', order: 'asc' },
            ],
            perPage: 100,
          },
          undefined
        );
        expect(encryptedSavedObjectsClient.getDecryptedAsInternalUser).not.toHaveBeenCalled();
        expect(invalidateApiKeyFn).not.toHaveBeenCalled();
        expect(internalSavedObjectsRepository.delete).not.toHaveBeenCalled();
      });

      test(`${label} - should succeed when there are API keys to invalidate`, async () => {
        internalSavedObjectsRepository.find.mockResolvedValueOnce({
          saved_objects: [
            {
              id: '1',
              type,
              score: 0,
              attributes: { apiKeyId: findApiKeyId1, createdAt: '2024-04-11T17:08:44.035Z' },
              references: [],
            },
            {
              id: '2',
              type,
              score: 0,
              attributes: { apiKeyId: findApiKeyId2, createdAt: '2024-04-11T17:08:44.035Z' },
              references: [],
            },
          ],
          total: 2,
          per_page: 100,
          page: 1,
        });

        if (encrypted) {
          encryptedSavedObjectsClient.getDecryptedAsInternalUser.mockResolvedValueOnce(
            mockInvalidatePendingApiKeyObject1
          );
          encryptedSavedObjectsClient.getDecryptedAsInternalUser.mockResolvedValueOnce(
            mockInvalidatePendingApiKeyObject2
          );
        }

        savedObjectTypes.forEach(() => {
          internalSavedObjectsRepository.find.mockResolvedValueOnce({
            saved_objects: [],
            total: 1,
            page: 1,
            per_page: 10,
            aggregations: {
              apiKeyId: { doc_count_error_upper_bound: 0, sum_other_doc_count: 0, buckets: [] },
            },
          });
        });

        invalidateApiKeyFn.mockResolvedValue({
          invalidated_api_keys: ['1', '2'],
          previously_invalidated_api_keys: [],
          error_count: 0,
        });

        const result = await runInvalidate({
          ...(encrypted ? { encryptedSavedObjectsClient } : {}),
          removalDelay: '1h',
          invalidateApiKeyFn,
          logger,
          savedObjectsClient: internalSavedObjectsRepository,
          savedObjectType: type,
          savedObjectTypesToQuery: savedObjectTypes,
        });

        expect(result.totalInvalidated).toEqual(2);
        expect(result.missingApiKeyRetries).toEqual({});

        expect(internalSavedObjectsRepository.find).toHaveBeenCalledTimes(
          1 + savedObjectTypes.length
        );

        expect(internalSavedObjectsRepository.find).toHaveBeenNthCalledWith(
          1,
          {
            type,
            filter: expectedFilter,
            fields: ['createdAt'],
            pit,
            sort: [
              { field: 'createdAt', order: 'desc' },
              { field: '_shard_doc', order: 'asc' },
            ],
            perPage: 100,
          },
          undefined
        );

        if (encrypted) {
          expect(encryptedSavedObjectsClient.getDecryptedAsInternalUser).toHaveBeenCalledTimes(2);
          expect(encryptedSavedObjectsClient.getDecryptedAsInternalUser).toHaveBeenNthCalledWith(
            1,
            type,
            '1'
          );
          expect(encryptedSavedObjectsClient.getDecryptedAsInternalUser).toHaveBeenNthCalledWith(
            2,
            type,
            '2'
          );
        } else {
          expect(encryptedSavedObjectsClient.getDecryptedAsInternalUser).not.toHaveBeenCalled();
        }

        savedObjectTypes.forEach((t) => {
          expect(internalSavedObjectsRepository.find).toHaveBeenCalledWith({
            type: t.type,
            perPage: 0,
            filter: `${t.apiKeyAttributePath}: "abcd====!" OR ${t.apiKeyAttributePath}: "xyz!==!"`,
            namespaces: ['*'],
            aggs: {
              apiKeyId: {
                terms: {
                  field: t.apiKeyAttributePath,
                  size: 100,
                },
              },
            },
          });
        });

        expect(invalidateApiKeyFn).toHaveBeenCalledTimes(1);
        expect(invalidateApiKeyFn).toHaveBeenCalledWith({
          ids: ['abcd====!', 'xyz!==!'],
        });
        expect(internalSavedObjectsRepository.delete).toHaveBeenCalledTimes(2);
        expect(internalSavedObjectsRepository.delete).toHaveBeenNthCalledWith(1, type, '1');
        expect(internalSavedObjectsRepository.delete).toHaveBeenNthCalledWith(2, type, '2');
        expect(logger.debug).toHaveBeenCalledWith(`Total invalidated API keys "2"`);
      });

      test(`${label} - should succeed when there are API keys to invalidate and API keys to exclude`, async () => {
        internalSavedObjectsRepository.find.mockResolvedValueOnce({
          saved_objects: [
            {
              id: '1',
              type,
              score: 0,
              attributes: { apiKeyId: findApiKeyId1, createdAt: '2024-04-11T17:08:44.035Z' },
              references: [],
            },
            {
              id: '2',
              type,
              score: 0,
              attributes: { apiKeyId: findApiKeyId2, createdAt: '2024-04-11T17:08:44.035Z' },
              references: [],
            },
          ],
          total: 2,
          per_page: 100,
          page: 1,
        });

        if (encrypted) {
          encryptedSavedObjectsClient.getDecryptedAsInternalUser.mockResolvedValueOnce(
            mockInvalidatePendingApiKeyObject1
          );
          encryptedSavedObjectsClient.getDecryptedAsInternalUser.mockResolvedValueOnce(
            mockInvalidatePendingApiKeyObject2
          );
        }

        savedObjectTypes.forEach((t) => {
          if (t.type === 'ad_hoc_run_params' || t.type === 'task') {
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
          } else {
            internalSavedObjectsRepository.find.mockResolvedValueOnce({
              saved_objects: [],
              total: 2,
              page: 1,
              per_page: 10,
              aggregations: {
                apiKeyId: { doc_count_error_upper_bound: 0, sum_other_doc_count: 0, buckets: [] },
              },
            });
          }
        });

        invalidateApiKeyFn.mockResolvedValue({
          invalidated_api_keys: ['1'],
          previously_invalidated_api_keys: [],
          error_count: 0,
        });

        const result = await runInvalidate({
          ...(encrypted ? { encryptedSavedObjectsClient } : {}),
          removalDelay: '1h',
          invalidateApiKeyFn,
          logger,
          savedObjectsClient: internalSavedObjectsRepository,
          savedObjectType: type,
          savedObjectTypesToQuery: savedObjectTypes,
        });
        expect(result.totalInvalidated).toEqual(1);
        expect(result.missingApiKeyRetries).toEqual({});

        expect(internalSavedObjectsRepository.find).toHaveBeenCalledTimes(
          1 + savedObjectTypes.length
        );

        expect(internalSavedObjectsRepository.find).toHaveBeenNthCalledWith(
          1,
          {
            type,
            filter: expectedFilter,
            fields: ['createdAt'],
            pit,
            sort: [
              { field: 'createdAt', order: 'desc' },
              { field: '_shard_doc', order: 'asc' },
            ],
            perPage: 100,
          },
          undefined
        );

        if (encrypted) {
          expect(encryptedSavedObjectsClient.getDecryptedAsInternalUser).toHaveBeenCalledTimes(2);
          expect(encryptedSavedObjectsClient.getDecryptedAsInternalUser).toHaveBeenNthCalledWith(
            1,
            type,
            '1'
          );
          expect(encryptedSavedObjectsClient.getDecryptedAsInternalUser).toHaveBeenNthCalledWith(
            2,
            type,
            '2'
          );
        }

        savedObjectTypes.forEach((t) => {
          expect(internalSavedObjectsRepository.find).toHaveBeenCalledWith({
            type: t.type,
            perPage: 0,
            filter: `${t.apiKeyAttributePath}: "abcd====!" OR ${t.apiKeyAttributePath}: "xyz!==!"`,
            namespaces: ['*'],
            aggs: {
              apiKeyId: {
                terms: {
                  field: t.apiKeyAttributePath,
                  size: 100,
                },
              },
            },
          });
        });

        expect(invalidateApiKeyFn).toHaveBeenCalledTimes(1);
        expect(invalidateApiKeyFn).toHaveBeenCalledWith({
          ids: ['xyz!==!'],
        });
        expect(internalSavedObjectsRepository.delete).toHaveBeenCalledTimes(1);
        expect(internalSavedObjectsRepository.delete).toHaveBeenNthCalledWith(1, type, '2');
        expect(logger.debug).toHaveBeenCalledWith(`Total invalidated API keys "1"`);
      });

      test(`${label} - should succeed when there are only API keys to exclude`, async () => {
        internalSavedObjectsRepository.find.mockResolvedValueOnce({
          saved_objects: [
            {
              id: '1',
              type,
              score: 0,
              attributes: { apiKeyId: findApiKeyId1, createdAt: '2024-04-11T17:08:44.035Z' },
              references: [],
            },
            {
              id: '2',
              type,
              score: 0,
              attributes: { apiKeyId: findApiKeyId2, createdAt: '2024-04-11T17:08:44.035Z' },
              references: [],
            },
          ],
          total: 2,
          per_page: 100,
          page: 1,
        });

        if (encrypted) {
          encryptedSavedObjectsClient.getDecryptedAsInternalUser.mockResolvedValueOnce(
            mockInvalidatePendingApiKeyObject1
          );
          encryptedSavedObjectsClient.getDecryptedAsInternalUser.mockResolvedValueOnce(
            mockInvalidatePendingApiKeyObject2
          );
        }

        savedObjectTypes.forEach((t) => {
          internalSavedObjectsRepository.find.mockResolvedValueOnce({
            saved_objects: [],
            total: 1,
            page: 1,
            per_page: 10,
            aggregations: {
              apiKeyId: {
                doc_count_error_upper_bound: 0,
                sum_other_doc_count: 0,
                buckets: [
                  { key: 'abcd====!', doc_count: 1 },
                  { key: 'xyz!==!', doc_count: 2 },
                ],
              },
            },
          });
        });

        const result = await runInvalidate({
          ...(encrypted ? { encryptedSavedObjectsClient } : {}),
          removalDelay: '1h',
          invalidateApiKeyFn,
          logger,
          savedObjectsClient: internalSavedObjectsRepository,
          savedObjectType: type,
          savedObjectTypesToQuery: savedObjectTypes,
        });
        expect(result.totalInvalidated).toEqual(0);
        expect(result.missingApiKeyRetries).toEqual({});

        expect(internalSavedObjectsRepository.find).toHaveBeenCalledTimes(
          1 + savedObjectTypes.length
        );

        expect(internalSavedObjectsRepository.find).toHaveBeenNthCalledWith(
          1,
          {
            type,
            filter: expectedFilter,
            fields: ['createdAt'],
            pit,
            sort: [
              { field: 'createdAt', order: 'desc' },
              { field: '_shard_doc', order: 'asc' },
            ],
            perPage: 100,
          },
          undefined
        );
        if (encrypted) {
          expect(encryptedSavedObjectsClient.getDecryptedAsInternalUser).toHaveBeenCalledTimes(2);
          expect(encryptedSavedObjectsClient.getDecryptedAsInternalUser).toHaveBeenNthCalledWith(
            1,
            type,
            '1'
          );
          expect(encryptedSavedObjectsClient.getDecryptedAsInternalUser).toHaveBeenNthCalledWith(
            2,
            type,
            '2'
          );
        }

        let N = 2;
        savedObjectTypes.forEach((t) => {
          expect(internalSavedObjectsRepository.find).toHaveBeenNthCalledWith(N, {
            type: t.type,
            perPage: 0,
            filter: `${t.apiKeyAttributePath}: "abcd====!" OR ${t.apiKeyAttributePath}: "xyz!==!"`,
            namespaces: ['*'],
            aggs: {
              apiKeyId: {
                terms: {
                  field: t.apiKeyAttributePath,
                  size: 100,
                },
              },
            },
          });
          N = N + 1;
        });
        expect(invalidateApiKeyFn).not.toHaveBeenCalled();
        expect(internalSavedObjectsRepository.delete).not.toHaveBeenCalled();
      });

      const pendingApiKeys = (firstId: number, count: number) =>
        Array.from({ length: count }, (_, index) => ({
          id: `${firstId + index}`,
          type,
          attributes: {
            apiKeyId: `api-key-${firstId + index}`,
            createdAt: '2024-04-11T17:08:44.035Z',
          },
          references: [],
        }));

      const findResponse = (pendingPage: ReturnType<typeof pendingApiKeys>) => ({
        saved_objects: pendingPage.map((pendingApiKey) => ({
          ...pendingApiKey,
          score: 0,
          sort: [pendingApiKey.attributes.createdAt, Number(pendingApiKey.id)],
          attributes: {
            ...pendingApiKey.attributes,
            apiKeyId: encrypted ? 'encryptedencrypted' : pendingApiKey.attributes.apiKeyId,
          },
        })),
        total: 101,
        per_page: 100,
        page: 1,
        pit_id: pit.id,
      });

      // Every page is read before the API keys of the first one are handled.
      const mockPendingPages = (
        pendingPages: Array<ReturnType<typeof pendingApiKeys>>,
        apiKeyIdsInUse: string[] = [],
        nextPageError?: Error
      ) => {
        pendingPages.forEach((pendingPage) =>
          internalSavedObjectsRepository.find.mockResolvedValueOnce(findResponse(pendingPage))
        );
        if (nextPageError) {
          internalSavedObjectsRepository.find.mockRejectedValueOnce(nextPageError);
        }
        pendingPages.forEach((pendingPage) => {
          if (encrypted) {
            pendingPage.forEach((pendingApiKey) =>
              encryptedSavedObjectsClient.getDecryptedAsInternalUser.mockResolvedValueOnce(
                pendingApiKey
              )
            );
          }
          savedObjectTypes.forEach((_, index) => {
            internalSavedObjectsRepository.find.mockResolvedValueOnce({
              saved_objects: [],
              total: 0,
              page: 1,
              per_page: 10,
              aggregations: {
                apiKeyId: {
                  doc_count_error_upper_bound: 0,
                  sum_other_doc_count: 0,
                  buckets: index === 0 ? apiKeyIdsInUse.map((key) => ({ key, doc_count: 1 })) : [],
                },
              },
            });
          });
        });
      };

      const expectSecondPageRead = () => {
        expect(internalSavedObjectsRepository.find).toHaveBeenCalledTimes(
          2 * (1 + savedObjectTypes.length)
        );
        expect(internalSavedObjectsRepository.find).toHaveBeenNthCalledWith(
          1,
          {
            type,
            filter: expectedFilter,
            fields: ['createdAt'],
            pit,
            sort: [
              { field: 'createdAt', order: 'desc' },
              { field: '_shard_doc', order: 'asc' },
            ],
            perPage: 100,
          },
          undefined
        );
        // The second page continues after the last API key of the first one, with the same filter.
        expect(internalSavedObjectsRepository.find).toHaveBeenNthCalledWith(
          2,
          {
            type,
            filter: expectedFilter,
            fields: ['createdAt'],
            pit,
            searchAfter: ['2024-04-11T17:08:44.035Z', 100],
            sort: [
              { field: 'createdAt', order: 'desc' },
              { field: '_shard_doc', order: 'asc' },
            ],
            perPage: 100,
          },
          undefined
        );
        expect(internalSavedObjectsRepository.closePointInTime).toHaveBeenCalledTimes(1);
      };

      test(`${label} - should read the next page when there are more than PAGE_SIZE API keys to invalidate`, async () => {
        mockPendingPages([pendingApiKeys(1, 100), pendingApiKeys(101, 1)]);
        invalidateApiKeyFn.mockResolvedValue({
          invalidated_api_keys: [],
          previously_invalidated_api_keys: [],
          error_count: 0,
        });

        const result = await runInvalidate({
          ...(encrypted ? { encryptedSavedObjectsClient } : {}),
          removalDelay: '1h',
          invalidateApiKeyFn,
          logger,
          savedObjectsClient: internalSavedObjectsRepository,
          savedObjectType: type,
          savedObjectTypesToQuery: savedObjectTypes,
        });

        expect(result.totalInvalidated).toEqual(101);
        expect(result.missingApiKeyRetries).toEqual({});
        expectSecondPageRead();
        expect(invalidateApiKeyFn).toHaveBeenCalledTimes(2);
        expect(internalSavedObjectsRepository.delete).toHaveBeenCalledTimes(101);
        expect(internalSavedObjectsRepository.delete).toHaveBeenCalledWith(type, '101');
      });

      test(`${label} - should read past an API key that is still in use without adding it to the filter`, async () => {
        mockPendingPages([pendingApiKeys(1, 100), pendingApiKeys(101, 1)], ['api-key-1']);
        invalidateApiKeyFn.mockResolvedValue({
          invalidated_api_keys: [],
          previously_invalidated_api_keys: [],
          error_count: 0,
        });

        const result = await runInvalidate({
          ...(encrypted ? { encryptedSavedObjectsClient } : {}),
          removalDelay: '1h',
          invalidateApiKeyFn,
          logger,
          savedObjectsClient: internalSavedObjectsRepository,
          savedObjectType: type,
          savedObjectTypesToQuery: savedObjectTypes,
        });

        expect(result.totalInvalidated).toEqual(100);
        expectSecondPageRead();
        expect(internalSavedObjectsRepository.delete).toHaveBeenCalledTimes(100);
        expect(internalSavedObjectsRepository.delete).not.toHaveBeenCalledWith(type, '1');
        expect(internalSavedObjectsRepository.delete).toHaveBeenCalledWith(type, '101');
      });

      test(`${label} - should close the point in time before invalidating API keys`, async () => {
        mockPendingPages([pendingApiKeys(1, 100), pendingApiKeys(101, 1)]);
        invalidateApiKeyFn.mockResolvedValue({
          invalidated_api_keys: [],
          previously_invalidated_api_keys: [],
          error_count: 0,
        });

        await runInvalidate({
          ...(encrypted ? { encryptedSavedObjectsClient } : {}),
          removalDelay: '1h',
          invalidateApiKeyFn,
          logger,
          savedObjectsClient: internalSavedObjectsRepository,
          savedObjectType: type,
          savedObjectTypesToQuery: savedObjectTypes,
        });

        // An invalidation that is slow cannot outlive a point in time that is already closed.
        expect(internalSavedObjectsRepository.closePointInTime).toHaveBeenCalledTimes(1);
        const [closedAt] = internalSavedObjectsRepository.closePointInTime.mock.invocationCallOrder;
        const [firstInvalidationAt] = invalidateApiKeyFn.mock.invocationCallOrder;
        expect(closedAt).toBeLessThan(firstInvalidationAt);
      });

      test(`${label} - should skip an API key that is no longer pending invalidation`, async () => {
        const [pendingApiKey1, pendingApiKey2] = pendingApiKeys(1, 2);
        mockPendingPages([[pendingApiKey1, pendingApiKey2]]);
        // The second pending invalidation was removed after its id was read.
        internalSavedObjectsRepository.bulkGet.mockResolvedValueOnce({
          saved_objects: [
            pendingApiKey1,
            {
              id: pendingApiKey2.id,
              type,
              error: { statusCode: 404, error: 'Not Found', message: 'Not found' },
            },
          ],
        });
        invalidateApiKeyFn.mockResolvedValue({
          invalidated_api_keys: [],
          previously_invalidated_api_keys: [],
          error_count: 0,
        });

        const result = await runInvalidate({
          ...(encrypted ? { encryptedSavedObjectsClient } : {}),
          removalDelay: '1h',
          invalidateApiKeyFn,
          logger,
          savedObjectsClient: internalSavedObjectsRepository,
          savedObjectType: type,
          savedObjectTypesToQuery: savedObjectTypes,
        });

        expect(result.totalInvalidated).toEqual(1);
        expect(invalidateApiKeyFn).toHaveBeenCalledTimes(1);
        expect(invalidateApiKeyFn).toHaveBeenCalledWith({ ids: ['api-key-1'] });
        expect(internalSavedObjectsRepository.delete).toHaveBeenCalledTimes(1);
        expect(internalSavedObjectsRepository.delete).toHaveBeenCalledWith(type, '1');
        expect(logger.error).not.toHaveBeenCalled();
      });

      test(`${label} - should leave an API key that cannot be read for the next run`, async () => {
        const [pendingApiKey1, pendingApiKey2] = pendingApiKeys(1, 2);
        mockPendingPages([[pendingApiKey1, pendingApiKey2]]);
        internalSavedObjectsRepository.bulkGet.mockResolvedValueOnce({
          saved_objects: [
            pendingApiKey1,
            {
              id: pendingApiKey2.id,
              type,
              error: { statusCode: 500, error: 'Internal Server Error', message: 'Shard failure' },
            },
          ],
        });
        invalidateApiKeyFn.mockResolvedValue({
          invalidated_api_keys: [],
          previously_invalidated_api_keys: [],
          error_count: 0,
        });

        const result = await runInvalidate({
          ...(encrypted ? { encryptedSavedObjectsClient } : {}),
          removalDelay: '1h',
          invalidateApiKeyFn,
          logger,
          savedObjectsClient: internalSavedObjectsRepository,
          savedObjectType: type,
          savedObjectTypesToQuery: savedObjectTypes,
        });

        expect(result.totalInvalidated).toEqual(1);
        expect(invalidateApiKeyFn).toHaveBeenCalledWith({ ids: ['api-key-1'] });
        expect(internalSavedObjectsRepository.delete).toHaveBeenCalledTimes(1);
        expect(internalSavedObjectsRepository.delete).toHaveBeenCalledWith(type, '1');
        expect(logger.error).toHaveBeenCalledWith(
          'Failed to read pending API key invalidation "2": Shard failure'
        );
      });

      test(`${label} - should invalidate the API keys of the pages after one that fails`, async () => {
        mockPendingPages([pendingApiKeys(1, 100), pendingApiKeys(101, 1)]);
        invalidateApiKeyFn.mockRejectedValueOnce(new Error('Elasticsearch is unavailable'));
        invalidateApiKeyFn.mockResolvedValue({
          invalidated_api_keys: [],
          previously_invalidated_api_keys: [],
          error_count: 0,
        });

        const result = await runInvalidate({
          ...(encrypted ? { encryptedSavedObjectsClient } : {}),
          removalDelay: '1h',
          invalidateApiKeyFn,
          logger,
          savedObjectsClient: internalSavedObjectsRepository,
          savedObjectType: type,
          savedObjectTypesToQuery: savedObjectTypes,
        });

        expect(result.totalInvalidated).toEqual(1);
        expect(invalidateApiKeyFn).toHaveBeenCalledTimes(2);
        expect(invalidateApiKeyFn).toHaveBeenLastCalledWith({ ids: ['api-key-101'] });
        expect(internalSavedObjectsRepository.delete).toHaveBeenCalledTimes(1);
        expect(internalSavedObjectsRepository.delete).toHaveBeenCalledWith(type, '101');
        expect(logger.error).toHaveBeenCalledWith(
          'Failed to invalidate a page of 100 pending API key invalidations: Elasticsearch is unavailable'
        );
      });

      test(`${label} - should stop after three pages in a row fail`, async () => {
        mockPendingPages([
          pendingApiKeys(1, 100),
          pendingApiKeys(101, 100),
          pendingApiKeys(201, 100),
          pendingApiKeys(301, 100),
          pendingApiKeys(401, 1),
        ]);
        invalidateApiKeyFn.mockRejectedValue(new Error('Elasticsearch is unavailable'));

        const result = await runInvalidate({
          ...(encrypted ? { encryptedSavedObjectsClient } : {}),
          removalDelay: '1h',
          invalidateApiKeyFn,
          logger,
          savedObjectsClient: internalSavedObjectsRepository,
          savedObjectType: type,
          savedObjectTypesToQuery: savedObjectTypes,
        });

        expect(result.totalInvalidated).toEqual(0);
        // The last two pages are not attempted.
        expect(invalidateApiKeyFn).toHaveBeenCalledTimes(3);
        expect(internalSavedObjectsRepository.bulkGet).toHaveBeenCalledTimes(3);
        expect(internalSavedObjectsRepository.delete).not.toHaveBeenCalled();
        expect(logger.error).toHaveBeenCalledTimes(4);
        expect(logger.error).toHaveBeenLastCalledWith(
          'Stopped invalidating API keys after 3 pages in a row failed: 101 more pending API key invalidations wait for the next run'
        );
      });

      test(`${label} - should not stop when the pages that fail are not in a row`, async () => {
        mockPendingPages([
          pendingApiKeys(1, 100),
          pendingApiKeys(101, 100),
          pendingApiKeys(201, 100),
          pendingApiKeys(301, 100),
          pendingApiKeys(401, 1),
        ]);
        const invalidated = {
          invalidated_api_keys: [],
          previously_invalidated_api_keys: [],
          error_count: 0,
        };
        const unavailable = new Error('Elasticsearch is unavailable');
        invalidateApiKeyFn
          .mockRejectedValueOnce(unavailable)
          .mockRejectedValueOnce(unavailable)
          .mockResolvedValueOnce(invalidated)
          .mockRejectedValueOnce(unavailable)
          .mockResolvedValueOnce(invalidated);

        const result = await runInvalidate({
          ...(encrypted ? { encryptedSavedObjectsClient } : {}),
          removalDelay: '1h',
          invalidateApiKeyFn,
          logger,
          savedObjectsClient: internalSavedObjectsRepository,
          savedObjectType: type,
          savedObjectTypesToQuery: savedObjectTypes,
        });

        expect(result.totalInvalidated).toEqual(101);
        expect(invalidateApiKeyFn).toHaveBeenCalledTimes(5);
        expect(invalidateApiKeyFn).toHaveBeenLastCalledWith({ ids: ['api-key-401'] });
        expect(logger.error).toHaveBeenCalledTimes(3);
        expect(logger.error).not.toHaveBeenCalledWith(
          expect.stringContaining('Stopped invalidating API keys')
        );
      });

      test(`${label} - should not start a page after four minutes`, async () => {
        mockPendingPages([
          pendingApiKeys(1, 100),
          pendingApiKeys(101, 100),
          pendingApiKeys(201, 1),
        ]);
        // Each page takes two and a half minutes to invalidate.
        invalidateApiKeyFn.mockImplementation(async () => {
          clock.tick(150 * 1000);
          return { invalidated_api_keys: [], previously_invalidated_api_keys: [], error_count: 0 };
        });

        const result = await runInvalidate({
          ...(encrypted ? { encryptedSavedObjectsClient } : {}),
          removalDelay: '1h',
          invalidateApiKeyFn,
          logger,
          savedObjectsClient: internalSavedObjectsRepository,
          savedObjectType: type,
          savedObjectTypesToQuery: savedObjectTypes,
        });

        // The second page starts within the four minutes and is finished. The third one waits.
        expect(result.totalInvalidated).toEqual(200);
        expect(invalidateApiKeyFn).toHaveBeenCalledTimes(2);
        expect(internalSavedObjectsRepository.bulkGet).toHaveBeenCalledTimes(2);
        expect(internalSavedObjectsRepository.delete).toHaveBeenCalledTimes(200);
        expect(internalSavedObjectsRepository.delete).not.toHaveBeenCalledWith(type, '201');
        expect(logger.warn).toHaveBeenCalledWith(
          'Stopped invalidating API keys after 300 seconds: 1 pending API key invalidations wait for the next run'
        );
        expect(logger.error).not.toHaveBeenCalled();
      });

      test(`${label} - should invalidate for thirty seconds when reading the queue takes more than four minutes`, async () => {
        mockPendingPages([
          pendingApiKeys(1, 100),
          pendingApiKeys(101, 100),
          pendingApiKeys(201, 1),
        ]);
        // The point in time is closed once the queue is read, before the first page is handled.
        internalSavedObjectsRepository.closePointInTime.mockImplementation(async () => {
          clock.tick(5 * 60 * 1000);
          return { succeeded: true, num_freed: 1 };
        });
        // Each page takes twenty seconds to invalidate.
        invalidateApiKeyFn.mockImplementation(async () => {
          clock.tick(20 * 1000);
          return { invalidated_api_keys: [], previously_invalidated_api_keys: [], error_count: 0 };
        });

        const result = await runInvalidate({
          ...(encrypted ? { encryptedSavedObjectsClient } : {}),
          removalDelay: '1h',
          invalidateApiKeyFn,
          logger,
          savedObjectsClient: internalSavedObjectsRepository,
          savedObjectType: type,
          savedObjectTypesToQuery: savedObjectTypes,
        });

        // The second page starts within the thirty seconds and is finished. The third one waits.
        expect(result.totalInvalidated).toEqual(200);
        expect(invalidateApiKeyFn).toHaveBeenCalledTimes(2);
        expect(internalSavedObjectsRepository.delete).toHaveBeenCalledTimes(200);
        expect(internalSavedObjectsRepository.delete).not.toHaveBeenCalledWith(type, '201');
        expect(logger.warn).toHaveBeenCalledWith(
          'Stopped invalidating API keys after 340 seconds: 1 pending API key invalidations wait for the next run'
        );
      });

      test(`${label} - should invalidate the API keys of the pages read before one that cannot be read`, async () => {
        mockPendingPages([pendingApiKeys(1, 100)], [], new Error('Elasticsearch is unavailable'));
        invalidateApiKeyFn.mockResolvedValue({
          invalidated_api_keys: [],
          previously_invalidated_api_keys: [],
          error_count: 0,
        });

        const result = await runInvalidate({
          ...(encrypted ? { encryptedSavedObjectsClient } : {}),
          removalDelay: '1h',
          invalidateApiKeyFn,
          logger,
          savedObjectsClient: internalSavedObjectsRepository,
          savedObjectType: type,
          savedObjectTypesToQuery: savedObjectTypes,
        });

        expect(result.totalInvalidated).toEqual(100);
        expect(invalidateApiKeyFn).toHaveBeenCalledTimes(1);
        expect(internalSavedObjectsRepository.delete).toHaveBeenCalledTimes(100);
        expect(logger.error).toHaveBeenCalledWith(
          'Failed to read all pending API key invalidations, continuing with the first 1 pages: Elasticsearch is unavailable'
        );
        expect(internalSavedObjectsRepository.closePointInTime).toHaveBeenCalledTimes(1);
        expect(internalSavedObjectsRepository.closePointInTime).toHaveBeenCalledWith(
          pit.id,
          undefined,
          undefined
        );
      });

      test(`${label} - should invalidate the API keys of the pages read when the point in time cannot be closed either`, async () => {
        mockPendingPages([pendingApiKeys(1, 100)], [], new Error('Elasticsearch is unavailable'));
        internalSavedObjectsRepository.closePointInTime.mockRejectedValue(
          new Error('Point in time cannot be closed')
        );
        invalidateApiKeyFn.mockResolvedValue({
          invalidated_api_keys: [],
          previously_invalidated_api_keys: [],
          error_count: 0,
        });

        const result = await runInvalidate({
          ...(encrypted ? { encryptedSavedObjectsClient } : {}),
          removalDelay: '1h',
          invalidateApiKeyFn,
          logger,
          savedObjectsClient: internalSavedObjectsRepository,
          savedObjectType: type,
          savedObjectTypesToQuery: savedObjectTypes,
        });

        expect(result.totalInvalidated).toEqual(100);
        expect(internalSavedObjectsRepository.delete).toHaveBeenCalledTimes(100);
      });

      test(`${label} - should fail when no pending API key invalidation can be read`, async () => {
        internalSavedObjectsRepository.find.mockRejectedValueOnce(
          new Error('Elasticsearch is unavailable')
        );

        await expect(
          runInvalidate({
            ...(encrypted ? { encryptedSavedObjectsClient } : {}),
            removalDelay: '1h',
            invalidateApiKeyFn,
            logger,
            savedObjectsClient: internalSavedObjectsRepository,
            savedObjectType: type,
            savedObjectTypesToQuery: savedObjectTypes,
          })
        ).rejects.toThrow('Elasticsearch is unavailable');

        expect(internalSavedObjectsRepository.closePointInTime).toHaveBeenCalledTimes(1);
        expect(invalidateApiKeyFn).not.toHaveBeenCalled();
      });
    }
  );

  describe('UIAM API keys', () => {
    const type = 'api_key_to_invalidate';
    const savedObjectTypesToQuery = [
      { type: 'task', apiKeyAttributePath: 'task.attributes.userScope.uiamApiKeyId' },
    ];
    const invalidateUiamApiKeyFn = jest.fn();

    const pendingUiamApiKey = (id: string, apiKeyId: string, uiamApiKey: string) => ({
      id,
      type,
      attributes: { apiKeyId, uiamApiKey, createdAt: '2020-12-01T12:00:00.000Z' },
      references: [],
    });

    // Every page is read before the API keys of the first one are handled.
    const mockPendingPages = (
      pendingPages: Array<Array<ReturnType<typeof pendingUiamApiKey>>>,
      undecryptableIds: string[] = []
    ) => {
      const total = pendingPages.flat().length;
      pendingPages.forEach((pendingApiKeys) =>
        internalSavedObjectsRepository.find.mockResolvedValueOnce({
          saved_objects: pendingApiKeys.map((pendingApiKey, index) => ({
            ...pendingApiKey,
            score: 0,
            sort: [pendingApiKey.attributes.createdAt, index],
            attributes: { ...pendingApiKey.attributes, uiamApiKey: 'encryptedencrypted' },
          })),
          total,
          per_page: 100,
          page: 1,
          pit_id: pit.id,
        })
      );
      pendingPages.forEach((pendingApiKeys) => {
        pendingApiKeys.forEach((pendingApiKey) => {
          if (undecryptableIds.includes(pendingApiKey.id)) {
            encryptedSavedObjectsClient.getDecryptedAsInternalUser.mockRejectedValueOnce(
              new Error('Unable to decrypt attribute "uiamApiKey"')
            );
          } else {
            encryptedSavedObjectsClient.getDecryptedAsInternalUser.mockResolvedValueOnce(
              pendingApiKey
            );
          }
        });
        // No API key is in use.
        internalSavedObjectsRepository.find.mockResolvedValueOnce({
          saved_objects: [],
          total: 0,
          page: 1,
          per_page: 10,
          aggregations: {
            apiKeyId: { doc_count_error_upper_bound: 0, sum_other_doc_count: 0, buckets: [] },
          },
        });
      });
    };

    beforeEach(() => {
      // Mirrors `uiam.invalidate`, which throws when the request does not carry a UIAM credential.
      invalidateUiamApiKeyFn.mockImplementation(async (request: KibanaRequest, { id }) => {
        const authorization = HTTPAuthorizationHeader.parseFromRequest(request);
        if (!authorization || !isUiamCredential(authorization)) {
          throw new Error('Cannot invalidate API key: not a UIAM API key');
        }
        return { invalidated_api_keys: [id], previously_invalidated_api_keys: [], error_count: 0 };
      });
    });

    test('should invalidate the other API keys when the first one read was queued without being decrypted', async () => {
      mockPendingPages([
        [
          pendingUiamApiKey('poison', 'uiam-key-1', 'bm90LWRlY3J5cHRlZC12YWx1ZQ=='),
          pendingUiamApiKey('valid', 'uiam-key-2', 'essu_secret'),
        ],
      ]);

      const result = await runInvalidate({
        encryptedSavedObjectsClient,
        removalDelay: '1h',
        invalidateUiamApiKeyFn,
        logger,
        savedObjectsClient: internalSavedObjectsRepository,
        savedObjectType: type,
        savedObjectTypesToQuery,
      });

      expect(invalidateUiamApiKeyFn).toHaveBeenCalledTimes(1);
      expect(invalidateUiamApiKeyFn).toHaveBeenCalledWith(expect.anything(), { id: 'uiam-key-2' });
      // The SO that can never be invalidated is removed, so it cannot fail the next run either.
      expect(internalSavedObjectsRepository.delete).toHaveBeenCalledTimes(2);
      expect(internalSavedObjectsRepository.delete).toHaveBeenCalledWith(type, 'poison');
      expect(internalSavedObjectsRepository.delete).toHaveBeenCalledWith(type, 'valid');
      expect(result.totalInvalidated).toEqual(1);
    });

    test('should invalidate the API keys queued after one that cannot be decrypted', async () => {
      mockPendingPages(
        [
          [
            pendingUiamApiKey('undecryptable', 'uiam-key-1', 'essu_secret_1'),
            pendingUiamApiKey('valid', 'uiam-key-2', 'essu_secret_2'),
          ],
        ],
        ['undecryptable']
      );

      const result = await runInvalidate({
        encryptedSavedObjectsClient,
        removalDelay: '1h',
        invalidateUiamApiKeyFn,
        logger,
        savedObjectsClient: internalSavedObjectsRepository,
        savedObjectType: type,
        savedObjectTypesToQuery,
      });

      expect(invalidateUiamApiKeyFn).toHaveBeenCalledTimes(1);
      expect(invalidateUiamApiKeyFn).toHaveBeenCalledWith(expect.anything(), { id: 'uiam-key-2' });
      // The one that cannot be decrypted stays queued, and is the only one left behind.
      expect(internalSavedObjectsRepository.delete).toHaveBeenCalledTimes(1);
      expect(internalSavedObjectsRepository.delete).toHaveBeenCalledWith(type, 'valid');
      expect(result.totalInvalidated).toEqual(1);
      expect(logger.error).toHaveBeenCalledWith(
        'Failed to decrypt pending API key invalidation "undecryptable": Unable to decrypt attribute "uiamApiKey"'
      );
    });

    test('should fail the page when a pending API key invalidation cannot be read to be decrypted', async () => {
      mockPendingPages([
        [
          pendingUiamApiKey('unread-1', 'uiam-key-1', 'essu_secret_1'),
          pendingUiamApiKey('unread-2', 'uiam-key-2', 'essu_secret_2'),
        ],
      ]);
      encryptedSavedObjectsClient.getDecryptedAsInternalUser.mockReset();
      encryptedSavedObjectsClient.getDecryptedAsInternalUser.mockRejectedValue(
        SavedObjectsErrorHelpers.decorateEsUnavailableError(
          new Error('Elasticsearch is unavailable')
        )
      );

      const result = await runInvalidate({
        encryptedSavedObjectsClient,
        removalDelay: '1h',
        invalidateUiamApiKeyFn,
        logger,
        savedObjectsClient: internalSavedObjectsRepository,
        savedObjectType: type,
        savedObjectTypesToQuery,
      });

      expect(result.totalInvalidated).toEqual(0);
      expect(invalidateUiamApiKeyFn).not.toHaveBeenCalled();
      expect(internalSavedObjectsRepository.delete).not.toHaveBeenCalled();
      // One line for the page, and none that reports a pending invalidation as undecryptable.
      expect(logger.error).toHaveBeenCalledTimes(1);
      expect(logger.error).toHaveBeenCalledWith(
        'Failed to invalidate a page of 2 pending API key invalidations: Elasticsearch is unavailable'
      );
    });

    test('should keep the retry count of a missing API key when a later page fails', async () => {
      const firstPage = [
        pendingUiamApiKey('missing', 'uiam-key-0', 'essu_secret_0'),
        ...Array.from({ length: 99 }, (_, index) =>
          pendingUiamApiKey(
            `valid-${index + 1}`,
            `uiam-key-${index + 1}`,
            `essu_secret_${index + 1}`
          )
        ),
      ];
      mockPendingPages([
        firstPage,
        [pendingUiamApiKey('valid-100', 'uiam-key-100', 'essu_secret_100')],
      ]);
      invalidateUiamApiKeyFn.mockResolvedValueOnce({
        invalidated_api_keys: [],
        previously_invalidated_api_keys: [],
        error_count: 1,
        error_details: [{ type: 'exception', code: '0x28D520', reason: 'APIKEY_MISSING' }],
      });
      // The pending invalidations of the second page cannot be read back.
      internalSavedObjectsRepository.bulkGet
        .mockResolvedValueOnce({ saved_objects: firstPage })
        .mockRejectedValueOnce(new Error('Elasticsearch is unavailable'));

      const result = await runInvalidate({
        encryptedSavedObjectsClient,
        removalDelay: '1h',
        invalidateUiamApiKeyFn,
        logger,
        savedObjectsClient: internalSavedObjectsRepository,
        savedObjectType: type,
        savedObjectTypesToQuery,
      });

      expect(result).toEqual({ totalInvalidated: 99, missingApiKeyRetries: { missing: 1 } });
      expect(internalSavedObjectsRepository.delete).not.toHaveBeenCalledWith(type, 'missing');
      expect(internalSavedObjectsRepository.delete).not.toHaveBeenCalledWith(type, 'valid-100');
      expect(logger.error).toHaveBeenCalledWith(
        'Failed to invalidate a page of 1 pending API key invalidations: Elasticsearch is unavailable'
      );
    });

    test('should stop invalidating the UIAM API keys of a page after four minutes', async () => {
      mockPendingPages([
        [
          pendingUiamApiKey('valid-1', 'uiam-key-1', 'essu_secret_1'),
          pendingUiamApiKey('valid-2', 'uiam-key-2', 'essu_secret_2'),
          pendingUiamApiKey('valid-3', 'uiam-key-3', 'essu_secret_3'),
        ],
      ]);
      // Each API key takes two and a half minutes to invalidate.
      invalidateUiamApiKeyFn.mockImplementation(async (request: KibanaRequest, { id }) => {
        clock.tick(150 * 1000);
        return { invalidated_api_keys: [id], previously_invalidated_api_keys: [], error_count: 0 };
      });

      const result = await runInvalidate({
        encryptedSavedObjectsClient,
        removalDelay: '1h',
        invalidateUiamApiKeyFn,
        logger,
        missingApiKeyRetries: { other: 1 },
        savedObjectsClient: internalSavedObjectsRepository,
        savedObjectType: type,
        savedObjectTypesToQuery,
      });

      // The second API key starts within the four minutes and is finished. The run then ends in
      // time for its state to be saved.
      expect(result).toEqual({ totalInvalidated: 2, missingApiKeyRetries: { other: 1 } });
      expect(invalidateUiamApiKeyFn).toHaveBeenCalledTimes(2);
      expect(internalSavedObjectsRepository.delete).toHaveBeenCalledTimes(2);
      expect(internalSavedObjectsRepository.delete).not.toHaveBeenCalledWith(type, 'valid-3');
      expect(logger.warn).toHaveBeenCalledWith(
        'Stopped invalidating UIAM API keys because the run is out of time: 1 of 3 wait for the next run',
        expect.objectContaining({ tags: expect.arrayContaining(['uiam-api-key-invalidate']) })
      );
    });

    test('should revoke an API key once per run when its pending invalidations span more than one page', async () => {
      mockPendingPages([
        Array.from({ length: 100 }, (_, index) =>
          pendingUiamApiKey(`shared-${index}`, 'uiam-key', 'essu_secret')
        ),
        [pendingUiamApiKey('shared-100', 'uiam-key', 'essu_secret')],
      ]);

      const result = await runInvalidate({
        encryptedSavedObjectsClient,
        removalDelay: '1h',
        invalidateUiamApiKeyFn,
        logger,
        savedObjectsClient: internalSavedObjectsRepository,
        savedObjectType: type,
        savedObjectTypesToQuery,
      });

      // UIAM only lets a key revoke itself, so a second call for it could not authenticate.
      expect(invalidateUiamApiKeyFn).toHaveBeenCalledTimes(1);
      expect(invalidateUiamApiKeyFn).toHaveBeenCalledWith(expect.anything(), { id: 'uiam-key' });
      expect(internalSavedObjectsRepository.delete).toHaveBeenCalledTimes(101);
      expect(internalSavedObjectsRepository.delete).toHaveBeenCalledWith(type, 'shared-100');
      expect(result.totalInvalidated).toEqual(101);
    });

    test('should attempt an API key that fails to invalidate once per run, without adding it to the filter', async () => {
      invalidateUiamApiKeyFn.mockResolvedValueOnce({
        invalidated_api_keys: [],
        previously_invalidated_api_keys: [],
        error_count: 1,
        error_details: [{ type: 'exception', reason: 'Internal Server Error' }],
      });
      mockPendingPages([
        [
          pendingUiamApiKey('failing', 'uiam-key-0', 'essu_secret_0'),
          ...Array.from({ length: 99 }, (_, index) =>
            pendingUiamApiKey(
              `valid-${index + 1}`,
              `uiam-key-${index + 1}`,
              `essu_secret_${index + 1}`
            )
          ),
        ],
        [pendingUiamApiKey('valid-100', 'uiam-key-100', 'essu_secret_100')],
      ]);

      const result = await runInvalidate({
        encryptedSavedObjectsClient,
        removalDelay: '1h',
        invalidateUiamApiKeyFn,
        logger,
        savedObjectsClient: internalSavedObjectsRepository,
        savedObjectType: type,
        savedObjectTypesToQuery,
      });

      expect(invalidateUiamApiKeyFn).toHaveBeenCalledTimes(101);
      expect(internalSavedObjectsRepository.delete).toHaveBeenCalledTimes(100);
      expect(internalSavedObjectsRepository.delete).not.toHaveBeenCalledWith(type, 'failing');
      expect(internalSavedObjectsRepository.delete).toHaveBeenCalledWith(type, 'valid-100');
      expect(result.totalInvalidated).toEqual(100);

      // The second page is read with the same filter as the first one.
      expect(internalSavedObjectsRepository.find).toHaveBeenCalledTimes(4);
      expect(internalSavedObjectsRepository.find).toHaveBeenNthCalledWith(
        2,
        {
          type,
          filter: `${type}.attributes.createdAt <= "2021-01-01T11:00:00.000Z"`,
          fields: ['createdAt'],
          pit,
          searchAfter: ['2020-12-01T12:00:00.000Z', 99],
          sort: [
            { field: 'createdAt', order: 'desc' },
            { field: '_shard_doc', order: 'asc' },
          ],
          perPage: 100,
        },
        undefined
      );
    });
  });

  describe('keys replaced during a task run', () => {
    const type = 'api_key_to_invalidate';
    const startedAt = '2021-01-01T11:00:00.000Z';
    const futureRetryAt = '2021-01-01T13:00:00.000Z';

    const pendingSo = (
      id: string,
      apiKeyId: string,
      task?: { taskId: string; taskStartedAt: string }
    ) => ({
      id,
      type,
      score: 0,
      attributes: {
        apiKeyId,
        createdAt: '2020-01-01T00:00:00.000Z',
        ...(task ?? {}),
      },
      references: [],
    });

    const findPage = (
      savedObjects: Array<ReturnType<typeof pendingSo>>,
      total: number,
      page: number
    ) => ({
      saved_objects: savedObjects,
      total,
      per_page: 100,
      page,
      pit_id: pit.id,
    });

    const runningTask = (id: string, taskStartedAt: string): TaskSavedObject => ({
      id,
      type: 'task',
      attributes: { status: 'running', startedAt: taskStartedAt, retryAt: futureRetryAt },
      references: [],
    });

    const run = () =>
      runInvalidate({
        removalDelay: '1h',
        invalidateApiKeyFn,
        logger,
        savedObjectsClient: internalSavedObjectsRepository,
        savedObjectType: type,
        savedObjectTypesToQuery: [],
      });

    const mockPendingObjects = (savedObjects: Array<ReturnType<typeof pendingSo>>) => {
      pendingInvalidationsForApiKeyIds = savedObjects;
    };

    beforeEach(() => {
      invalidateApiKeyFn.mockResolvedValue({
        invalidated_api_keys: ['other-key'],
        previously_invalidated_api_keys: [],
        error_count: 0,
      });
    });

    test('leaves a key in place when a newer running-task marker is not eligible yet', async () => {
      internalSavedObjectsRepository.find.mockResolvedValueOnce(
        findPage([pendingSo('1', 'other-key'), pendingSo('2', 'shared-key')], 2, 1)
      );
      mockPendingObjects([
        pendingSo('3', 'shared-key', { taskId: 'task-1', taskStartedAt: startedAt }),
      ]);
      tasks = [runningTask('task-1', startedAt)];

      const result = await run();

      expect(result.totalInvalidated).toEqual(1);
      expect(invalidateApiKeyFn).toHaveBeenCalledTimes(1);
      expect(invalidateApiKeyFn).toHaveBeenCalledWith({ ids: ['other-key'] });
      expect(internalSavedObjectsRepository.delete).toHaveBeenCalledTimes(1);
      expect(internalSavedObjectsRepository.delete).toHaveBeenCalledWith(type, '1');
      expect(internalSavedObjectsRepository.find).toHaveBeenCalledTimes(1);
      expect(internalSavedObjectsRepository.createPointInTimeFinder).toHaveBeenCalledWith(
        expect.objectContaining({
          type,
          filter: `${type}.attributes.apiKeyId: "other-key" OR ${type}.attributes.apiKeyId: "shared-key"`,
          sort: [
            { field: 'createdAt', order: 'asc' },
            { field: '_shard_doc', order: 'asc' },
          ],
        })
      );
      // The queue is read first, with the removal delay. The lookup by API key id has no delay.
      const [, [lookupByApiKeyId]] =
        internalSavedObjectsRepository.createPointInTimeFinder.mock.calls;
      expect(internalSavedObjectsRepository.createPointInTimeFinder).toHaveBeenCalledTimes(2);
      expect(lookupByApiKeyId.filter).not.toContain('createdAt');
    });

    test('invalidates the eligible object once the recorded run has finished', async () => {
      internalSavedObjectsRepository.find.mockResolvedValueOnce(
        findPage([pendingSo('1', 'shared-key')], 1, 1)
      );
      mockPendingObjects([
        pendingSo('2', 'shared-key', { taskId: 'task-1', taskStartedAt: startedAt }),
      ]);
      tasks = [
        {
          id: 'task-1',
          type: 'task',
          attributes: { status: 'idle', startedAt: null, retryAt: futureRetryAt },
          references: [],
        },
      ];

      const result = await run();

      expect(result.totalInvalidated).toEqual(1);
      expect(invalidateApiKeyFn).toHaveBeenCalledWith({ ids: ['shared-key'] });
      expect(internalSavedObjectsRepository.delete).toHaveBeenCalledWith(type, '1');
    });

    test('leaves every object for a key when its marker is on the eligible page', async () => {
      internalSavedObjectsRepository.find.mockResolvedValueOnce(
        findPage(
          [
            pendingSo('1', 'shared-key', { taskId: 'task-1', taskStartedAt: startedAt }),
            pendingSo('2', 'shared-key'),
          ],
          2,
          1
        )
      );
      tasks = [runningTask('task-1', startedAt)];

      const result = await run();

      expect(result.totalInvalidated).toEqual(0);
      expect(internalSavedObjectsRepository.find).toHaveBeenCalledTimes(1);
      expect(invalidateApiKeyFn).not.toHaveBeenCalled();
    });
  });
});
