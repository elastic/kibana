/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggingSystemMock, savedObjectsRepositoryMock } from '@kbn/core/server/mocks';
import { invalidateApiKeysAndDeletePendingApiKeySavedObject } from './invalidate_api_keys_and_delete_so';

const logger: ReturnType<typeof loggingSystemMock.createLogger> = loggingSystemMock.createLogger();
const internalSavedObjectsRepository = savedObjectsRepositoryMock.create();
const invalidateApiKeyFn = jest.fn();

describe('invalidateApiKeysAndDeletePendingApiKeySavedObject', () => {
  beforeEach(() => {
    jest.resetAllMocks();
  });

  test('should succeed when there are no api keys to invalidate', async () => {
    const result = await invalidateApiKeysAndDeletePendingApiKeySavedObject({
      apiKeyIdsToInvalidate: [],
      invalidateApiKeyFn,
      logger,
      missingApiKeyRetries: {},
      savedObjectsClient: internalSavedObjectsRepository,
      savedObjectType: 'api_key_pending_invalidation',
    });
    expect(result.totalInvalidated).toEqual(0);
    expect(result.missingApiKeyRetries).toEqual({});
    expect(logger.debug).toHaveBeenCalledWith(`Total invalidated API keys "0"`);
  });

  test('should succeed when there are api keys to invalidate', async () => {
    invalidateApiKeyFn.mockResolvedValue({
      invalidated_api_keys: ['1', '2'],
      previously_invalidated_api_keys: [],
      error_count: 0,
    });
    const result = await invalidateApiKeysAndDeletePendingApiKeySavedObject({
      apiKeyIdsToInvalidate: [
        { id: '1', apiKeyId: 'abcd====!' },
        { id: '2', apiKeyId: 'xyz!==!' },
      ],
      invalidateApiKeyFn,
      logger,
      missingApiKeyRetries: {},
      savedObjectsClient: internalSavedObjectsRepository,
      savedObjectType: 'api_key_to_invalidate',
    });
    expect(invalidateApiKeyFn).toHaveBeenCalledWith({
      ids: ['abcd====!', 'xyz!==!'],
    });
    expect(internalSavedObjectsRepository.delete).toHaveBeenCalledTimes(2);
    expect(internalSavedObjectsRepository.delete).toHaveBeenNthCalledWith(
      1,
      'api_key_to_invalidate',
      '1'
    );
    expect(internalSavedObjectsRepository.delete).toHaveBeenNthCalledWith(
      2,
      'api_key_to_invalidate',
      '2'
    );
    expect(result.totalInvalidated).toEqual(2);
    expect(logger.debug).toHaveBeenCalledWith(`Total invalidated API keys "2"`);
  });

  test('should handle errors during invalidation', async () => {
    invalidateApiKeyFn.mockResolvedValueOnce({
      invalidated_api_keys: ['1'],
      previously_invalidated_api_keys: [],
      error_count: 1,
    });
    const result = await invalidateApiKeysAndDeletePendingApiKeySavedObject({
      apiKeyIdsToInvalidate: [
        { id: '1', apiKeyId: 'abcd====!' },
        { id: '2', apiKeyId: 'xyz!==!' },
      ],
      invalidateApiKeyFn,
      logger,
      missingApiKeyRetries: {},
      savedObjectsClient: internalSavedObjectsRepository,
      savedObjectType: 'api_key_pending_invalidation',
    });
    expect(invalidateApiKeyFn).toHaveBeenCalledWith({
      ids: ['abcd====!', 'xyz!==!'],
    });
    expect(internalSavedObjectsRepository.delete).not.toHaveBeenCalled();
    expect(logger.error).toHaveBeenCalledWith(`Failed to invalidate API Keys [count=\"2\"]`);
    expect(result.totalInvalidated).toEqual(0);
    expect(logger.debug).toHaveBeenCalledWith(`Total invalidated API keys "0"`);
  });

  test('should handle null security plugin', async () => {
    const result = await invalidateApiKeysAndDeletePendingApiKeySavedObject({
      apiKeyIdsToInvalidate: [
        { id: '1', apiKeyId: 'abcd====!' },
        { id: '2', apiKeyId: 'xyz!==!' },
      ],
      logger,
      missingApiKeyRetries: {},
      savedObjectsClient: internalSavedObjectsRepository,
      savedObjectType: 'api_key_pending_invalidation',
    });
    expect(invalidateApiKeyFn).not.toHaveBeenCalled();
    expect(internalSavedObjectsRepository.delete).toHaveBeenCalledTimes(2);
    expect(internalSavedObjectsRepository.delete).toHaveBeenNthCalledWith(
      1,
      'api_key_pending_invalidation',
      '1'
    );
    expect(internalSavedObjectsRepository.delete).toHaveBeenNthCalledWith(
      2,
      'api_key_pending_invalidation',
      '2'
    );
    expect(result.totalInvalidated).toEqual(2);
    expect(logger.debug).toHaveBeenCalledWith(`Total invalidated API keys "2"`);
  });

  test('should handle null result from invalidateAsInternalUser', async () => {
    invalidateApiKeyFn.mockResolvedValueOnce(null);
    const result = await invalidateApiKeysAndDeletePendingApiKeySavedObject({
      apiKeyIdsToInvalidate: [
        { id: '1', apiKeyId: 'abcd====!' },
        { id: '2', apiKeyId: 'xyz!==!' },
      ],
      invalidateApiKeyFn,
      logger,
      missingApiKeyRetries: {},
      savedObjectsClient: internalSavedObjectsRepository,
      savedObjectType: 'api_key_to_invalidate',
    });
    expect(invalidateApiKeyFn).toHaveBeenCalledWith({
      ids: ['abcd====!', 'xyz!==!'],
    });
    expect(internalSavedObjectsRepository.delete).toHaveBeenCalledTimes(2);
    expect(internalSavedObjectsRepository.delete).toHaveBeenNthCalledWith(
      1,
      'api_key_to_invalidate',
      '1'
    );
    expect(internalSavedObjectsRepository.delete).toHaveBeenNthCalledWith(
      2,
      'api_key_to_invalidate',
      '2'
    );
    expect(result.totalInvalidated).toEqual(2);
    expect(logger.debug).toHaveBeenCalledWith(`Total invalidated API keys "2"`);
  });

  describe('UIAM API key invalidation', () => {
    const invalidateUiamApiKeyFn = jest.fn();

    beforeEach(() => {
      invalidateUiamApiKeyFn.mockReset();
    });

    test('should delete SO when UIAM invalidation succeeds', async () => {
      invalidateUiamApiKeyFn.mockResolvedValueOnce({
        invalidated_api_keys: ['uiam_key_1'],
        previously_invalidated_api_keys: [],
        error_count: 0,
      });

      const result = await invalidateApiKeysAndDeletePendingApiKeySavedObject({
        apiKeyIdsToInvalidate: [],
        uiamApiKeysToInvalidate: [
          { id: 'so_1', apiKeyId: 'uiam_key_1', uiamApiKey: 'essu_cred_1' },
        ],
        invalidateUiamApiKeyFn,
        logger,
        missingApiKeyRetries: {},
        savedObjectsClient: internalSavedObjectsRepository,
        savedObjectType: 'api_key_pending_invalidation',
      });

      expect(internalSavedObjectsRepository.delete).toHaveBeenCalledWith(
        'api_key_pending_invalidation',
        'so_1'
      );
      expect(result.totalInvalidated).toEqual(1);
    });

    test('should delete SO and warn when UIAM returns APIKEY_REVOKED (0xD38358)', async () => {
      invalidateUiamApiKeyFn.mockResolvedValueOnce({
        invalidated_api_keys: [],
        previously_invalidated_api_keys: [],
        error_count: 1,
        error_details: [{ type: 'exception', code: '0xD38358', reason: 'APIKEY_REVOKED' }],
      });

      const result = await invalidateApiKeysAndDeletePendingApiKeySavedObject({
        apiKeyIdsToInvalidate: [],
        uiamApiKeysToInvalidate: [
          { id: 'so_1', apiKeyId: 'uiam_key_1', uiamApiKey: 'essu_cred_1' },
        ],
        invalidateUiamApiKeyFn,
        logger,
        missingApiKeyRetries: {},
        savedObjectsClient: internalSavedObjectsRepository,
        savedObjectType: 'api_key_pending_invalidation',
      });

      expect(logger.warn).toHaveBeenCalledWith(
        expect.stringContaining('UIAM APIKey is already revoked'),
        expect.objectContaining({ tags: expect.arrayContaining(['uiam-api-key-invalidate']) })
      );
      expect(internalSavedObjectsRepository.delete).toHaveBeenCalledWith(
        'api_key_pending_invalidation',
        'so_1'
      );
      expect(result.totalInvalidated).toEqual(1);
    });

    test('should delete SO and warn when UIAM returns APIKEY_EXPIRED (0xE436AE)', async () => {
      invalidateUiamApiKeyFn.mockResolvedValueOnce({
        invalidated_api_keys: [],
        previously_invalidated_api_keys: [],
        error_count: 1,
        error_details: [{ type: 'exception', code: '0xE436AE', reason: 'APIKEY_EXPIRED' }],
      });

      const result = await invalidateApiKeysAndDeletePendingApiKeySavedObject({
        apiKeyIdsToInvalidate: [],
        uiamApiKeysToInvalidate: [
          { id: 'so_1', apiKeyId: 'uiam_key_1', uiamApiKey: 'essu_cred_1' },
        ],
        invalidateUiamApiKeyFn,
        logger,
        missingApiKeyRetries: {},
        savedObjectsClient: internalSavedObjectsRepository,
        savedObjectType: 'api_key_pending_invalidation',
      });

      expect(logger.warn).toHaveBeenCalledWith(
        expect.stringContaining('UIAM APIKey has expired'),
        expect.objectContaining({ tags: expect.arrayContaining(['uiam-api-key-invalidate']) })
      );
      expect(logger.error).not.toHaveBeenCalled();
      expect(internalSavedObjectsRepository.delete).toHaveBeenCalledWith(
        'api_key_pending_invalidation',
        'so_1'
      );
      expect(result.totalInvalidated).toEqual(1);
    });

    test('should NOT delete SO when UIAM returns APIKEY_MISSING and retry count is below threshold', async () => {
      invalidateUiamApiKeyFn.mockResolvedValueOnce({
        invalidated_api_keys: [],
        previously_invalidated_api_keys: [],
        error_count: 1,
        error_details: [{ type: 'exception', code: '0x28D520', reason: 'APIKEY_MISSING' }],
      });

      const result = await invalidateApiKeysAndDeletePendingApiKeySavedObject({
        apiKeyIdsToInvalidate: [],
        uiamApiKeysToInvalidate: [
          { id: 'so_1', apiKeyId: 'uiam_key_1', uiamApiKey: 'essu_cred_1' },
        ],
        invalidateUiamApiKeyFn,
        logger,
        missingApiKeyRetries: {},
        savedObjectsClient: internalSavedObjectsRepository,
        savedObjectType: 'api_key_pending_invalidation',
      });

      expect(logger.warn).toHaveBeenCalledWith(
        expect.stringContaining('UIAM APIKey not found, will retry (1/5)'),
        expect.objectContaining({ tags: expect.arrayContaining(['uiam-api-key-invalidate']) })
      );
      expect(internalSavedObjectsRepository.delete).not.toHaveBeenCalled();
      expect(result.totalInvalidated).toEqual(0);
      expect(result.missingApiKeyRetries).toEqual({ so_1: 1 });
    });

    test('should delete SO after APIKEY_MISSING reaches the retry threshold', async () => {
      invalidateUiamApiKeyFn.mockResolvedValueOnce({
        invalidated_api_keys: [],
        previously_invalidated_api_keys: [],
        error_count: 1,
        error_details: [{ type: 'exception', code: '0x28D520', reason: 'APIKEY_MISSING' }],
      });

      const result = await invalidateApiKeysAndDeletePendingApiKeySavedObject({
        apiKeyIdsToInvalidate: [],
        uiamApiKeysToInvalidate: [
          { id: 'so_1', apiKeyId: 'uiam_key_1', uiamApiKey: 'essu_cred_1' },
        ],
        invalidateUiamApiKeyFn,
        logger,
        missingApiKeyRetries: { so_1: 4 },
        savedObjectsClient: internalSavedObjectsRepository,
        savedObjectType: 'api_key_pending_invalidation',
      });

      expect(logger.warn).toHaveBeenCalledWith(
        expect.stringContaining('UIAM APIKey not found after 5 attempts'),
        expect.objectContaining({ tags: expect.arrayContaining(['uiam-api-key-invalidate']) })
      );
      expect(internalSavedObjectsRepository.delete).toHaveBeenCalledWith(
        'api_key_pending_invalidation',
        'so_1'
      );
      expect(result.totalInvalidated).toEqual(1);
      expect(result.missingApiKeyRetries).not.toHaveProperty('so_1');
    });

    test('should clean up retry entry when SO is successfully deleted', async () => {
      invalidateUiamApiKeyFn.mockResolvedValueOnce({
        invalidated_api_keys: ['uiam_key_1'],
        previously_invalidated_api_keys: [],
        error_count: 0,
      });

      const result = await invalidateApiKeysAndDeletePendingApiKeySavedObject({
        apiKeyIdsToInvalidate: [],
        uiamApiKeysToInvalidate: [
          { id: 'so_1', apiKeyId: 'uiam_key_1', uiamApiKey: 'essu_cred_1' },
        ],
        invalidateUiamApiKeyFn,
        logger,
        missingApiKeyRetries: { so_1: 2 },
        savedObjectsClient: internalSavedObjectsRepository,
        savedObjectType: 'api_key_pending_invalidation',
      });

      expect(internalSavedObjectsRepository.delete).toHaveBeenCalledWith(
        'api_key_pending_invalidation',
        'so_1'
      );
      expect(result.missingApiKeyRetries).not.toHaveProperty('so_1');
    });

    test('should not mutate the input missingApiKeyRetries', async () => {
      const inputRetries: Record<string, number> = { so_1: 2 };
      invalidateUiamApiKeyFn.mockResolvedValueOnce({
        invalidated_api_keys: [],
        previously_invalidated_api_keys: [],
        error_count: 1,
        error_details: [{ type: 'exception', code: '0x28D520', reason: 'APIKEY_MISSING' }],
      });

      await invalidateApiKeysAndDeletePendingApiKeySavedObject({
        apiKeyIdsToInvalidate: [],
        uiamApiKeysToInvalidate: [
          { id: 'so_1', apiKeyId: 'uiam_key_1', uiamApiKey: 'essu_cred_1' },
        ],
        invalidateUiamApiKeyFn,
        logger,
        missingApiKeyRetries: inputRetries,
        savedObjectsClient: internalSavedObjectsRepository,
        savedObjectType: 'api_key_pending_invalidation',
      });

      expect(inputRetries).toEqual({ so_1: 2 });
    });

    test('should NOT delete SO when UIAM returns an unknown error', async () => {
      invalidateUiamApiKeyFn.mockResolvedValueOnce({
        invalidated_api_keys: [],
        previously_invalidated_api_keys: [],
        error_count: 1,
        error_details: [{ type: 'exception', reason: 'Internal Server Error' }],
      });

      const result = await invalidateApiKeysAndDeletePendingApiKeySavedObject({
        apiKeyIdsToInvalidate: [],
        uiamApiKeysToInvalidate: [
          { id: 'so_1', apiKeyId: 'uiam_key_1', uiamApiKey: 'essu_cred_1' },
        ],
        invalidateUiamApiKeyFn,
        logger,
        missingApiKeyRetries: {},
        savedObjectsClient: internalSavedObjectsRepository,
        savedObjectType: 'api_key_pending_invalidation',
      });

      expect(logger.error).toHaveBeenCalledWith(
        expect.stringContaining('Failed to invalidate UIAM APIKey'),
        expect.objectContaining({ tags: expect.arrayContaining(['uiam-api-key-invalidate']) })
      );
      expect(internalSavedObjectsRepository.delete).not.toHaveBeenCalled();
      expect(result.totalInvalidated).toEqual(0);
    });

    test('should delete SO when UIAM security is disabled', async () => {
      const result = await invalidateApiKeysAndDeletePendingApiKeySavedObject({
        apiKeyIdsToInvalidate: [],
        uiamApiKeysToInvalidate: [
          { id: 'so_1', apiKeyId: 'uiam_key_1', uiamApiKey: 'essu_cred_1' },
        ],
        logger,
        missingApiKeyRetries: {},
        savedObjectsClient: internalSavedObjectsRepository,
        savedObjectType: 'api_key_pending_invalidation',
      });

      expect(internalSavedObjectsRepository.delete).toHaveBeenCalledWith(
        'api_key_pending_invalidation',
        'so_1'
      );
      expect(result.totalInvalidated).toEqual(1);
    });

    describe('pending objects that hold the same key', () => {
      const savedObjectType = 'api_key_to_invalidate';
      const invalidated = {
        invalidated_api_keys: ['uiam_key_1'],
        previously_invalidated_api_keys: [],
        error_count: 0,
      };
      const failedWith = (code?: string) => ({
        invalidated_api_keys: [],
        previously_invalidated_api_keys: [],
        error_count: 1,
        error_details: [{ type: 'exception', reason: 'failed', ...(code ? { code } : {}) }],
      });
      const revokedKeyIds = () =>
        invalidateUiamApiKeyFn.mock.calls.map(([, params]: [unknown, { id: string }]) => params.id);
      const deletedSoIds = () =>
        internalSavedObjectsRepository.delete.mock.calls.map(([, id]) => id).sort();

      test('revokes each key once and deletes every pending object that holds it', async () => {
        invalidateUiamApiKeyFn.mockResolvedValue(invalidated);

        const result = await invalidateApiKeysAndDeletePendingApiKeySavedObject({
          apiKeyIdsToInvalidate: [],
          uiamApiKeysToInvalidate: [
            { id: 'so_1', apiKeyId: 'uiam_key_1', uiamApiKey: 'essu_cred_1' },
            { id: 'so_2', apiKeyId: 'uiam_key_2', uiamApiKey: 'essu_cred_2' },
            { id: 'so_3', apiKeyId: 'uiam_key_1', uiamApiKey: 'essu_cred_1' },
            {
              id: 'so_4',
              apiKeyId: 'uiam_key_1',
              // The same credential, in the envelope the UIAM provisioning path stores.
              uiamApiKey: Buffer.from('uiam_key_1:essu_cred_1').toString('base64'),
            },
          ],
          invalidateUiamApiKeyFn,
          logger,
          missingApiKeyRetries: {},
          savedObjectsClient: internalSavedObjectsRepository,
          savedObjectType,
        });

        expect(revokedKeyIds()).toEqual(['uiam_key_1', 'uiam_key_2']);
        expect(deletedSoIds()).toEqual(['so_1', 'so_2', 'so_3', 'so_4']);
        expect(result.totalInvalidated).toEqual(4);
      });

      test('logs once and deletes every pending object when the key is already revoked', async () => {
        invalidateUiamApiKeyFn.mockResolvedValueOnce(failedWith('0xD38358'));

        const result = await invalidateApiKeysAndDeletePendingApiKeySavedObject({
          apiKeyIdsToInvalidate: [],
          uiamApiKeysToInvalidate: [
            { id: 'so_1', apiKeyId: 'uiam_key_1', uiamApiKey: 'essu_cred_1' },
            { id: 'so_2', apiKeyId: 'uiam_key_1', uiamApiKey: 'essu_cred_1' },
          ],
          invalidateUiamApiKeyFn,
          logger,
          missingApiKeyRetries: {},
          savedObjectsClient: internalSavedObjectsRepository,
          savedObjectType,
        });

        expect(invalidateUiamApiKeyFn).toHaveBeenCalledTimes(1);
        expect(logger.warn).toHaveBeenCalledTimes(1);
        expect(deletedSoIds()).toEqual(['so_1', 'so_2']);
        expect(result.totalInvalidated).toEqual(2);
      });

      test('keeps every pending object when the key cannot be revoked', async () => {
        invalidateUiamApiKeyFn.mockResolvedValueOnce(failedWith());
        const revokedUiamApiKeyIds = new Set<string>();

        const result = await invalidateApiKeysAndDeletePendingApiKeySavedObject({
          apiKeyIdsToInvalidate: [],
          uiamApiKeysToInvalidate: [
            { id: 'so_1', apiKeyId: 'uiam_key_1', uiamApiKey: 'essu_cred_1' },
            { id: 'so_2', apiKeyId: 'uiam_key_1', uiamApiKey: 'essu_cred_1' },
          ],
          invalidateUiamApiKeyFn,
          logger,
          missingApiKeyRetries: {},
          revokedUiamApiKeyIds,
          savedObjectsClient: internalSavedObjectsRepository,
          savedObjectType,
        });

        expect(invalidateUiamApiKeyFn).toHaveBeenCalledTimes(1);
        expect(logger.error).toHaveBeenCalledTimes(1);
        expect(internalSavedObjectsRepository.delete).not.toHaveBeenCalled();
        expect(result.totalInvalidated).toEqual(0);
        expect([...revokedUiamApiKeyIds]).toEqual([]);
      });

      test('counts missing-key retries separately for each pending object', async () => {
        invalidateUiamApiKeyFn.mockResolvedValueOnce(failedWith('0x28D520'));
        const revokedUiamApiKeyIds = new Set<string>();

        const result = await invalidateApiKeysAndDeletePendingApiKeySavedObject({
          apiKeyIdsToInvalidate: [],
          uiamApiKeysToInvalidate: [
            { id: 'so_1', apiKeyId: 'uiam_key_1', uiamApiKey: 'essu_cred_1' },
            { id: 'so_2', apiKeyId: 'uiam_key_1', uiamApiKey: 'essu_cred_1' },
          ],
          invalidateUiamApiKeyFn,
          logger,
          missingApiKeyRetries: { so_1: 4 },
          revokedUiamApiKeyIds,
          savedObjectsClient: internalSavedObjectsRepository,
          savedObjectType,
        });

        expect(invalidateUiamApiKeyFn).toHaveBeenCalledTimes(1);
        expect(deletedSoIds()).toEqual(['so_1']);
        expect(result.totalInvalidated).toEqual(1);
        expect(result.missingApiKeyRetries).toEqual({ so_2: 1 });
        // A missing key may still turn up, so later pending objects have to try again.
        expect([...revokedUiamApiKeyIds]).toEqual([]);
      });

      test('tries the other credential stored for a key when the first one fails', async () => {
        invalidateUiamApiKeyFn
          .mockResolvedValueOnce(failedWith())
          .mockResolvedValueOnce(invalidated);

        const result = await invalidateApiKeysAndDeletePendingApiKeySavedObject({
          apiKeyIdsToInvalidate: [],
          uiamApiKeysToInvalidate: [
            { id: 'so_1', apiKeyId: 'uiam_key_1', uiamApiKey: 'essu_unusable' },
            { id: 'so_2', apiKeyId: 'uiam_key_1', uiamApiKey: 'essu_cred_1' },
          ],
          invalidateUiamApiKeyFn,
          logger,
          missingApiKeyRetries: {},
          savedObjectsClient: internalSavedObjectsRepository,
          savedObjectType,
        });

        expect(revokedKeyIds()).toEqual(['uiam_key_1', 'uiam_key_1']);
        expect(deletedSoIds()).toEqual(['so_2']);
        expect(result.totalInvalidated).toEqual(1);
      });

      test.each([
        ['already revoked', '0xD38358'],
        ['expired', '0xE436AE'],
      ])(
        'still revokes with a working credential after another one for the key is %s',
        async (_, code) => {
          invalidateUiamApiKeyFn
            .mockResolvedValueOnce(failedWith(code))
            .mockResolvedValueOnce(invalidated);
          const revokedUiamApiKeyIds = new Set<string>();

          const result = await invalidateApiKeysAndDeletePendingApiKeySavedObject({
            apiKeyIdsToInvalidate: [],
            uiamApiKeysToInvalidate: [
              { id: 'so_1', apiKeyId: 'uiam_key_1', uiamApiKey: 'essu_stale' },
              { id: 'so_2', apiKeyId: 'uiam_key_1', uiamApiKey: 'essu_cred_1' },
            ],
            invalidateUiamApiKeyFn,
            logger,
            missingApiKeyRetries: {},
            revokedUiamApiKeyIds,
            savedObjectsClient: internalSavedObjectsRepository,
            savedObjectType,
          });

          expect(revokedKeyIds()).toEqual(['uiam_key_1', 'uiam_key_1']);
          expect(deletedSoIds()).toEqual(['so_1', 'so_2']);
          expect(result.totalInvalidated).toEqual(2);
          expect([...revokedUiamApiKeyIds]).toEqual(['uiam_key_1']);
        }
      );

      test('does not call UIAM for a key that was revoked earlier in the run', async () => {
        invalidateUiamApiKeyFn.mockResolvedValue(invalidated);
        const revokedUiamApiKeyIds = new Set(['uiam_key_1']);

        const result = await invalidateApiKeysAndDeletePendingApiKeySavedObject({
          apiKeyIdsToInvalidate: [],
          uiamApiKeysToInvalidate: [
            { id: 'so_1', apiKeyId: 'uiam_key_1', uiamApiKey: 'essu_cred_1' },
            { id: 'so_2', apiKeyId: 'uiam_key_2', uiamApiKey: 'essu_cred_2' },
          ],
          invalidateUiamApiKeyFn,
          logger,
          missingApiKeyRetries: {},
          revokedUiamApiKeyIds,
          savedObjectsClient: internalSavedObjectsRepository,
          savedObjectType,
        });

        expect(revokedKeyIds()).toEqual(['uiam_key_2']);
        expect(deletedSoIds()).toEqual(['so_1', 'so_2']);
        expect(result.totalInvalidated).toEqual(2);
        expect([...revokedUiamApiKeyIds]).toEqual(['uiam_key_1', 'uiam_key_2']);
      });
    });
  });
});
