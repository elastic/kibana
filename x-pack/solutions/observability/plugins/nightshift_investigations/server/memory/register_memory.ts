/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CoreStart, ElasticsearchClient, KibanaRequest, Logger } from '@kbn/core/server';
import type { AgentBuilderPluginStart } from '@kbn/agent-builder-server';
import type { ContextEnginePluginSetup } from '@kbn/context-engine-plugin/server';
import type { InferenceServerStart } from '@kbn/inference-plugin/server';
import type { NightshiftInferenceFeatureEndpoints } from '@kbn/nightshift-ai';
import { i18n } from '@kbn/i18n';
import { NIGHTSHIFT_INVESTIGATION_MEMORY_USAGE_ID } from '@kbn/nightshift-shared';
import type { AuditedSandboxSession } from '../sandbox_audit';
import { MEMORY_AI_INDEX_ID, MEMORY_INDEX } from '../../common/memory';
import {
  createInvestigationBackgroundTelemetry,
  createOptimizeModel,
} from '../lib/create_optimize_model';
import type { ModelUsageCollector } from '../lib/model_usage_collector';
import type { InvestigationToolCall } from '../decision_trees/accessed_trees';
import { previewText } from './log_format';
import { stepsFromRound, stepsFromToolCalls, type TranscriptStep } from './transcript';
import { loadInvestigationRound } from '../investigation_round';
import { materializeMemory, type MaterializeMemoryResult } from './materialize';
import {
  createLlmProposeMemoryExtractions,
  createLlmProposeMemoryLabels,
  createLlmSynthesizeMemoryGroup,
  optimizeMemory,
  type MemoryOptimizeSummary,
} from './optimize';
import { createMemoryPageStore, type MemoryPageStore } from './page_store';

/** Registers the AI index so Context Engine manages it; the backing index is created on first write. */
export const registerMemoryAiIndex = (
  contextEngine: ContextEnginePluginSetup | undefined,
  logger: Logger
): void => {
  if (!contextEngine) {
    logger.debug(
      'contextEngine is not available — Semantic Memory AI index will not be registered'
    );
    return;
  }

  contextEngine.registerAiIndex(MEMORY_AI_INDEX_ID, {
    description: i18n.translate('xpack.nightshiftInvestigations.memory.aiIndexDescription', {
      defaultMessage:
        'Nightshift Semantic Memory — durable lessons the investigator recalls before a run, ranked by usefulness.',
    }),
    dest: { type: 'index', value: MEMORY_INDEX },
    automations: [],
    sources: [],
    traces: [],
  });
};

export const createMemoryStore = ({
  esClient,
  logger,
  spaceId,
  signal,
}: {
  esClient: ElasticsearchClient;
  logger: Logger;
  spaceId: string;
  signal?: AbortSignal;
}): MemoryPageStore => {
  return createMemoryPageStore({ esClient, logger, spaceId, signal });
};

export const hydrateMemoryWorkspace = async ({
  session,
  esClient,
  spaceId,
  agentId,
  query,
  signal,
  logger,
}: {
  session: AuditedSandboxSession;
  esClient: ElasticsearchClient;
  spaceId: string;
  agentId: string;
  query?: string;
  signal?: AbortSignal;
  logger: Logger;
}): Promise<MaterializeMemoryResult> => {
  const store = createMemoryStore({ esClient, logger, spaceId, signal });
  logger.debug(
    `Memory hydrate space=${spaceId} agent=${agentId} query=${JSON.stringify(previewText(query))}`
  );
  return materializeMemory({ session, store, logger, query });
};

export const loadRoundSteps = async ({
  agentBuilder,
  request,
  conversationId,
  roundId,
  roundIndex,
  logger,
  signal,
  retryDelaysMs,
}: {
  agentBuilder: AgentBuilderPluginStart | undefined;
  request: KibanaRequest;
  conversationId?: string;
  roundId?: string;
  roundIndex?: number;
  logger: Logger;
  signal?: AbortSignal;
  retryDelaysMs?: readonly number[];
}): Promise<{ steps?: TranscriptStep[]; unreadable: boolean }> => {
  const loaded = await loadInvestigationRound({
    agentBuilder,
    request,
    conversationId,
    roundId,
    roundIndex,
    logger,
    signal,
    retryDelaysMs,
  });
  return {
    unreadable: loaded.source === 'conversation_unreadable',
    ...(loaded.source === 'persisted_round'
      ? { steps: stepsFromRound(loaded.rawSteps as Parameters<typeof stepsFromRound>[0]) }
      : {}),
  };
};

