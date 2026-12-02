/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import sinon from 'sinon';
import type { KibanaRequest } from '@kbn/core/server';
import { HTTPAuthorizationHeader, isUiamCredential } from '@kbn/core-security-server';
import { loggingSystemMock, savedObjectsRepositoryMock } from '@kbn/core/server/mocks';
import type {
  EncryptedSavedObjectsClient,
  EncryptedSavedObjectsClientOptions,
} from '@kbn/encrypted-saved-objects-shared';
import { savedObjectsClientMock } from '@kbn/core-saved-objects-api-server-mocks';
import { runInvalidate } from './run_invalidate';

let clock: sinon.SinonFakeTimers;
const logger: ReturnType<typeof loggingSystemMock.createLogger> = loggingSystemMock.createLogger();
let internalSavedObjectsRepository: ReturnType<typeof savedObjectsRepositoryMock.create>;
const invalidateApiKeyFn = jest.fn();
const pit = { id: 'pit-id', keepAlive: '2m' };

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
            pit,
            sortField: 'createdAt',
            sortOrder: 'asc',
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
            pit,
            sortField: 'createdAt',
            sortOrder: 'asc',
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
            pit,
            sortField: 'createdAt',
            sortOrder: 'asc',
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
            pit,
            sortField: 'createdAt',
            sortOrder: 'asc',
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

      const mockPendingPage = (
        pendingPage: ReturnType<typeof pendingApiKeys>,
        apiKeyIdsInUse: string[] = []
      ) => {
        internalSavedObjectsRepository.find.mockResolvedValueOnce({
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
            pit,
            sortField: 'createdAt',
            sortOrder: 'asc',
            perPage: 100,
          },
          undefined
        );
        // The second page continues after the last API key of the first one, with the same filter.
        expect(internalSavedObjectsRepository.find).toHaveBeenNthCalledWith(
          2 + savedObjectTypes.length,
          {
            type,
            filter: expectedFilter,
            pit,
            searchAfter: ['2024-04-11T17:08:44.035Z', 100],
            sortField: 'createdAt',
            sortOrder: 'asc',
            perPage: 100,
          },
          undefined
        );
        expect(internalSavedObjectsRepository.closePointInTime).toHaveBeenCalledTimes(1);
      };

      test(`${label} - should read the next page when there are more than PAGE_SIZE API keys to invalidate`, async () => {
        mockPendingPage(pendingApiKeys(1, 100));
        mockPendingPage(pendingApiKeys(101, 1));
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
        mockPendingPage(pendingApiKeys(1, 100), ['api-key-1']);
        mockPendingPage(pendingApiKeys(101, 1));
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

      test(`${label} - should close the point in time when a page fails`, async () => {
        mockPendingPage(pendingApiKeys(1, 100));
        invalidateApiKeyFn.mockRejectedValue(new Error('Elasticsearch is unavailable'));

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
        expect(internalSavedObjectsRepository.closePointInTime).toHaveBeenCalledWith(
          pit.id,
          undefined,
          undefined
        );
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

    const mockPendingPage = (
      pendingApiKeys: Array<ReturnType<typeof pendingUiamApiKey>>,
      total: number
    ) => {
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
      });
      pendingApiKeys.forEach((pendingApiKey) =>
        encryptedSavedObjectsClient.getDecryptedAsInternalUser.mockResolvedValueOnce(pendingApiKey)
      );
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

    test('should invalidate the other API keys when the oldest one was queued without being decrypted', async () => {
      mockPendingPage(
        [
          pendingUiamApiKey('poison', 'uiam-key-1', 'bm90LWRlY3J5cHRlZC12YWx1ZQ=='),
          pendingUiamApiKey('valid', 'uiam-key-2', 'essu_secret'),
        ],
        2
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
      // The SO that can never be invalidated is removed, so it cannot fail the next run either.
      expect(internalSavedObjectsRepository.delete).toHaveBeenCalledTimes(2);
      expect(internalSavedObjectsRepository.delete).toHaveBeenCalledWith(type, 'poison');
      expect(internalSavedObjectsRepository.delete).toHaveBeenCalledWith(type, 'valid');
      expect(result.totalInvalidated).toEqual(1);
    });

    test('should attempt an API key that fails to invalidate once per run, without adding it to the filter', async () => {
      invalidateUiamApiKeyFn.mockResolvedValueOnce({
        invalidated_api_keys: [],
        previously_invalidated_api_keys: [],
        error_count: 1,
        error_details: [{ type: 'exception', reason: 'Internal Server Error' }],
      });
      mockPendingPage(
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
        101
      );
      mockPendingPage([pendingUiamApiKey('valid-100', 'uiam-key-100', 'essu_secret_100')], 101);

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

      // The second page is read after the in-use query of the first one.
      expect(internalSavedObjectsRepository.find).toHaveBeenCalledTimes(4);
      expect(internalSavedObjectsRepository.find).toHaveBeenNthCalledWith(
        3,
        {
          type,
          filter: `${type}.attributes.createdAt <= "2021-01-01T11:00:00.000Z"`,
          pit,
          searchAfter: ['2020-12-01T12:00:00.000Z', 99],
          sortField: 'createdAt',
          sortOrder: 'asc',
          perPage: 100,
        },
        undefined
      );
    });
  });
});
