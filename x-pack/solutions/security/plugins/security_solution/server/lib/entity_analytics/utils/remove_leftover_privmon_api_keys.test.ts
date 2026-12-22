/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */


import { loggingSystemMock } from '@kbn/core/server/mocks';
import type { ISavedObjectsRepository } from '@kbn/core/server';
import { removeLeftoverPrivmonApiKeys } from './remove_leftover_privmon_api_keys';

interface Doc {
  id: string;
  apiKeyId?: string;
  namespace?: string;
}

const createRepository = (docs: Doc[]) => {
  const close = jest.fn().mockResolvedValue(undefined);
  const del = jest.fn().mockResolvedValue({});
  const repository = {
    createPointInTimeFinder: jest.fn().mockReturnValue({
      find: async function* () {
        yield {
          saved_objects: docs.map(({ id, apiKeyId, namespace }) => ({
            id,
            namespaces: namespace ? [namespace] : ['default'],
            attributes: { id: apiKeyId },
          })),
        };
      },
      close,
    }),
    delete: del,
  } as unknown as Pick<ISavedObjectsRepository, 'createPointInTimeFinder' | 'delete'>;
  return { repository, del, close };
};

describe('removeLeftoverPrivmonApiKeys', () => {
  const logger = loggingSystemMock.createLogger();
  const invalidate = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
    invalidate.mockImplementation(async ({ ids }: { ids: string[] }) => ({
      invalidated_api_keys: ids,
      previously_invalidated_api_keys: [],
      error_count: 0,
    }));
  });

  const run = (docs: Doc[], protectedKeyIds: string[] = []) => {
    const { repository, del, close } = createRepository(docs);
    return {
      del,
      close,
      promise: removeLeftoverPrivmonApiKeys({
        repository,
        invalidateApiKeys: invalidate,
        logger,
        protectedKeyIds: new Set(protectedKeyIds),
      }),
    };
  };

  it('does nothing when no legacy API key document exists', async () => {
    const { promise, del } = run([]);

    expect(await promise).toBe(0);
    expect(invalidate).not.toHaveBeenCalled();
    expect(del).not.toHaveBeenCalled();
  });

  it('invalidates every stored key id and deletes the documents that held them', async () => {
    const { promise, del } = run([
      { id: 'so-1', apiKeyId: 'key-1', namespace: 'default' },
      { id: 'so-2', apiKeyId: 'key-2', namespace: 'space-b' },
    ]);

    expect(await promise).toBe(2);
    expect(invalidate).toHaveBeenCalledTimes(1);
    expect(invalidate).toHaveBeenCalledWith({ ids: ['key-1', 'key-2'] });
    expect(del).toHaveBeenCalledWith('privmon-api-key', 'so-1', { namespace: 'default' });
    expect(del).toHaveBeenCalledWith('privmon-api-key', 'so-2', { namespace: 'space-b' });
  });

  it('never invalidates a protected key id, but still deletes its document', async () => {
    const { promise, del } = run(
      [
        { id: 'so-1', apiKeyId: 'key-1' },
        { id: 'so-2', apiKeyId: 'watchlist-key' },
      ],
      ['watchlist-key']
    );

    await promise;

    expect(invalidate).toHaveBeenCalledWith({ ids: ['key-1'] });
    expect(del).toHaveBeenCalledTimes(2);
  });

  it('does not call invalidate when every key id is protected', async () => {
    const { promise, del } = run([{ id: 'so-1', apiKeyId: 'watchlist-key' }], ['watchlist-key']);

    await promise;

    expect(invalidate).not.toHaveBeenCalled();
    expect(del).toHaveBeenCalledTimes(1);
  });

  it('invalidates a key id that two documents share only once', async () => {
    const { promise } = run([
      { id: 'so-1', apiKeyId: 'same-key' },
      { id: 'so-2', apiKeyId: 'same-key' },
    ]);

    await promise;

    expect(invalidate).toHaveBeenCalledWith({ ids: ['same-key'] });
  });

  it('skips documents without a key id when invalidating, and still deletes them', async () => {
    const { promise, del } = run([
      { id: 'so-1' },
      { id: 'so-2', apiKeyId: 'key-2' },
    ]);

    await promise;

    expect(invalidate).toHaveBeenCalledWith({ ids: ['key-2'] });
    expect(del).toHaveBeenCalledTimes(2);
  });

  it('treats an already invalidated key as done and deletes its document', async () => {
    invalidate.mockResolvedValueOnce({
      invalidated_api_keys: [],
      previously_invalidated_api_keys: ['key-1'],
      error_count: 0,
    });
    const { promise, del } = run([{ id: 'so-1', apiKeyId: 'key-1' }]);

    expect(await promise).toBe(0);
    expect(del).toHaveBeenCalledTimes(1);
  });

  it('keeps the documents and warns when a key could not be invalidated', async () => {
    invalidate.mockResolvedValueOnce({
      invalidated_api_keys: [],
      previously_invalidated_api_keys: [],
      error_count: 1,
    });
    const { promise, del } = run([{ id: 'so-1', apiKeyId: 'key-1' }]);

    await promise;

    expect(del).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('will retry'));
  });

  it('logs the count and ids of the invalidated keys', async () => {
    const { promise } = run([{ id: 'so-1', apiKeyId: 'key-1' }]);

    await promise;

    expect(logger.info).toHaveBeenCalledWith(expect.stringContaining('key-1'));
  });

  it('warns and does not throw when invalidation rejects', async () => {
    invalidate.mockRejectedValueOnce(new Error('boom'));
    const { promise, del } = run([{ id: 'so-1', apiKeyId: 'key-1' }]);

    await expect(promise).resolves.toBe(0);
    expect(del).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('boom'));
  });

  it('keeps going and warns when deleting one document fails', async () => {
    const { repository, del } = createRepository([
      { id: 'so-1', apiKeyId: 'key-1' },
      { id: 'so-2', apiKeyId: 'key-2' },
    ]);
    del.mockRejectedValueOnce(new Error('conflict'));

    await expect(
      removeLeftoverPrivmonApiKeys({
        repository,
        invalidateApiKeys: invalidate,
        logger,
        protectedKeyIds: new Set(),
      })
    ).resolves.toBe(2);

    expect(del).toHaveBeenCalledTimes(2);
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('conflict'));
  });

  it('closes the finder even when reading fails', async () => {
    const close = jest.fn().mockResolvedValue(undefined);
    const repository = {
      createPointInTimeFinder: jest.fn().mockReturnValue({
        find: async function* () {
          throw new Error('read failed');
          yield { saved_objects: [] };
        },
        close,
      }),
      delete: jest.fn(),
    } as unknown as Pick<ISavedObjectsRepository, 'createPointInTimeFinder' | 'delete'>;

    await removeLeftoverPrivmonApiKeys({
      repository,
      invalidateApiKeys: invalidate,
      logger,
      protectedKeyIds: new Set(),
    });

    expect(close).toHaveBeenCalledTimes(1);
  });
});
