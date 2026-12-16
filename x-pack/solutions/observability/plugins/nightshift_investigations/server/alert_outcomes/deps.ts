/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CoreStart, ElasticsearchClient, KibanaRequest, Logger } from '@kbn/core/server';
import type { PluginStartContract as ActionsPluginStart } from '@kbn/actions-plugin/server';
import { isConversationNotFoundError } from '@kbn/agent-builder-common';
import type { AgentBuilderPluginStart } from '@kbn/agent-builder-server';
import type { AgenticInvestigationsPluginStart } from '@kbn/agentic-investigations-plugin/server';
import type { InferenceServerStart } from '@kbn/inference-plugin/server';
import type { NightshiftInferenceFeatureEndpoints } from '@kbn/nightshift-ai';
import { NIGHTSHIFT_ALERT_OUTCOMES_USAGE_ID } from '@kbn/nightshift-shared';
import { getInvestigatorConnectorIds } from '../agents/assistant/inherited_connectors';
import { isAlertRecoveryRound } from '../client/build_investigation_message';
import type { NightshiftInvestigationsClient } from '../client/investigations_client';
import { findInvestigationConversations } from '../client/investigation_conversation';
import { roundsBefore } from '../decision_trees/accessed_trees';
import { toolCallsFromRoundSteps, type RawRoundStep } from '../investigation_round';
import {
  createInvestigationBackgroundTelemetry,
  createOptimizeModel,
} from '../lib/create_optimize_model';
import type { NightshiftTelemetryClient } from '../telemetry';
import type { PollAlertOutcomesDeps } from './poll';
import type { TrackInvestigationDeps } from './track_investigation';
import { AlertOutcomeTrackingStore } from './tracking_store';

const MAX_AUTOMATION_ID_LENGTH = 512;

export interface AlertOutcomeServicesDeps {
  isEnabled: () => boolean;
  getInternalEsClient: () => ElasticsearchClient | undefined;
  getActions: () => ActionsPluginStart | undefined;
  getAgentBuilder: () => AgentBuilderPluginStart | undefined;
  getAgenticInvestigations: () => AgenticInvestigationsPluginStart | undefined;
  getInference: () => InferenceServerStart | undefined;
  getSearchInferenceEndpoints?: () => NightshiftInferenceFeatureEndpoints | undefined;
  getSavedObjects: () => CoreStart['savedObjects'] | undefined;
  getUiSettings: () => CoreStart['uiSettings'] | undefined;
  getInvestigationsClient: (
    request: KibanaRequest,
    spaceId: string
  ) => NightshiftInvestigationsClient;
  telemetry?: NightshiftTelemetryClient;
  logger: Logger;
}

export interface AlertOutcomeServices {
  isEnabled: () => boolean;
  /** Deps of the extract and verify step, scoped to the optimize hook's request. */
  getTrackDeps: (
    request: KibanaRequest,
    options: { investigationId: string; connectorId?: string; roundConnectorId?: string }
  ) => Promise<TrackInvestigationDeps>;
  /** Deps of the poller, scoped to the failure sweep's request. */
  getPollDeps: (request: KibanaRequest, spaceId: string) => Promise<PollAlertOutcomesDeps>;
}

interface AttachmentLike {
  id?: string;
  type?: string;
  versions?: ReadonlyArray<{ data?: unknown }>;
}

/** Reads `nightshift_automation_id` from the first round's `investigation_context` text attachment. */
export const readAutomationIdFromAttachments = (
  attachments: readonly AttachmentLike[] | undefined
): string | undefined => {
  const ctxAttachment = attachments?.find(
    ({ id, type }) => id === 'investigation_context' && type === 'text'
  );
  const firstData = ctxAttachment?.versions?.[0]?.data;
  const content =
    typeof firstData === 'string'
      ? firstData
      : firstData && typeof firstData === 'object'
        ? (firstData as { content?: unknown }).content
        : undefined;
  if (typeof content !== 'string') return undefined;
  try {
    const parsed = JSON.parse(content) as Record<string, unknown>;
    const automationId = parsed?.nightshift_automation_id;
    return typeof automationId === 'string' && automationId.trim()
      ? automationId.trim().slice(0, MAX_AUTOMATION_ID_LENGTH)
      : undefined;
  } catch {
    return undefined;
  }
};

