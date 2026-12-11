/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggingSystemMock } from '@kbn/core/server/mocks';
import { SIGNIFICANT_EVENTS_DETECTIONS_LEARNING_WORKFLOW_ID } from '@kbn/workflows/managed';
import { GLOBAL_WORKFLOW_SPACE_ID } from '@kbn/workflows/server';
import { removeGlobalDetectionsLearningWorkflow } from './remove_global_detections_learning';

describe('removeGlobalDetectionsLearningWorkflow', () => {
  it('uninstalls the global document and leaves per-space copies alone', async () => {
    const uninstall = jest.fn().mockResolvedValue(undefined);
    const logger = loggingSystemMock.createLogger();

    await removeGlobalDetectionsLearningWorkflow({
      workflowsExtensions: {
        initManagedWorkflowsClient: jest.fn().mockResolvedValue({ uninstall }),
      },
      logger,
    });

    expect(uninstall).toHaveBeenCalledWith(SIGNIFICANT_EVENTS_DETECTIONS_LEARNING_WORKFLOW_ID, {
      spaceId: GLOBAL_WORKFLOW_SPACE_ID,
    });
  });

  it('logs and continues when the uninstall fails', async () => {
    const logger = loggingSystemMock.createLogger();

    await removeGlobalDetectionsLearningWorkflow({
      workflowsExtensions: {
        initManagedWorkflowsClient: jest.fn().mockRejectedValue(new Error('workflows down')),
      },
      logger,
    });

    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('workflows down'));
  });
});
