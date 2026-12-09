/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createServerStepDefinition } from '@kbn/workflows-extensions/server';
import type { CoreStart, Logger } from '@kbn/core/server';
import type { NightshiftSandboxStart } from '../sandbox_audit';
import { usesKnowledge } from '../agents/agent_policy';
import { hydrateMemoryWorkspace } from '../memory/register_memory';
import { MEMORY_WORKSPACE_ROOT } from '../memory/materialize';
import { degradeOnWriterFailure } from '../lib/hydrate_notification';
import type { NightshiftTelemetryClient } from '../telemetry';
import { withNightshiftBackgroundSpan } from '../tracing';
import { unscopeConversationId } from '../tools/sandbox_bash/tool_utils';
import { getSandboxStepCaller } from './sandbox_caller';
import { withTimeout } from './with_timeout';
import { memoryMaterializeToSandboxStepCommonDefinition } from '../../common/workflows/steps/memory_materialize_to_sandbox';

/** Caps a stuck write so it cannot stall the rest of the parallel hydrate. */
const MATERIALIZE_TIMEOUT_MS = 45_000;

export const memoryMaterializeToSandboxStepDefinition = ({
  getSandboxStart,
  getSavedObjects,
  getUiSettings,
  logger,
  isEnabled,
  telemetry,
}: {
  getSandboxStart: () => NightshiftSandboxStart | undefined;
  getSavedObjects?: () => CoreStart['savedObjects'] | undefined;
  getUiSettings?: () => CoreStart['uiSettings'] | undefined;
  logger: Logger;
  isEnabled?: () => boolean;
  telemetry: NightshiftTelemetryClient;
}) =>
  createServerStepDefinition({
    ...memoryMaterializeToSandboxStepCommonDefinition,
    handler: async (context) => {
      const {
        sandbox_id: sandboxId,
        prompt,
        agent_id: agentId,
        conversation_id: conversationId,
      } = context.input;
      const workflowContext = context.contextManager.getContext();
      const { spaceId } = workflowContext.workflow;
      const workflowExecutionId = workflowContext.execution.id;

      if (isEnabled && !isEnabled()) {
        context.logger.info(`Skipped memory materialize for sandbox ${sandboxId} (flag off)`);
        return {
          output: { sandbox_id: sandboxId, skipped: true, recalled_ids: [], notification: '' },
        };
      }

      const trimmedAgentId = agentId?.trim();
      if (!trimmedAgentId) {
        context.logger.info(
          `Skipped memory materialize for sandbox ${sandboxId} (missing agent_id)`
        );
        return {
          output: { sandbox_id: sandboxId, skipped: true, recalled_ids: [], notification: '' },
        };
      }
      if (!usesKnowledge(trimmedAgentId)) {
        context.logger.info('Skipped memory materialize for unsupported agent');
        context.logger.debug(`Memory materialize unsupported agent=${trimmedAgentId}`);
        return {
          output: { sandbox_id: sandboxId, skipped: true, recalled_ids: [], notification: '' },
        };
      }

      const sandboxStart = getSandboxStart();

      if (!sandboxStart) {
        throw new Error(
          'The sandbox is not configured — ' +
            'ensure the sandbox plugin is installed and configured.'
        );
      }

      const session = sandboxStart.getSessionForSpace(
        spaceId,
        unscopeConversationId(spaceId, sandboxId),
        getSandboxStepCaller(context)
      );

      context.logger.info(
        `Materializing semantic memory into sandbox ${sandboxId} (agent ${trimmedAgentId})`
      );
      context.logger.debug(`Memory materialize step promptChars=${prompt?.length ?? 0}`);

      let result: Awaited<ReturnType<typeof hydrateMemoryWorkspace>>;
      try {
        result = await withNightshiftBackgroundSpan(
          {
            name: 'nightshift.memoryRecallAndWrite',
            traceId: workflowExecutionId,
            conversationId,
            spaceId,
            workflowExecutionId,
            request: context.contextManager?.getFakeRequest?.(),
            getSavedObjects,
            getUiSettings,
            logger,
          },
          async (span) => {
            const res = await withTimeout(
              async (signal) =>
                hydrateMemoryWorkspace({
                  session,
                  esClient: context.contextManager.getScopedEsClient(),
                  spaceId,
                  agentId: trimmedAgentId,
                  query: prompt,
                  signal,
                  logger,
                }),
              MATERIALIZE_TIMEOUT_MS,
              `Memory materialize to sandbox timed out after ${MATERIALIZE_TIMEOUT_MS}ms`,
              context.abortSignal
            );
            span?.setAttribute('nightshift.recalled_ids', JSON.stringify(res.recalledIds));
            span?.setAttribute('nightshift.recall_mode', res.summary.retrievalMode);
            return res;
          }
        );
      } catch (error) {
        telemetry.reportSemanticMemoryMaterialized({
          agent_id: trimmedAgentId,
          ...(conversationId ? { conversation_id: conversationId } : {}),
          workflow_execution_id: workflowExecutionId,
          outcome: 'failure',
        });
        // Degrade to a system_update line rather than a failed step: this is a
        // before-agent hook, so throwing here aborts the investigator round over one
        // writer that could not reach the sandbox.
        return {
          output: {
            sandbox_id: sandboxId,
            recalled_ids: [],
            ...degradeOnWriterFailure({
              logger: context.logger,
              label: 'Memory materialize',
              sandboxId,
              directory: MEMORY_WORKSPACE_ROOT,
              error,
            }),
          },
        };
      }

      telemetry.reportSemanticMemoryMaterialized({
        agent_id: trimmedAgentId,
        ...(conversationId ? { conversation_id: conversationId } : {}),
        workflow_execution_id: workflowExecutionId,
        outcome: 'success',
        retrieval_mode: result.summary.retrievalMode,
        search_fallback: result.summary.searchFallback,
        candidate_count: result.summary.candidateCount,
        recalled_count: result.summary.recalledCount,
        new_page_count: result.summary.newPageCount,
        catalog_size: result.summary.catalogSize,
        catalog_evicted_count: result.summary.catalogEvictedCount,
        pod_reset: result.summary.podReset,
        notification_chars: result.summary.notificationChars,
      });

      return {
        output: {
          sandbox_id: sandboxId,
          recalled_ids: result.recalledIds,
          notification: result.notification,
        },
      };
    },
  });
