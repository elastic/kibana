/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/core/server';
import {
  CONTEXT_ENGINE_TRANSCRIPT_DREAMING_BATCH_WORKFLOW_ID,
  CONTEXT_ENGINE_TRANSCRIPT_DREAMING_WORKFLOW_ID,
} from '@kbn/workflows/managed';
import type { ContextEngineTranscriptDreamingBatchWorkflowTemplateValues } from '@kbn/workflows/managed';
import type { PluginScopedManagedWorkflowsApi } from '@kbn/workflows/server/types';

const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/**
 * Upgrades the stored Context Engine workflows to the current definitions. A transcript dreaming
 * workflow runs its batch workflow, so a missing batch workflow is installed first from the values
 * of the transcript dreaming workflow it belongs to. Best-effort: a failure is logged and never
 * thrown, so it cannot block or crash start-up.
 */
export const readyManagedWorkflows = async ({
  logger,
  getManagedWorkflowsClient,
}: {
  logger: Logger;
  getManagedWorkflowsClient: () => Promise<
    Pick<PluginScopedManagedWorkflowsApi, 'install' | 'ready' | 'listInstalledWorkflowStates'>
  >;
}): Promise<void> => {
  const log = logger.get('dreaming_ready');
  try {
    const client = await getManagedWorkflowsClient();

    try {
      const states = await client.listInstalledWorkflowStates();
      const installed = new Set(
        states.map(({ workflowId, spaceId }) => `${spaceId}:${workflowId}`)
      );
      const parentPrefix = `${CONTEXT_ENGINE_TRANSCRIPT_DREAMING_WORKFLOW_ID}-`;
      for (const state of states) {
        if (
          state.definitionId !== CONTEXT_ENGINE_TRANSCRIPT_DREAMING_WORKFLOW_ID ||
          !state.templateValues ||
          !state.workflowId.startsWith(parentPrefix)
        ) {
          continue;
        }
        const workflowIdSuffix = state.workflowId.slice(parentPrefix.length);
        const batchWorkflowId = `${CONTEXT_ENGINE_TRANSCRIPT_DREAMING_BATCH_WORKFLOW_ID}-${workflowIdSuffix}`;
        if (installed.has(`${state.spaceId}:${batchWorkflowId}`)) {
          continue;
        }
        try {
          await client.install(CONTEXT_ENGINE_TRANSCRIPT_DREAMING_BATCH_WORKFLOW_ID, {
            spaceId: state.spaceId,
            workflowIdSuffix,
            values:
              state.templateValues as unknown as ContextEngineTranscriptDreamingBatchWorkflowTemplateValues,
          });
          log.info(`Installed the missing transcript dreaming batch workflow '${batchWorkflowId}'`);
        } catch (error) {
          log.warn(
            `Could not install the transcript dreaming batch workflow '${batchWorkflowId}': ${errorMessage(
              error
            )}`
          );
        }
      }
    } catch (error) {
      log.warn(
        `Could not check for missing transcript dreaming batch workflows: ${errorMessage(error)}`
      );
    }

    await client.ready();
  } catch (error) {
    log.warn(`Could not upgrade the stored Context Engine workflows: ${errorMessage(error)}`);
  }
};
