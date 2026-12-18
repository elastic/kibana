/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggingSystemMock } from '@kbn/core/server/mocks';
import type { DataStreamsStart } from '@kbn/core-data-streams-server';
import { DataStreamActivityLog } from './activity_log';

const createLog = (initializeClient: DataStreamsStart['initializeClient']) => {
  const logger = loggingSystemMock.createLogger();
  const log = new DataStreamActivityLog({
    spaceId: 'default',
    runId: 'run-1',
    dataStreams: { initializeClient },
    logger,
  });
  log.record({ step: 'generate', action: 'covered', message: 'first' });
  log.record({ step: 'write', action: 'stored', message: 'second' });

  return { log, logger };
};

describe('DataStreamActivityLog', () => {
  it('writes the entries in recorded order with the run and space, once', async () => {
    const create = jest.fn().mockResolvedValue({ errors: false, items: [] });
    const { log } = createLog(jest.fn().mockResolvedValue({ create }));

    await log.flush();
    await log.flush();

    expect(create).toHaveBeenCalledTimes(1);
    expect(create.mock.calls[0][0].documents).toEqual([
      expect.objectContaining({
        run_id: 'run-1',
        space_id: 'default',
        sequence: 0,
        message: 'first',
      }),
      expect.objectContaining({
        run_id: 'run-1',
        space_id: 'default',
        sequence: 1,
        message: 'second',
      }),
    ]);
  });

  it('logs and drops the entries when the data stream cannot be written, without throwing', async () => {
    const { log, logger } = createLog(
      jest
        .fn()
        .mockRejectedValue(new Error('action [indices:admin/data_stream/create] is unauthorized'))
    );

    await expect(log.flush()).resolves.toBeUndefined();

    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('is unauthorized'));
  });

  it('drops a batch whose setup comes back after its deadline', async () => {
    jest.useFakeTimers();
    try {
      const create = jest.fn().mockResolvedValue({ errors: false, items: [] });
      const initializeClient = jest.fn(
        () => new Promise((resolve) => setTimeout(() => resolve({ create }), 15_000))
      ) as unknown as DataStreamsStart['initializeClient'];
      const { log, logger } = createLog(initializeClient);

      const flushed = log.flush();
      await jest.advanceTimersByTimeAsync(15_000);
      await flushed;

      expect(create).not.toHaveBeenCalled();
      expect(logger.warn).toHaveBeenCalledTimes(1);
    } finally {
      jest.useRealTimers();
    }
  });

  // Core retries its setup without end while the cluster is busy, and a reconciliation flushes
  // inside its space lock.
  it('gives up on a write that never settles, so the run ends anyway', async () => {
    jest.useFakeTimers();
    try {
      const { log, logger } = createLog(jest.fn().mockReturnValue(new Promise(() => {})));

      const flushed = log.flush();
      await jest.advanceTimersByTimeAsync(10_000);

      await expect(flushed).resolves.toBeUndefined();
      expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('Gave up storing'));
    } finally {
      jest.useRealTimers();
    }
  });
});
