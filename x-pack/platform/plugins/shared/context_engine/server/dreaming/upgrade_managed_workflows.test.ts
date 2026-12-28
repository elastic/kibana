/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggingSystemMock } from '@kbn/core/server/mocks';
import { upgradeManagedWorkflows } from './upgrade_managed_workflows';

describe('upgradeManagedWorkflows', () => {
  it('installs the batch workflows before it upgrades the stored workflows', async () => {
    const installMissingBatchWorkflows = jest.fn().mockResolvedValue('installed');
    const ready = jest.fn().mockResolvedValue(undefined);

    await upgradeManagedWorkflows({
      logger: loggingSystemMock.createLogger(),
      installMissingBatchWorkflows,
      getManagedWorkflowsClient: async () => ({ ready }),
    });

    expect(ready).toHaveBeenCalledTimes(1);
    expect(installMissingBatchWorkflows.mock.invocationCallOrder[0]).toBeLessThan(
      ready.mock.invocationCallOrder[0]
    );
  });

  it('skips the upgrade and logs a warning when a batch workflow cannot be installed', async () => {
    const logger = loggingSystemMock.createLogger();
    const ready = jest.fn().mockResolvedValue(undefined);

    await expect(
      upgradeManagedWorkflows({
        logger,
        installMissingBatchWorkflows: jest.fn().mockRejectedValue(new Error('boom')),
        getManagedWorkflowsClient: async () => ({ ready }),
      })
    ).resolves.toBeUndefined();

    expect(ready).not.toHaveBeenCalled();
    expect(loggingSystemMock.collect(logger).warn).toHaveLength(1);
  });

  it('does not warn when the batch workflows are installed', async () => {
    const logger = loggingSystemMock.createLogger();

    await upgradeManagedWorkflows({
      logger,
      installMissingBatchWorkflows: jest.fn().mockResolvedValue('installed'),
      getManagedWorkflowsClient: async () => ({ ready: jest.fn().mockResolvedValue(undefined) }),
    });

    expect(loggingSystemMock.collect(logger).warn).toHaveLength(0);
  });

  it('does not upgrade the stored workflows, or warn, when the backfill was skipped', async () => {
    const logger = loggingSystemMock.createLogger();
    const ready = jest.fn().mockResolvedValue(undefined);

    await upgradeManagedWorkflows({
      logger,
      installMissingBatchWorkflows: jest.fn().mockResolvedValue('skipped'),
      getManagedWorkflowsClient: async () => ({ ready }),
    });

    expect(ready).not.toHaveBeenCalled();
    expect(loggingSystemMock.collect(logger).warn).toHaveLength(0);
  });
});
