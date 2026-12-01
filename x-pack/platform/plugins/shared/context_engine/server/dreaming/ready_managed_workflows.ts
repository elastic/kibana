/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/core/server';
import type { PluginScopedManagedWorkflowsApi } from '@kbn/workflows/server/types';

/**
 * Upgrades the stored Context Engine workflows to the current definitions. Best-effort: a failure
 * is logged and never thrown, so it cannot block or crash start-up.
 */
export const readyManagedWorkflows = async ({
  logger,
  getManagedWorkflowsClient,
}: {
  logger: Logger;
  getManagedWorkflowsClient: () => Promise<Pick<PluginScopedManagedWorkflowsApi, 'ready'>>;
}): Promise<void> => {
  try {
    const client = await getManagedWorkflowsClient();
    await client.ready();
  } catch (error) {
    logger
      .get('dreaming_ready')
      .warn(
        `Could not upgrade the stored Context Engine workflows: ${
          error instanceof Error ? error.message : String(error)
        }`
      );
  }
};
