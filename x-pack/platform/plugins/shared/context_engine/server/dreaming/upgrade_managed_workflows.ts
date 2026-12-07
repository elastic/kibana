/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/core/server';
import type { PluginScopedManagedWorkflowsApi } from '@kbn/workflows/server/types';
import { readyManagedWorkflows } from './ready_managed_workflows';

/**
 * Installs the batch workflows the stored workflows lack, then upgrades the stored workflows to
 * the current definitions. When the batch workflows cannot be installed or Workflows is not
 * available, the upgrade is skipped so
 * that no workflow is upgraded without the batch workflows it runs. Best-effort: a failure is
 * logged and never thrown.
 */
export const upgradeManagedWorkflows = async ({
  logger,
  installMissingBatchWorkflows,
  getManagedWorkflowsClient,
}: {
  logger: Logger;
  installMissingBatchWorkflows: () => Promise<'installed' | 'skipped'>;
  getManagedWorkflowsClient: () => Promise<Pick<PluginScopedManagedWorkflowsApi, 'ready'>>;
}): Promise<void> => {
  let backfill: 'installed' | 'skipped';
  try {
    backfill = await installMissingBatchWorkflows();
  } catch (error) {
    logger
      .get('dreaming_ready')
      .warn(
        `Could not install the batch workflows, so the stored Context Engine workflows were not upgraded: ${
          error instanceof Error ? error.message : String(error)
        }`
      );
    return;
  }
  if (backfill === 'skipped') {
    logger
      .get('dreaming_ready')
      .debug(
        'Workflows is not available, so the stored Context Engine workflows were not upgraded'
      );
    return;
  }
  await readyManagedWorkflows({ logger, getManagedWorkflowsClient });
};
