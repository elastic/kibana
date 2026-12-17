/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest, Logger } from '@kbn/core/server';
import { ConversationRoundStatus } from '@kbn/agent-builder-common';
import {
  HookExecutionMode,
  HookLifecycle,
  type AgentBuilderPluginSetup,
} from '@kbn/agent-builder-server';
import type { WorkflowsExtensionsServerPluginStart } from '@kbn/workflows-extensions/server';
import { NIGHTSHIFT_INVESTIGATION_AGENT_ID } from '../../../common';
import {
  INVESTIGATION_ROUND_COMPLETED_TRIGGER_ID,
  type InvestigationRoundCompletedTriggerPayload,
} from '../../../common/workflows/triggers';

export const INVESTIGATION_ROUND_COMPLETED_HOOK_ID = 'nightshift.investigation_round_completed';

/**
 * A finished round that posted a reply. A pause, a failure, and a read-only replay do not.
 */
export const isInvestigationReply = ({
  agentId,
  conversationId,
  conversationAccess,
  round,
}: {
  agentId?: string;
  conversationId?: string;
  conversationAccess?: string;
  round: {
    status: ConversationRoundStatus;
    response?: { message?: string };
    interruption?: unknown;
  };
}): boolean =>
  agentId === NIGHTSHIFT_INVESTIGATION_AGENT_ID &&
  Boolean(conversationId) &&
  conversationAccess !== 'readOnly' &&
  round.status === ConversationRoundStatus.completed &&
  round.interruption === undefined &&
  Boolean(round.response?.message?.trim());

/**
 * Emits `nightshift-investigations.roundCompleted` after the investigation agent posts a reply.
 * The handler awaits the emit, because a non-blocking hook's request is valid only until the
 * handler settles. Subscribers start themselves; this agent does not name their workflow ids.
 */
export const registerInvestigationRoundCompletedHook = ({
  agentBuilder,
  getWorkflowsExtensions,
  logger,
}: {
  agentBuilder: AgentBuilderPluginSetup;
  getWorkflowsExtensions: () => WorkflowsExtensionsServerPluginStart | undefined;
  logger: Logger;
}): void => {
  agentBuilder.hooks.register({
    id: INVESTIGATION_ROUND_COMPLETED_HOOK_ID,
    hooks: {
      [HookLifecycle.afterExecution]: {
        mode: HookExecutionMode.nonBlocking,
        requiresServiceAccountRequest: true,
        handler: async (context) => {
          if (!isInvestigationReply(context) || !context.conversationId) {
            return;
          }
          await emitInvestigationRoundCompleted({
            workflowsExtensions: getWorkflowsExtensions(),
            request: context.request,
            payload: {
              investigation_id: context.conversationId,
              round_id: context.round.id,
              completed_at: new Date().toISOString(),
            },
            logger,
          });
        },
      },
    },
  });
};

export const emitInvestigationRoundCompleted = async ({
  workflowsExtensions,
  request,
  payload,
  logger,
}: {
  workflowsExtensions: WorkflowsExtensionsServerPluginStart | undefined;
  request: KibanaRequest;
  payload: InvestigationRoundCompletedTriggerPayload;
  logger: Logger;
}): Promise<void> => {
  if (!workflowsExtensions) {
    return;
  }
  try {
    const client = await workflowsExtensions.getClient(request);
    await client.emitEvent(INVESTIGATION_ROUND_COMPLETED_TRIGGER_ID, payload);
  } catch (error) {
    logger.warn(
      `Failed to emit nightshift-investigations workflow trigger "${INVESTIGATION_ROUND_COMPLETED_TRIGGER_ID}": ${
        error instanceof Error ? error.message : String(error)
      }`
    );
  }
};