/** Builds alert outcome dependencies lazily, since they read plugin start contracts. */
export const createAlertOutcomeServices = (
  deps: AlertOutcomeServicesDeps
): AlertOutcomeServices => {
  let trackingStore: AlertOutcomeTrackingStore | undefined;
  const getTrackingStore = () => {
    if (!trackingStore) {
      const esClient = deps.getInternalEsClient();
      if (!esClient) throw new Error('Elasticsearch is not available');
      trackingStore = new AlertOutcomeTrackingStore(esClient, deps.logger);
    }
    return trackingStore;
  };
  const requireStart = () => {
    const actions = deps.getActions();
    const agentBuilder = deps.getAgentBuilder();
    if (!actions || !agentBuilder) throw new Error('Connectors or Agent Builder are not available');
    return { actions, agentBuilder };
  };

  return {
    isEnabled: deps.isEnabled,

    async getTrackDeps(request, { investigationId, connectorId, roundConnectorId }) {
      const { actions, agentBuilder } = requireStart();
      const agenticInvestigations = deps.getAgenticInvestigations();
      if (!agenticInvestigations) throw new Error('Agentic investigations are not available');
      const [actionsClient, conversations] = await Promise.all([
        actions.getActionsClientWithRequest(request),
        agentBuilder.conversations.getScopedClient({ request }),
      ]);
      return {
        trackingStore: getTrackingStore(),
        isEnabled: deps.isEnabled,
        listSubjects: async (id) =>
          (await agenticInvestigations.getSubjectsClient(request).listByConversationIds([id])).map(
            ({ subjectType, slack }) => ({ subjectType, slack })
          ),
        getConversationContext: async (id, roundId) => {
          const conversation = await conversations.get(id).catch((error) => {
            if (isConversationNotFoundError(error)) return undefined;
            throw error;
          });
          const rounds = conversation?.rounds ?? [];
          const earlierRounds = roundsBefore(rounds, roundId);
          const savedCurrentRound = rounds.find((round) => round.id === roundId);
          return {
            isFollowUp: earlierRounds.length > 0,
            roundStartedAt: savedCurrentRound?.started_at ?? conversation?.created_at,
            automationId: readAutomationIdFromAttachments(
              conversation?.attachments as readonly AttachmentLike[] | undefined
            ),
            fallbackPrompt: savedCurrentRound?.input?.message,
            fallbackToolCalls: savedCurrentRound
              ? toolCallsFromRoundSteps(savedCurrentRound.steps as unknown as RawRoundStep[])
              : undefined,
          };
        },
        getAllowedConnectorIds: () => getInvestigatorConnectorIds({ agentBuilder, request }),
        actionsClient,
        getInferenceClient: async () =>
          (
            await createOptimizeModel({
              request,
              requestedConnectorId: connectorId,
              roundConnectorId,
              agentBuilder,
              inference: deps.getInference(),
              searchInferenceEndpoints: deps.getSearchInferenceEndpoints?.(),
              savedObjects: deps.getSavedObjects(),
              uiSettings: deps.getUiSettings(),
              telemetryMetadata: createInvestigationBackgroundTelemetry(
                NIGHTSHIFT_ALERT_OUTCOMES_USAGE_ID,
                investigationId
              ),
              logger: deps.logger,
            })
          )?.inferenceClient,
        telemetry: deps.telemetry,
        logger: deps.logger,
      };
    },

    async getPollDeps(request, spaceId) {
      const { actions, agentBuilder } = requireStart();
      const [actionsClient, conversations] = await Promise.all([
        actions.getActionsClientWithRequest(request),
        agentBuilder.conversations.getScopedClient({ request }),
      ]);
      return {
        trackingStore: getTrackingStore(),
        isEnabled: deps.isEnabled,
        adapterContext: { actionsClient },
        getInvestigationStatuses: async (ids) =>
          new Map(
            (await findInvestigationConversations(conversations, ids)).map(({ id, status }) => [
              id,
              status,
            ])
          ),
        getLatestRecoveryRound: async (id) => {
          const conversation = await conversations.get(id).catch((error) => {
            if (isConversationNotFoundError(error)) return undefined;
            throw error;
          });
          if (!conversation) return { readable: false };
          return {
            readable: true,
            startedAt: conversation.rounds
              .filter((round) => isAlertRecoveryRound(round.input?.message))
              .at(-1)?.started_at,
          };
        },
        followUpExternalAlertRecovery: (record, checkWindow) =>
          deps
            .getInvestigationsClient(request, spaceId)
            .followUpExternalAlertRecovery(record, checkWindow),
        telemetry: deps.telemetry,
        logger: deps.logger,
      };
    },
  };
};
