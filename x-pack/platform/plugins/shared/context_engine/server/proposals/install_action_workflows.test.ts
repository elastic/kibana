/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggingSystemMock } from '@kbn/core/server/mocks';
import { GLOBAL_WORKFLOW_SPACE_ID } from '@kbn/workflows/server';
import { installActionWorkflows } from './install_action_workflows';

describe('installActionWorkflows', () => {
  it('installs the resolve action workflow globally', async () => {
    const install = jest.fn().mockResolvedValue(undefined);

    await installActionWorkflows({
      logger: loggingSystemMock.createLogger(),
      getManagedWorkflowsClient: async () => ({ install }),
    });

    expect(install).toHaveBeenCalledTimes(1);
    expect(install).toHaveBeenCalledWith('system-context-engine-action-resolve-review-item', {
      spaceId: GLOBAL_WORKFLOW_SPACE_ID,
    });
  });

  it('logs an error and does not throw when the install fails', async () => {
    const logger = loggingSystemMock.createLogger();

    await expect(
      installActionWorkflows({
        logger,
        getManagedWorkflowsClient: async () => ({
          install: jest.fn().mockRejectedValue(new Error('boom')),
        }),
      })
    ).resolves.toBeUndefined();

    expect(loggingSystemMock.collect(logger).error).toEqual([
      [
        'Failed to install managed workflow "system-context-engine-action-resolve-review-item": boom',
      ],
    ]);
  });
});
