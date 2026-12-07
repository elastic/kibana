/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { firstValueFrom, toArray } from 'rxjs';
import type { Logger } from '@kbn/logging';
import type { KibanaRequest } from '@kbn/core/server';
import type { AgentBuilderPluginStart } from '@kbn/agent-builder-server';
import type { ChatCompletionTokenCount } from '@kbn/inference-common';
import {
  AgentExecutionMode,
  CONVERSATION_TITLE_MAX_LENGTH,
  ConversationAccessControlMode,
  isRoundCompleteEvent,
  isToolResultEvent,
} from '@kbn/agent-builder-common';
import {
  NIGHTSHIFT_KI_VISUALIZATION_GENERATION_USAGE_ID,
  NIGHTSHIFT_USAGE_PARENT_ID,
  NIGHTSHIFT_USAGE_PRODUCT_FEATURE,
  NIGHTSHIFT_USAGE_PRODUCT_SOLUTION,
  type NightshiftSource,
} from '@kbn/nightshift-shared';
import {
  EMPTY_TOKENS,
  buildKIVisualizationGenerationUserMessage,
  type ValidatedKIVisualization,
} from '@kbn/nightshift-ai';
import { timeoutSignal } from '@kbn/std';
import { KI_VISUALIZATION_GENERATION_AGENT_ID } from '../../agent_builder/agents/ki_visualization_generation';
import { SIGNIFICANT_EVENTS_VALIDATE_VISUALIZATIONS_TOOL_ID } from '../../agent_builder/skills/ki_visualization_generation';
import { chatTokenCountFromModelUsage } from './features/chat_token_count';
import { getWorkflowExecutionIdFromRequest } from '../telemetry/ebt/workflow_execution_id';

const VISUALIZATION_GENERATION_MAX_DURATION_MS = 300_000;

/** The agent run ended without a usable result; `reason` names which way. */
export class KIVisualizationGenerationAgentError extends Error {
  constructor(
    public readonly reason: 'agent_did_not_finalize' | 'unexpected_source',
    message: string
  ) {
    super(message);
  }
}

interface FinalizedVisualizationData {
  slug: string;
  finalized: true;
  finalized_visualizations: ValidatedKIVisualization[];
}

const isFinalizedVisualizationData = (data: unknown): data is FinalizedVisualizationData =>
  typeof data === 'object' &&
  data !== null &&
  'slug' in data &&
  typeof data.slug === 'string' &&
  'finalized' in data &&
  data.finalized === true &&
  'finalized_visualizations' in data &&
  Array.isArray(data.finalized_visualizations);

/**
 * Runs the KI visualization generation agent for one source and returns the charts of its last
 * finalized validation. Its LLM spend is attributed to `nightshift_ki_visualization_generation`.
 */
export async function executeKIVisualizationGenerationAgent({
  agentBuilder,
  request,
  connectorId,
  interactionId,
  source,
  signal,
  logger,
}: {
  agentBuilder: AgentBuilderPluginStart;
  request: KibanaRequest;
  connectorId: string;
  interactionId: string;
  source: NightshiftSource;
  signal?: AbortSignal;
  logger: Logger;
}): Promise<{ visualizations: ValidatedKIVisualization[]; tokensUsed: ChatCompletionTokenCount }> {
  const conversationClient = await agentBuilder.conversations.getScopedClient({ request });
  const conversation = await conversationClient.create({
    agentId: KI_VISUALIZATION_GENERATION_AGENT_ID,
    title: `KI visualization generation: ${source.slug}`.slice(0, CONVERSATION_TITLE_MAX_LENGTH),
    accessControl: { access_mode: ConversationAccessControlMode.Public },
  });

  const runTimeout = timeoutSignal(VISUALIZATION_GENERATION_MAX_DURATION_MS);
  try {
    const { events$ } = await agentBuilder.execution.executeAgent({
      mode: AgentExecutionMode.conversation,
      request,
      abortSignal: signal ? AbortSignal.any([signal, runTimeout]) : runTimeout,
      useTaskManager: false,
      params: {
        agentId: KI_VISUALIZATION_GENERATION_AGENT_ID,
        connectorId,
        conversationId: conversation.id,
        storeConversation: true,
        nextInput: {
          message: buildKIVisualizationGenerationUserMessage({
            slug: source.slug,
            description: source.description,
          }),
        },
        telemetryMetadata: {
          pluginId: NIGHTSHIFT_KI_VISUALIZATION_GENERATION_USAGE_ID,
          aggregateBy: NIGHTSHIFT_USAGE_PARENT_ID,
          productSolution: NIGHTSHIFT_USAGE_PRODUCT_SOLUTION,
          productFeature: NIGHTSHIFT_USAGE_PRODUCT_FEATURE,
          interactionId,
        },
        workflowExecutionId: getWorkflowExecutionIdFromRequest(request),
      },
    });

    const events = await firstValueFrom(events$.pipe(toArray()));

    const finalizedData = events
      .filter(isToolResultEvent)
      .filter((event) => event.data.tool_id === SIGNIFICANT_EVENTS_VALIDATE_VISUALIZATIONS_TOOL_ID)
      .at(-1)
      ?.data.results.map(({ data }) => data)
      .find(isFinalizedVisualizationData);

    if (!finalizedData) {
      throw new KIVisualizationGenerationAgentError(
        'agent_did_not_finalize',
        'KI visualization generation agent did not finalize validate_visualizations'
      );
    }
    if (finalizedData.slug !== source.slug) {
      throw new KIVisualizationGenerationAgentError(
        'unexpected_source',
        `KI visualization generation agent finalized for unexpected source "${finalizedData.slug}"`
      );
    }

    const tokensUsed = chatTokenCountFromModelUsage(
      events.find(isRoundCompleteEvent)?.data.round.model_usage
    ) ?? { ...EMPTY_TOKENS };

    logger.debug(
      `KI visualization generation agent returned ${finalizedData.finalized_visualizations.length} charts for "${source.slug}"`
    );
    return { visualizations: finalizedData.finalized_visualizations, tokensUsed };
  } finally {
    runTimeout.dispose();
  }
}
