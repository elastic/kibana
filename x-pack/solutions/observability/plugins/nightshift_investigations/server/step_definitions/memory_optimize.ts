/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createServerStepDefinition } from '@kbn/workflows-extensions/server';
import type { CoreStart, Logger } from '@kbn/core/server';
import type { AgentBuilderPluginStart } from '@kbn/agent-builder-server';
import type { InferenceServerStart } from '@kbn/inference-plugin/server';
import type { NightshiftInferenceFeatureEndpoints } from '@kbn/nightshift-ai';
import { usesKnowledge } from '../agents/agent_policy';
import type { InvestigationToolCall } from '../decision_trees/accessed_trees';
import { withToolResults } from '../investigation_round';
import { isMemoryOptimizeSkipped, runMemoryOptimize } from '../memory/register_memory';
import { trackBackgroundActivity, type NightshiftTelemetryClient } from '../telemetry';
import { withNightshiftBackgroundSpan } from '../tracing';
import { withTimeout } from './with_timeout';
import { memoryOptimizeStepCommonDefinition } from '../../common/workflows/steps/memory_optimize';

/** Bounds the non-blocking post-round optimizer so a stuck inference call cannot hang a task. */
const OPTIMIZE_TIMEOUT_MS = 120_000;

export const memoryOptimizeStepDefinition = ({
  getAgentBuilder,
  getInference,
  getSearchInferenceEndpoints,
  getSavedObjects,
  getUiSettings,
  logger,
  isEnabled,
  telemetry,
}: {
  getAgentBuilder: () => AgentBuilderPluginStart | undefined;
  getInference: () => InferenceServerStart | undefined;
  getSearchInferenceEndpoints?: () => NightshiftInferenceFeatureEndpoints | undefined;
  getSavedObjects: () => CoreStart['savedObjects'] | undefined;
  getUiSettings: () => CoreStart['uiSettings'] | undefined;
  logger: Logger;
  isEnabled?: () => boolean;
  telemetry: NightshiftTelemetryClient;
}) =>
  createServerStepDefinition({
    ...memoryOptimizeStepCommonDefinition,
    handler: async (context) => {
      if (isEnabled && !isEnabled()) {
        context.logger.info('Skipped memory optimize (flag off)');
        return { output: { status: 'ok' as const, skipped: true } };
      }

      // Same policy as materialize: Memory is only for the Nightshift knowledge agents.
      if (!usesKnowledge(context.input.agent_id)) {
        context.logger.info('Skipped memory optimize for missing or unsupported agent');
        return { output: { status: 'ok' as const, skipped: true } };
      }

      const workflowContext = context.contextManager.getContext();
      // Storage tenancy comes from the trusted execution context; no input can select another Space.
      const { spaceId } = workflowContext.workflow;
      const workflowExecutionId = workflowContext.execution.id;
      const sandboxId = context.input.sandbox_id?.trim() ? context.input.sandbox_id : undefined;
      context.logger.info(
        `Running memory optimize for sandbox ${sandboxId ?? 'none'} (agent ${
          context.input.agent_id ?? 'unknown'
        })`
      );
      context.logger.debug(
        `Memory optimize step promptChars=${context.input.prompt.length} responseChars=${context.input.response.length} ` +
          `recalledIds=${context.input.recalled_ids?.length ?? 0}`
      );

      let summary: Awaited<ReturnType<typeof runMemoryOptimize>>;
      const request = context.contextManager.getFakeRequest();
      try {
        summary = await withNightshiftBackgroundSpan(
          {
            name: 'nightshift.memoryOptimize',
            traceId: context.input.background_trace_id || workflowExecutionId,
            foregroundTraceId: context.input.round_trace_id,
            roundId: context.input.round_id,
            conversationId: context.input.conversation_id,
            spaceId,
            workflowExecutionId,
            request,
            getSavedObjects,
            getUiSettings,
            logger,
            attributes: {
              'nightshift.recalled_ids': JSON.stringify(context.input.recalled_ids ?? []),
            },
          },
          async (span) => {
            const res = await trackBackgroundActivity<
              Awaited<ReturnType<typeof runMemoryOptimize>>
            >(
              {
                telemetry,
                activity: 'memory_optimize',
                workflowExecutionId,
                conversationId: context.input.conversation_id,
                roundId: context.input.round_id,
                // The same results `nightshift-semantic-memory-optimized` reports as a failure.
                isFailure: (result) =>
                  result === undefined ||
                  (!isMemoryOptimizeSkipped(result) && result.writeFailureCount > 0),
              },
              (modelUsage) =>
                withTimeout(
                  async (signal) =>
                    runMemoryOptimize({
                      request,
                      agentId: context.input.agent_id,
                      userMessage: context.input.prompt,
                      assistantMessage: context.input.response,
                      toolCalls: withToolResults(
                        (context.input.tool_calls ?? []) as InvestigationToolCall[],
                        context.input.tool_results ?? []
                      ),
                      conversationId: context.input.conversation_id,
                      roundId: context.input.round_id,
                      roundIndex: context.input.round_index,
                      recalledIds: context.input.recalled_ids ?? [],
                      esClient: context.contextManager.getScopedEsClient(),
                      spaceId,
                      signal,
                      logger,
                      getAgentBuilder,
                      getInference,
                      getSearchInferenceEndpoints,
                      getSavedObjects,
                      getUiSettings,
                      requestedConnectorId: context.input.connector_id,
                      roundConnectorId: context.input.round_connector_id,
                      interactionId: workflowExecutionId,
                      modelUsage,
                    }),
                  OPTIMIZE_TIMEOUT_MS,
                  `Memory optimize timed out after ${OPTIMIZE_TIMEOUT_MS}ms`,
                  context.abortSignal
                )
            );
            summary = res;
            if (isMemoryOptimizeSkipped(res)) {
              return res;
            }
            if (res?.openedIds) {
              span?.setAttribute('nightshift.opened_ids', JSON.stringify(res.openedIds));
            }
            if (res?.appliedWrites) {
              span?.setAttribute('nightshift.applied_writes', JSON.stringify(res.appliedWrites));
            }
            if (res && res.writeFailureCount > 0) {
              throw new Error(
                `Memory optimize failed to persist ${res.writeFailureCount} required operation(s)`
              );
            }
            return res;
          }
        );
      } catch (error) {
        telemetry.reportSemanticMemoryOptimized({
          agent_id: context.input.agent_id ?? 'unknown',
          ...(context.input.conversation_id
            ? { conversation_id: context.input.conversation_id }
            : {}),
          ...(context.input.round_id ? { round_id: context.input.round_id } : {}),
          workflow_execution_id: workflowExecutionId,
          outcome: 'failure',
          ...(summary && !isMemoryOptimizeSkipped(summary) && summary.writeFailureCount > 0
            ? { write_failure_count: summary.writeFailureCount }
            : {}),
        });
        throw error;
      }

      // A deliberate skip is neither a success nor a failure, so it reports nothing.
      if (isMemoryOptimizeSkipped(summary)) {
        return { output: { status: 'ok' as const, skipped: true } };
      }

      if (!summary) {
        telemetry.reportSemanticMemoryOptimized({
          agent_id: context.input.agent_id ?? 'unknown',
          ...(context.input.conversation_id
            ? { conversation_id: context.input.conversation_id }
            : {}),
          ...(context.input.round_id ? { round_id: context.input.round_id } : {}),
          workflow_execution_id: workflowExecutionId,
          outcome: 'failure',
        });
      } else if (summary) {
        telemetry.reportSemanticMemoryOptimized({
          agent_id: context.input.agent_id ?? 'unknown',
          ...(context.input.conversation_id
            ? { conversation_id: context.input.conversation_id }
            : {}),
          ...(context.input.round_id ? { round_id: context.input.round_id } : {}),
          workflow_execution_id: workflowExecutionId,
          outcome: 'success',
          recalled_count: summary.recalledCount,
          loaded_count: summary.loadedCount,
          useful_count: summary.usefulCount,
          harmful_count: summary.harmfulCount,
          extraction_proposed_count: summary.extractionProposedCount,
          standalone_upsert_count: summary.standaloneUpsertCount,
          safety_skip_count: summary.safetySkipCount,
          merge_attempt_count: summary.mergeAttemptCount,
          merge_success_count: summary.mergeSuccessCount,
          harmful_archive_count: summary.harmfulArchiveCount,
          merged_source_archive_count: summary.mergedSourceArchiveCount,
          write_failure_count: summary.writeFailureCount,
        });
      }

      return {
        output: {
          status: 'ok' as const,
          ...(summary?.openedIds && summary.openedIds.length > 0
            ? { opened_ids: summary.openedIds }
            : {}),
          ...(summary?.appliedWrites && summary.appliedWrites.length > 0
            ? { applied_writes: summary.appliedWrites }
            : {}),
        },
      };
    },
  });
