/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SavedObjectsErrorHelpers } from '@kbn/core/server';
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

    test.each([
      ['a request that UIAM did not answer', { type: 'exception', reason: 'fetch failed' }],
      [
        'an error response without a code',
        { type: 'exception', reason: 'Unexpected token < in JSON at position 0' },
      ],
    ])('should NOT delete SO or count the run when the error is %s', async (_, errorDetails) => {
      invalidateUiamApiKeyFn.mockResolvedValueOnce({
        invalidated_api_keys: [],
        previously_invalidated_api_keys: [],
        error_count: 1,
        error_details: [errorDetails],
      });

      const result = await invalidateApiKeysAndDeletePendingApiKeySavedObject({
        apiKeyIdsToInvalidate: [],
        uiamApiKeysToInvalidate: [
          { id: 'so_1', apiKeyId: 'uiam_key_1', uiamApiKey: 'essu_cred_1' },
        ],
        invalidateUiamApiKeyFn,
        logger,
        // The key was rejected by UIAM on eleven runs before the outage.
        missingApiKeyRetries: { 'failed:so_1': 11 },
        savedObjectsClient: internalSavedObjectsRepository,
        savedObjectType: 'api_key_pending_invalidation',
      });

      expect(logger.error).toHaveBeenCalledTimes(1);
      expect(logger.error).toHaveBeenCalledWith(
        `Failed to invalidate UIAM APIKey "uiam_key_1", will retry: ${errorDetails.reason}`,
        expect.objectContaining({ tags: expect.arrayContaining(['uiam-api-key-invalidate']) })
      );
      expect(internalSavedObjectsRepository.delete).not.toHaveBeenCalled();
      expect(result.totalInvalidated).toEqual(0);
      expect(result.missingApiKeyRetries).toEqual({ 'failed:so_1': 11 });
    });

    describe('when UIAM does not answer in time', () => {
      beforeEach(() => {
        jest.useFakeTimers();
      });

      afterEach(() => {
        jest.useRealTimers();
      });

      test('should stop waiting after thirty seconds and continue with the next key', async () => {
        invalidateUiamApiKeyFn.mockReturnValueOnce(new Promise(() => {}));
        invalidateUiamApiKeyFn.mockResolvedValueOnce({
          invalidated_api_keys: ['uiam_key_2'],
          previously_invalidated_api_keys: [],
          error_count: 0,
        });

        const invalidation = invalidateApiKeysAndDeletePendingApiKeySavedObject({
          apiKeyIdsToInvalidate: [],
          uiamApiKeysToInvalidate: [
            { id: 'so_1', apiKeyId: 'uiam_key_1', uiamApiKey: 'essu_cred_1' },
            { id: 'so_2', apiKeyId: 'uiam_key_2', uiamApiKey: 'essu_cred_2' },
          ],
          invalidateUiamApiKeyFn,
          logger,
          missingApiKeyRetries: { 'failed:so_1': 11 },
          savedObjectsClient: internalSavedObjectsRepository,
          savedObjectType: 'api_key_pending_invalidation',
        });

        await jest.advanceTimersByTimeAsync(29 * 1000);
        expect(invalidateUiamApiKeyFn).toHaveBeenCalledTimes(1);

        await jest.advanceTimersByTimeAsync(1000);
        const result = await invalidation;

        expect(logger.error).toHaveBeenCalledTimes(1);
        expect(logger.error).toHaveBeenCalledWith(
          'Failed to invalidate UIAM APIKey "uiam_key_1", will retry: no response from UIAM in 30 seconds',
          expect.objectContaining({ tags: expect.arrayContaining(['uiam-api-key-invalidate']) })
        );
        expect(invalidateUiamApiKeyFn).toHaveBeenCalledTimes(2);
        expect(internalSavedObjectsRepository.delete).toHaveBeenCalledTimes(1);
        expect(internalSavedObjectsRepository.delete).toHaveBeenCalledWith(
          'api_key_pending_invalidation',
          'so_2'
        );
        // The run that got no answer is not counted for the first key.
        expect(result.totalInvalidated).toEqual(1);
        expect(result.missingApiKeyRetries).toEqual({ 'failed:so_1': 11 });
      });
    });

    describe('with a deadline', () => {
      afterEach(() => {
        jest.restoreAllMocks();
      });

      test('should not invalidate a UIAM key after the deadline', async () => {
        const now = jest.spyOn(Date, 'now').mockReturnValue(1000);
        invalidateApiKeyFn.mockResolvedValue({
          invalidated_api_keys: ['es_key_1'],
          previously_invalidated_api_keys: [],
          error_count: 0,
        });
        // The deadline passes while the second key is invalidated.
        invalidateUiamApiKeyFn.mockImplementation(async (request, { id }) => {
          if (id === 'uiam_key_2') {
            now.mockReturnValue(2000);
          }
          return {
            invalidated_api_keys: [id],
            previously_invalidated_api_keys: [],
            error_count: 0,
          };
        });

        const result = await invalidateApiKeysAndDeletePendingApiKeySavedObject({
          apiKeyIdsToInvalidate: [{ id: 'so_es', apiKeyId: 'es_key_1' }],
          uiamApiKeysToInvalidate: [
            { id: 'so_1', apiKeyId: 'uiam_key_1', uiamApiKey: 'essu_cred_1' },
            { id: 'so_2', apiKeyId: 'uiam_key_2', uiamApiKey: 'essu_cred_2' },
            // Removing this one needs no request to UIAM, and waits for the next run as well.
            { id: 'so_3', apiKeyId: 'uiam_key_3', uiamApiKey: 'bm90LWRlY3J5cHRlZC12YWx1ZQ==' },
            { id: 'so_4', apiKeyId: 'uiam_key_4', uiamApiKey: 'essu_cred_4' },
          ],
          deadline: 2000,
          invalidateApiKeyFn,
          invalidateUiamApiKeyFn,
          logger,
          missingApiKeyRetries: { so_4: 2 },
          savedObjectsClient: internalSavedObjectsRepository,
          savedObjectType: 'api_key_pending_invalidation',
        });

        expect(invalidateUiamApiKeyFn).toHaveBeenCalledTimes(2);
        expect(internalSavedObjectsRepository.delete).toHaveBeenCalledTimes(3);
        expect(internalSavedObjectsRepository.delete).not.toHaveBeenCalledWith(
          'api_key_pending_invalidation',
          'so_3'
        );
        expect(internalSavedObjectsRepository.delete).not.toHaveBeenCalledWith(
          'api_key_pending_invalidation',
          'so_4'
        );
        expect(logger.warn).toHaveBeenCalledWith(
          'Stopped invalidating UIAM API keys because the run is out of time: 2 of 4 wait for the next run',
          expect.objectContaining({ tags: expect.arrayContaining(['uiam-api-key-invalidate']) })
        );
        expect(logger.error).not.toHaveBeenCalled();
        expect(result.totalInvalidated).toEqual(3);
        expect(result.missingApiKeyRetries).toEqual({ so_4: 2 });
      });

      test('should report every pending object of the keys it did not reach', async () => {
        const now = jest.spyOn(Date, 'now').mockReturnValue(1000);
        // The deadline passes while the first key is invalidated.
        invalidateUiamApiKeyFn.mockImplementation(async (request, { id }) => {
          now.mockReturnValue(2000);
          return {
            invalidated_api_keys: [id],
            previously_invalidated_api_keys: [],
            error_count: 0,
          };
        });

        const result = await invalidateApiKeysAndDeletePendingApiKeySavedObject({
          apiKeyIdsToInvalidate: [],
          uiamApiKeysToInvalidate: [
            { id: 'so_1', apiKeyId: 'uiam_key_1', uiamApiKey: 'essu_cred_1' },
            { id: 'so_2', apiKeyId: 'uiam_key_2', uiamApiKey: 'essu_cred_2' },
            { id: 'so_3', apiKeyId: 'uiam_key_1', uiamApiKey: 'essu_cred_1' },
            { id: 'so_4', apiKeyId: 'uiam_key_2', uiamApiKey: 'essu_cred_2' },
            { id: 'so_5', apiKeyId: 'uiam_key_2', uiamApiKey: 'essu_cred_2' },
          ],
          deadline: 2000,
          invalidateUiamApiKeyFn,
          logger,
          missingApiKeyRetries: {},
          savedObjectsClient: internalSavedObjectsRepository,
          savedObjectType: 'api_key_pending_invalidation',
        });

        expect(invalidateUiamApiKeyFn).toHaveBeenCalledTimes(1);
        expect(internalSavedObjectsRepository.delete).toHaveBeenCalledTimes(2);
        expect(logger.warn).toHaveBeenCalledWith(
          'Stopped invalidating UIAM API keys because the run is out of time: 3 of 5 wait for the next run',
          expect.objectContaining({ tags: expect.arrayContaining(['uiam-api-key-invalidate']) })
        );
        expect(result.totalInvalidated).toEqual(2);
      });
    });

    test('should NOT delete SO when UIAM returns an unknown error', async () => {
      invalidateUiamApiKeyFn.mockResolvedValueOnce({
        invalidated_api_keys: [],
        previously_invalidated_api_keys: [],
        error_count: 1,
        error_details: [{ type: 'exception', code: '0xABCDEF', reason: 'Internal Server Error' }],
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
        'Failed to invalidate UIAM APIKey "uiam_key_1", will retry (failed runs: 1): Internal Server Error',
        expect.objectContaining({ tags: expect.arrayContaining(['uiam-api-key-invalidate']) })
      );
      expect(internalSavedObjectsRepository.delete).not.toHaveBeenCalled();
      expect(result.totalInvalidated).toEqual(0);
      expect(result.missingApiKeyRetries).toEqual({ 'failed:so_1': 1 });
    });

    test('should log the twelfth failed run of an unknown error as an error', async () => {
      invalidateUiamApiKeyFn.mockResolvedValueOnce({
        invalidated_api_keys: [],
        previously_invalidated_api_keys: [],
        error_count: 1,
        error_details: [{ type: 'exception', code: '0xABCDEF', reason: 'Internal Server Error' }],
      });

      const result = await invalidateApiKeysAndDeletePendingApiKeySavedObject({
        apiKeyIdsToInvalidate: [],
        uiamApiKeysToInvalidate: [
          { id: 'so_1', apiKeyId: 'uiam_key_1', uiamApiKey: 'essu_cred_1' },
        ],
        invalidateUiamApiKeyFn,
        logger,
        missingApiKeyRetries: { 'failed:so_1': 11 },
        savedObjectsClient: internalSavedObjectsRepository,
        savedObjectType: 'api_key_pending_invalidation',
      });

      expect(logger.error).toHaveBeenCalledWith(
        'Failed to invalidate UIAM APIKey "uiam_key_1", will retry (failed runs: 12): Internal Server Error',
        expect.objectContaining({ tags: expect.arrayContaining(['uiam-api-key-invalidate']) })
      );
      expect(logger.warn).not.toHaveBeenCalled();
      expect(internalSavedObjectsRepository.delete).not.toHaveBeenCalled();
      expect(result.totalInvalidated).toEqual(0);
      expect(result.missingApiKeyRetries).toEqual({ 'failed:so_1': 12 });
    });

    test('should keep the SO and log a warning once an unknown error has failed on twelve runs', async () => {
      invalidateUiamApiKeyFn.mockResolvedValueOnce({
        invalidated_api_keys: [],
        previously_invalidated_api_keys: [],
        error_count: 1,
        error_details: [{ type: 'exception', code: '0xABCDEF', reason: 'Internal Server Error' }],
      });

      const result = await invalidateApiKeysAndDeletePendingApiKeySavedObject({
        apiKeyIdsToInvalidate: [],
        uiamApiKeysToInvalidate: [
          { id: 'so_1', apiKeyId: 'uiam_key_1', uiamApiKey: 'essu_cred_1' },
        ],
        invalidateUiamApiKeyFn,
        logger,
        missingApiKeyRetries: { 'failed:so_1': 12 },
        savedObjectsClient: internalSavedObjectsRepository,
        savedObjectType: 'api_key_pending_invalidation',
      });

      expect(logger.warn).toHaveBeenCalledWith(
        'Failed to invalidate UIAM APIKey "uiam_key_1" on more than 12 runs, pending invalidation "so_1" is kept and retried: Internal Server Error',
        expect.objectContaining({ tags: expect.arrayContaining(['uiam-api-key-invalidate']) })
      );
      expect(logger.error).not.toHaveBeenCalled();
      // UIAM has not confirmed that the key is unusable, so it stays queued.
      expect(internalSavedObjectsRepository.delete).not.toHaveBeenCalled();
      expect(result.totalInvalidated).toEqual(0);
      expect(result.missingApiKeyRetries).toEqual({ 'failed:so_1': 12 });
    });

    test('should delete SO without calling UIAM when the stored key is not a UIAM credential', async () => {
      invalidateUiamApiKeyFn.mockImplementation(async (request, { id }) => ({
        invalidated_api_keys: [id],
        previously_invalidated_api_keys: [],
        error_count: 0,
      }));

      const result = await invalidateApiKeysAndDeletePendingApiKeySavedObject({
        apiKeyIdsToInvalidate: [],
        uiamApiKeysToInvalidate: [
          // The first SO holds a value that was queued without being decrypted.
          { id: 'so_1', apiKeyId: 'uiam_key_1', uiamApiKey: 'bm90LWRlY3J5cHRlZC12YWx1ZQ==' },
          { id: 'so_2', apiKeyId: 'uiam_key_2', uiamApiKey: 'essu_cred_2' },
          {
            id: 'so_3',
            apiKeyId: 'uiam_key_3',
            uiamApiKey: Buffer.from('uiam_key_3:essu_cred_3').toString('base64'),
          },
        ],
        invalidateUiamApiKeyFn,
        logger,
        missingApiKeyRetries: { so_1: 2 },
        savedObjectsClient: internalSavedObjectsRepository,
        savedObjectType: 'api_key_to_invalidate',
      });

      expect(invalidateUiamApiKeyFn).toHaveBeenCalledTimes(2);
      expect(invalidateUiamApiKeyFn).toHaveBeenNthCalledWith(1, expect.anything(), {
        id: 'uiam_key_2',
      });
      expect(invalidateUiamApiKeyFn).toHaveBeenNthCalledWith(2, expect.anything(), {
        id: 'uiam_key_3',
      });
      expect(logger.error).toHaveBeenCalledTimes(1);
      expect(logger.error).toHaveBeenCalledWith(
        'UIAM APIKey "uiam_key_1" cannot be invalidated because its stored value is not a UIAM credential, removing pending invalidation "so_1".',
        expect.objectContaining({ tags: expect.arrayContaining(['uiam-api-key-invalidate']) })
      );
      expect(internalSavedObjectsRepository.delete).toHaveBeenCalledTimes(3);
      expect(internalSavedObjectsRepository.delete).toHaveBeenCalledWith(
        'api_key_to_invalidate',
        'so_1'
      );
      // The key that could not be revoked is not counted as invalidated.
      expect(result.totalInvalidated).toEqual(2);
      expect(result.missingApiKeyRetries).toEqual({});
    });

    test('should count the runs a key failed on apart from the ones it was missing on', async () => {
      const run = (missingApiKeyRetries: Record<string, number>) =>
        invalidateApiKeysAndDeletePendingApiKeySavedObject({
          apiKeyIdsToInvalidate: [],
          uiamApiKeysToInvalidate: [
            { id: 'so_1', apiKeyId: 'uiam_key_1', uiamApiKey: 'essu_cred_1' },
          ],
          invalidateUiamApiKeyFn,
          logger,
          missingApiKeyRetries,
          savedObjectsClient: internalSavedObjectsRepository,
          savedObjectType: 'api_key_pending_invalidation',
        });

      // UIAM rejects the key on four runs, and then reports it as missing for the first time.
      invalidateUiamApiKeyFn.mockResolvedValue({
        invalidated_api_keys: [],
        previously_invalidated_api_keys: [],
        error_count: 1,
        error_details: [{ type: 'exception', code: '0xABCDEF', reason: 'Internal Server Error' }],
      });
      let missingApiKeyRetries: Record<string, number> = {};
      for (let failedRun = 0; failedRun < 4; failedRun++) {
        ({ missingApiKeyRetries } = await run(missingApiKeyRetries));
      }
      invalidateUiamApiKeyFn.mockResolvedValue({
        invalidated_api_keys: [],
        previously_invalidated_api_keys: [],
        error_count: 1,
        error_details: [{ type: 'exception', code: '0x28D520', reason: 'APIKEY_MISSING' }],
      });
      const result = await run(missingApiKeyRetries);

      // The four failed runs do not use up the retries of a missing key.
      expect(logger.warn).toHaveBeenCalledWith(
        expect.stringContaining('UIAM APIKey not found, will retry (1/5)'),
        expect.anything()
      );
      expect(internalSavedObjectsRepository.delete).not.toHaveBeenCalled();
      expect(result.totalInvalidated).toEqual(0);
      expect(result.missingApiKeyRetries).toEqual({ so_1: 1, 'failed:so_1': 4 });
    });

    test('should forget both retry counts when the SO is deleted', async () => {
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
        missingApiKeyRetries: { so_1: 2, 'failed:so_1': 4, so_2: 1 },
        savedObjectsClient: internalSavedObjectsRepository,
        savedObjectType: 'api_key_pending_invalidation',
      });

      expect(result.totalInvalidated).toEqual(1);
      expect(result.missingApiKeyRetries).toEqual({ so_2: 1 });
    });

    test('should forget the retry counts of an SO that no longer exists', async () => {
      invalidateUiamApiKeyFn.mockResolvedValueOnce({
        invalidated_api_keys: ['uiam_key_1'],
        previously_invalidated_api_keys: [],
        error_count: 0,
      });
      internalSavedObjectsRepository.delete.mockRejectedValueOnce(
        SavedObjectsErrorHelpers.createGenericNotFoundError('api_key_pending_invalidation', 'so_1')
      );

      const result = await invalidateApiKeysAndDeletePendingApiKeySavedObject({
        apiKeyIdsToInvalidate: [],
        uiamApiKeysToInvalidate: [
          { id: 'so_1', apiKeyId: 'uiam_key_1', uiamApiKey: 'essu_cred_1' },
        ],
        invalidateUiamApiKeyFn,
        logger,
        missingApiKeyRetries: { so_1: 2, 'failed:so_1': 4 },
        savedObjectsClient: internalSavedObjectsRepository,
        savedObjectType: 'api_key_pending_invalidation',
      });

      // It is not read again, so no later run would remove the counts.
      expect(result.totalInvalidated).toEqual(0);
      expect(result.missingApiKeyRetries).toEqual({});
    });

    test('should continue with the next key when UIAM invalidation throws', async () => {
      invalidateUiamApiKeyFn.mockRejectedValueOnce(new Error('Unexpected failure'));
      invalidateUiamApiKeyFn.mockResolvedValueOnce({
        invalidated_api_keys: ['uiam_key_2'],
        previously_invalidated_api_keys: [],
        error_count: 0,
      });

      const result = await invalidateApiKeysAndDeletePendingApiKeySavedObject({
        apiKeyIdsToInvalidate: [],
        uiamApiKeysToInvalidate: [
          { id: 'so_1', apiKeyId: 'uiam_key_1', uiamApiKey: 'essu_cred_1' },
          { id: 'so_2', apiKeyId: 'uiam_key_2', uiamApiKey: 'essu_cred_2' },
        ],
        invalidateUiamApiKeyFn,
        logger,
        missingApiKeyRetries: {},
        savedObjectsClient: internalSavedObjectsRepository,
        savedObjectType: 'api_key_to_invalidate',
      });

      expect(logger.error).toHaveBeenCalledWith(
        'Failed to invalidate UIAM APIKey "uiam_key_1", will retry (failed runs: 1): Unexpected failure',
        expect.objectContaining({ tags: expect.arrayContaining(['uiam-api-key-invalidate']) })
      );
      expect(internalSavedObjectsRepository.delete).toHaveBeenCalledTimes(1);
      expect(internalSavedObjectsRepository.delete).toHaveBeenCalledWith(
        'api_key_to_invalidate',
        'so_2'
      );
      expect(result.totalInvalidated).toEqual(1);
      expect(result.missingApiKeyRetries).toEqual({ 'failed:so_1': 1 });
    });

    test('should keep the SO and log a warning once UIAM invalidation has thrown on twelve runs', async () => {
      invalidateUiamApiKeyFn.mockRejectedValueOnce(new Error('Unexpected failure'));
      invalidateUiamApiKeyFn.mockResolvedValueOnce({
        invalidated_api_keys: ['uiam_key_2'],
        previously_invalidated_api_keys: [],
        error_count: 0,
      });

      const result = await invalidateApiKeysAndDeletePendingApiKeySavedObject({
        apiKeyIdsToInvalidate: [],
        uiamApiKeysToInvalidate: [
          { id: 'so_1', apiKeyId: 'uiam_key_1', uiamApiKey: 'essu_cred_1' },
          { id: 'so_2', apiKeyId: 'uiam_key_2', uiamApiKey: 'essu_cred_2' },
        ],
        invalidateUiamApiKeyFn,
        logger,
        missingApiKeyRetries: { 'failed:so_1': 12 },
        savedObjectsClient: internalSavedObjectsRepository,
        savedObjectType: 'api_key_to_invalidate',
      });

      expect(logger.warn).toHaveBeenCalledWith(
        'Failed to invalidate UIAM APIKey "uiam_key_1" on more than 12 runs, pending invalidation "so_1" is kept and retried: Unexpected failure',
        expect.objectContaining({ tags: expect.arrayContaining(['uiam-api-key-invalidate']) })
      );
      expect(logger.error).not.toHaveBeenCalled();
      expect(internalSavedObjectsRepository.delete).toHaveBeenCalledTimes(1);
      expect(internalSavedObjectsRepository.delete).toHaveBeenCalledWith(
        'api_key_to_invalidate',
        'so_2'
      );
      // Only the second key was invalidated.
      expect(result.totalInvalidated).toEqual(1);
      expect(result.missingApiKeyRetries).toEqual({ 'failed:so_1': 12 });
    });

    test('should not count the key as invalidated when its SO cannot be deleted', async () => {
      invalidateUiamApiKeyFn.mockResolvedValueOnce({
        invalidated_api_keys: ['uiam_key_1'],
        previously_invalidated_api_keys: [],
        error_count: 0,
      });
      internalSavedObjectsRepository.delete.mockRejectedValueOnce(new Error('Delete failed'));

      const result = await invalidateApiKeysAndDeletePendingApiKeySavedObject({
        apiKeyIdsToInvalidate: [],
        uiamApiKeysToInvalidate: [
          { id: 'so_1', apiKeyId: 'uiam_key_1', uiamApiKey: 'essu_cred_1' },
        ],
        invalidateUiamApiKeyFn,
        logger,
        missingApiKeyRetries: {},
        savedObjectsClient: internalSavedObjectsRepository,
        savedObjectType: 'api_key_to_invalidate',
      });

      expect(logger.error).toHaveBeenCalledWith(
        'Failed to delete invalidated UIAM API key. Error: Delete failed',
        expect.objectContaining({ tags: expect.arrayContaining(['uiam-api-key-invalidate']) })
      );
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

      test('deletes every pending object that holds a value that is not a UIAM credential', async () => {
        const result = await invalidateApiKeysAndDeletePendingApiKeySavedObject({
          apiKeyIdsToInvalidate: [],
          uiamApiKeysToInvalidate: [
            { id: 'so_1', apiKeyId: 'uiam_key_1', uiamApiKey: 'bm90LWRlY3J5cHRlZC12YWx1ZQ==' },
            { id: 'so_2', apiKeyId: 'uiam_key_1', uiamApiKey: 'bm90LWRlY3J5cHRlZC12YWx1ZQ==' },
          ],
          invalidateUiamApiKeyFn,
          logger,
          missingApiKeyRetries: {},
          savedObjectsClient: internalSavedObjectsRepository,
          savedObjectType,
        });

        expect(invalidateUiamApiKeyFn).not.toHaveBeenCalled();
        expect(logger.error).toHaveBeenCalledTimes(2);
        expect(deletedSoIds()).toEqual(['so_1', 'so_2']);
        // The key was not revoked, so none of them counts as invalidated.
        expect(result.totalInvalidated).toEqual(0);
      });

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
