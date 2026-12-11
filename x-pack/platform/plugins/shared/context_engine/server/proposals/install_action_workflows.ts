/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/core/server';
import { CONTEXT_ENGINE_ACTION_RESOLVE_REVIEW_ITEM_WORKFLOW_ID } from '@kbn/workflows/managed';
import { GLOBAL_WORKFLOW_SPACE_ID } from '@kbn/workflows/server';
import type { PluginScopedManagedWorkflowsApi } from '@kbn/workflows/server/types';

/**
 * Installs the action workflows an approved proposal runs, globally, so a proposal can name one
 * from any space. Best-effort: a failure is logged and never thrown.
 */
export const installActionWorkflows = async ({
  logger,
  getManagedWorkflowsClient,
}: {
  logger: Logger;
  getManagedWorkflowsClient: () => Promise<Pick<PluginScopedManagedWorkflowsApi, 'install'>>;
}): Promise<void> => {
  try {
    const client = await getManagedWorkflowsClient();
    await client.install(CONTEXT_ENGINE_ACTION_RESOLVE_REVIEW_ITEM_WORKFLOW_ID, {
      spaceId: GLOBAL_WORKFLOW_SPACE_ID,
    });
  } catch (error) {
    logger.error(
      `Failed to install managed workflow "${CONTEXT_ENGINE_ACTION_RESOLVE_REVIEW_ITEM_WORKFLOW_ID}": ${
        error instanceof Error ? error.message : String(error)
      }`
    );
  }
};
