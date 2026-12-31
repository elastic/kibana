/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { elasticsearchServiceMock, loggingSystemMock } from '@kbn/core/server/mocks';
import { LockManager, withLock } from './lock_manager_client';

it('notifies the running callback when renewal no longer owns the lock', async () => {
  jest.useFakeTimers();
  const acquire = jest.spyOn(LockManager.prototype, 'acquire').mockResolvedValue(true);
  const release = jest.spyOn(LockManager.prototype, 'release').mockResolvedValue(true);
  try {
    const esClient = elasticsearchServiceMock.createElasticsearchClient();
    esClient.update.mockResolvedValue({ result: 'noop' } as never);
    const held = withLock(
      { esClient, logger: loggingSystemMock.createLogger(), lockId: 'renewal', ttl: 100 },
      (lease) =>
        new Promise<unknown>((resolve) => {
          lease.addEventListener('abort', () => resolve(lease.reason), { once: true });
        })
    );
    await jest.advanceTimersByTimeAsync(40);
    await expect(held).resolves.toBe('the run lock was lost');
  } finally {
    acquire.mockRestore();
    release.mockRestore();
    jest.useRealTimers();
  }
});