/** `runMemoryOptimize` left the round alone on purpose, which is not a failure. */
export interface MemoryOptimizeSkipped {
  skipped: 'conversation_unreadable';
}

export const isMemoryOptimizeSkipped = (
  result: MemoryOptimizeSummary | MemoryOptimizeSkipped | undefined
): result is MemoryOptimizeSkipped => result !== undefined && 'skipped' in result;

export const runMemoryOptimize = async ({
  request,
  agentId,
  userMessage,
  assistantMessage,
  toolCalls,
  conversationId,
  roundId,
  roundIndex,
  recalledIds,
  esClient,
  spaceId,
  signal,
  getAgentBuilder,
  getInference,
  getSearchInferenceEndpoints,
  getSavedObjects,
  getUiSettings,
  logger,
  requestedConnectorId,
  roundConnectorId,
  interactionId,
  modelUsage,
}: {
  request: KibanaRequest;
  agentId?: string;
  userMessage: string;
  assistantMessage: string;
  toolCalls: InvestigationToolCall[];
  conversationId?: string;
  roundId?: string;
  roundIndex?: number;
  recalledIds: string[];
  esClient: ElasticsearchClient;
  spaceId: string;
  signal?: AbortSignal;
  getAgentBuilder: () => AgentBuilderPluginStart | undefined;
  getInference: () => InferenceServerStart | undefined;
  getSearchInferenceEndpoints?: () => NightshiftInferenceFeatureEndpoints | undefined;
  getSavedObjects: () => CoreStart['savedObjects'] | undefined;
  getUiSettings: () => CoreStart['uiSettings'] | undefined;
  logger: Logger;
  requestedConnectorId?: string;
  roundConnectorId?: string;
  interactionId: string;
  modelUsage?: ModelUsageCollector;
}): Promise<MemoryOptimizeSummary | MemoryOptimizeSkipped | undefined> => {
  logger.debug(
    `Memory optimize wiring space=${spaceId} agent=${agentId} ` +
      `connector=${requestedConnectorId ?? '(none)'} round=${roundConnectorId ?? '(none)'} ` +
      `recalledIds=${recalledIds.length} toolCalls=${toolCalls.length} userChars=${userMessage.length} ` +
      `assistantChars=${assistantMessage.length} user=${JSON.stringify(previewText(userMessage))}`
  );

  const model = await createOptimizeModel({
    request,
    requestedConnectorId,
    roundConnectorId,
    agentBuilder: getAgentBuilder(),
    inference: getInference(),
    searchInferenceEndpoints: getSearchInferenceEndpoints?.(),
    savedObjects: getSavedObjects(),
    uiSettings: getUiSettings(),
    telemetryMetadata: createInvestigationBackgroundTelemetry(
      NIGHTSHIFT_INVESTIGATION_MEMORY_USAGE_ID,
      interactionId
    ),
    modelUsage,
    logger,
  });
  if (!model) {
    return undefined;
  }

  const loaded = await loadInvestigationRound({
    agentBuilder: getAgentBuilder(),
    request,
    conversationId,
    roundId,
    roundIndex,
    logger,
    signal,
  });
  // Learning from a conversation this caller cannot read would mean learning from the hook's
  // partial view of it, so the round is left alone instead.
  if (loaded.source === 'conversation_unreadable') {
    logger.info(
      `Memory optimize skipped — conversation ${conversationId} is not readable by this caller`
    );
    return { skipped: 'conversation_unreadable' };
  }
  const investigation =
    loaded.source === 'persisted_round'
      ? stepsFromRound(loaded.rawSteps as Parameters<typeof stepsFromRound>[0])
      : stepsFromToolCalls(toolCalls);
  const resolvedRoundId = loaded.roundId || roundId;

  const store = createMemoryStore({ esClient, logger, spaceId, signal });
  return optimizeMemory({
    store,
    recalledIds,
    proposeLabels: createLlmProposeMemoryLabels({ inferenceClient: model.inferenceClient, signal }),
    proposeExtractions: createLlmProposeMemoryExtractions({
      inferenceClient: model.inferenceClient,
      signal,
    }),
    synthesizeMemoryGroup: createLlmSynthesizeMemoryGroup({
      inferenceClient: model.inferenceClient,
      signal,
      logger,
    }),
    userMessage,
    assistantMessage,
    toolCalls,
    investigation,
    agentId,
    conversationId,
    roundId: resolvedRoundId,
    workflowExecutionId: interactionId,
    logger,
    signal,
  });
};
