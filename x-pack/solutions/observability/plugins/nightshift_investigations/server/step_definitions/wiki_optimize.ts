/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createServerStepDefinition } from '@kbn/workflows-extensions/server';
import type { AnalyticsServiceSetup, CoreStart, Logger } from '@kbn/core/server';
import type { AgentBuilderPluginStart } from '@kbn/agent-builder-server';
import type { InferenceServerStart } from '@kbn/inference-plugin/server';
import type { NightshiftInferenceFeatureEndpoints } from '@kbn/nightshift-ai';
import type { InvestigationToolCall } from '../decision_trees/accessed_trees';
import { runWikiOptimize } from '../wiki/register_wiki';
import { withToolResults } from '../investigation_round';
import { trackBackgroundActivity, type NightshiftTelemetryClient } from '../telemetry';
import { withNightshiftBackgroundSpan } from '../tracing';
import { withTimeout } from './with_timeout';
import { wikiOptimizeStepCommonDefinition } from '../../common/workflows/steps/wiki_optimize';

/**
 * Bounds the post-round optimizer. It runs non-blocking, so a stall does not hold up an
 * investigation, but it should not leave a task hanging on a stuck inference call either.
 */
const OPTIMIZE_TIMEOUT_MS = 120_000;

export { withToolResults };

export const wikiOptimizeStepDefinition = ({
  getAgentBuilder,
  getInference,
  getSearchInferenceEndpoints,
  getSavedObjects,
  getUiSettings,
  analytics,
  telemetry,
  logger,
  isEnabled,
}: {
  getAgentBuilder: () => AgentBuilderPluginStart | undefined;
  getInference: () => InferenceServerStart | undefined;
  getSearchInferenceEndpoints?: () => NightshiftInferenceFeatureEndpoints | undefined;
  getSavedObjects: () => CoreStart['savedObjects'] | undefined;
  getUiSettings: () => CoreStart['uiSettings'] | undefined;
  analytics: AnalyticsServiceSetup;
  telemetry?: NightshiftTelemetryClient;
  logger: Logger;
  isEnabled?: () => boolean;
}) =>
  createServerStepDefinition({
    ...wikiOptimizeStepCommonDefinition,
    handler: async (context) => {
      if (isEnabled && !isEnabled()) {
        context.logger.info('Skipped Wiki optimize (flag off)');
        return { output: { status: 'ok' as const, skipped: true } };
      }

      context.logger.info(`Running Wiki optimize for agent ${context.input.agent_id ?? 'unknown'}`);
      const { workflow, execution } = context.contextManager.getContext();
      const request = context.contextManager.getFakeRequest();
      const result = await withNightshiftBackgroundSpan(
        {
          name: 'nightshift.wikiOptimize',
          traceId: context.input.background_trace_id || execution.id,
          foregroundTraceId: context.input.round_trace_id,
          roundId: context.input.round_id,
          conversationId: context.input.conversation_id,
          spaceId: workflow.spaceId,
          workflowExecutionId: execution.id,
          request,
          getSavedObjects,
          getUiSettings,
          logger,
        },
        async (span) => {
          const res = await trackBackgroundActivity(
            {
              telemetry,
              activity: 'wiki_optimize',
              workflowExecutionId: execution.id,
              conversationId: context.input.conversation_id,
              roundId: context.input.round_id,
            },
            (modelUsage) =>
              withTimeout(
                (signal) =>
                  runWikiOptimize({
                    request,
                    agentId: context.input.agent_id,
                    userMessage: context.input.prompt,
                    assistantMessage: context.input.response,
                    toolCalls: withToolResults(
                      (context.input.tool_calls ?? []) as InvestigationToolCall[],
                      context.input.tool_results ?? []
                    ),
                    esClient: context.contextManager.getScopedEsClient(),
                    spaceId: workflow.spaceId,
                    interactionId: execution.id,
                    signal,
                    analytics,
                    conversationId: context.input.conversation_id,
                    roundId: context.input.round_id,
                    roundIndex: context.input.round_index,
                    requestedConnectorId: context.input.connector_id,
                    roundConnectorId: context.input.round_connector_id,
                    logger,
                    getAgentBuilder,
                    getInference,
                    getSearchInferenceEndpoints,
                    getSavedObjects,
                    getUiSettings,
                    modelUsage,
                  }),
                OPTIMIZE_TIMEOUT_MS,
                `Wiki optimize timed out after ${OPTIMIZE_TIMEOUT_MS}ms`
              )
          );
          if (res?.openedIds) {
            span?.setAttribute('nightshift.opened_ids', JSON.stringify(res.openedIds));
          }
          if (res?.appliedWrites) {
            span?.setAttribute('nightshift.applied_writes', JSON.stringify(res.appliedWrites));
          }
          return res;
        }
      );

      return {
        output: {
          status: 'ok' as const,
          ...(result?.openedIds && result.openedIds.length > 0
            ? { opened_ids: result.openedIds }
            : {}),
          ...(result?.appliedWrites && result.appliedWrites.length > 0
            ? { applied_writes: result.appliedWrites }
            : {}),
        },
      };
    },
  });
