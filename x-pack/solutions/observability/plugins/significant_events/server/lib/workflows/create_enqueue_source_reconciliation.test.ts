/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServerMock, loggingSystemMock } from '@kbn/core/server/mocks';
import { createEnqueueSourceReconciliation } from './create_enqueue_source_reconciliation';
import { WorkflowNotFoundError } from './workflow_not_found_error';

describe('createEnqueueSourceReconciliation', () => {
  const args = {
    sourceId: 'source-1',
    sourceSlug: 'source-1',
    request: httpServerMock.createKibanaRequest(),
  };

  const setup = ({
    install,
    available = Promise.resolve(true),
    executeError,
  }: {
    install: Promise<void>;
    available?: Promise<boolean>;
    executeError?: Error;
  }) => {
    const execute = jest.fn(async () => {
      if (executeError) throw executeError;
    });
    const logger = loggingSystemMock.createLogger();
    const enqueue = createEnqueueSourceReconciliation({
      whenInstalled: () => install,
      isAvailable: () => available,
      execute,
      logger,
    });
    return { enqueue, execute, logger };
  };

  it('waits for the install in flight before running the workflow', async () => {
    let finishInstall!: () => void;
    const { enqueue, execute } = setup({
      install: new Promise<void>((resolve) => {
        finishInstall = resolve;
      }),
    });

    const pending = enqueue(args);
    await Promise.resolve();
    expect(execute).not.toHaveBeenCalled();

    finishInstall();
    await pending;
    expect(execute).toHaveBeenCalledWith(args);
  });

  it('stops waiting after 30 seconds so a stuck install cannot hold the source write', async () => {
    jest.useFakeTimers();
    try {
      const { enqueue, execute } = setup({ install: new Promise<void>(() => {}) });

      const pending = enqueue(args);
      await jest.advanceTimersByTimeAsync(29_999);
      expect(execute).not.toHaveBeenCalled();

      await jest.advanceTimersByTimeAsync(1);
      await pending;
      expect(execute).toHaveBeenCalledWith(args);
    } finally {
      jest.useRealTimers();
    }
  });

  it('skips without an error when the feature is unavailable', async () => {
    const { enqueue, execute } = setup({
      install: Promise.resolve(),
      available: Promise.resolve(false),
    });

    await expect(enqueue(args)).resolves.toBeUndefined();

    expect(execute).not.toHaveBeenCalled();
  });

  it('gives the install and the availability check one 30 second deadline between them', async () => {
    jest.useFakeTimers();
    try {
      const { enqueue, execute } = setup({
        install: new Promise<void>((resolve) => setTimeout(resolve, 10_000)),
        available: new Promise<boolean>(() => {}),
      });

      const pending = enqueue(args);
      await jest.advanceTimersByTimeAsync(29_999);
      expect(execute).not.toHaveBeenCalled();

      await jest.advanceTimersByTimeAsync(1);
      await pending;
      expect(execute).toHaveBeenCalledWith(args);
    } finally {
      jest.useRealTimers();
    }
  });

  it('warns instead of failing when the workflow is still missing after the install', async () => {
    const { enqueue, logger } = setup({
      install: Promise.reject(new Error('install failed')),
      executeError: new WorkflowNotFoundError('system-nightshift-source-reconciliation'),
    });

    await expect(enqueue(args)).resolves.toBeUndefined();
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('not found'));
  });

  it('still surfaces any other execution error', async () => {
    const { enqueue } = setup({
      install: Promise.resolve(),
      executeError: new Error('boom'),
    });

    await expect(enqueue(args)).rejects.toThrow('boom');
  });
});
