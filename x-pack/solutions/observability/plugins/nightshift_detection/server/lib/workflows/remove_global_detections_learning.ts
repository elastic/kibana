/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/core/server';
import { SIGNIFICANT_EVENTS_DETECTIONS_LEARNING_WORKFLOW_ID } from '@kbn/workflows/managed';
import { GLOBAL_WORKFLOW_SPACE_ID } from '@kbn/workflows/server';
import type { WorkflowsExtensionsServerPluginStart } from '@kbn/workflows-extensions/server';
import { getErrorMessage } from '../errors/get_error_message';
import { DETECTION_ENGINE_WORKFLOW_OWNER } from './constants';

/**
 * Removes the global copy of detections learning left by the static install.
 * That copy has no service account, so a round-completed event would still run it as the
 * investigation account beside the per-space copy bound to the detection account.
 * Missing documents are a no-op. Per-space copies use a suffixed id and are left alone.
 */
export const removeGlobalDetectionsLearningWorkflow = async ({
  workflowsExtensions,
  logger,
}: {
  workflowsExtensions: Pick<WorkflowsExtensionsServerPluginStart, 'initManagedWorkflowsClient'>;
  logger: Logger;
}): Promise<void> => {
  try {
    const client = await workflowsExtensions.initManagedWorkflowsClient(
      DETECTION_ENGINE_WORKFLOW_OWNER
    );
    await client.uninstall(SIGNIFICANT_EVENTS_DETECTIONS_LEARNING_WORKFLOW_ID, {
      spaceId: GLOBAL_WORKFLOW_SPACE_ID,
    });
  } catch (error) {
    logger.warn(
      `Could not remove the global detections learning workflow: ${getErrorMessage(error)}`
    );
  }
};
