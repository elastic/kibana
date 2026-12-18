/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggingSystemMock } from '@kbn/core/server/mocks';
import { readyManagedWorkflows } from './ready_managed_workflows';

describe('readyManagedWorkflows', () => {
  it('calls ready once', async () => {
    const ready = jest.fn().mockResolvedValue(undefined);

    await readyManagedWorkflows({
      logger: loggingSystemMock.createLogger(),
      getManagedWorkflowsClient: async () => ({ ready }),
    });

    expect(ready).toHaveBeenCalledTimes(1);
  });

  it('logs a warning and does not throw when ready fails', async () => {
    const logger = loggingSystemMock.createLogger();

    await expect(
      readyManagedWorkflows({
        logger,
        getManagedWorkflowsClient: async () => ({
          ready: jest.fn().mockRejectedValue(new Error('boom')),
        }),
      })
    ).resolves.toBeUndefined();

    expect(loggingSystemMock.collect(logger).warn).toHaveLength(1);
  });

  it('does not throw when the client is unavailable', async () => {
    await expect(
      readyManagedWorkflows({
        logger: loggingSystemMock.createLogger(),
        getManagedWorkflowsClient: async () => {
          throw new Error('unavailable');
        },
      })
    ).resolves.toBeUndefined();
  });
});
