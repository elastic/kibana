/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest } from '@kbn/core-http-server';
import type { Logger } from '@kbn/logging';
import {
  AgentExecutionMode,
  EventActorType,
  ExecutionStatus,
  formatAgentHandoffMessage,
  internalTools,
  isToolResultEvent,
} from '@kbn/agent-builder-common';
import type { ChatEvent } from '@kbn/agent-builder-common';
import type { AgentExecution, AgentExecutionService } from '@kbn/agent-builder-server/execution';
import type { ConversationService } from '../../conversation';
import type { AgentExecutionClient } from '../persistence';
import {
  isSwitchAgentResultData,
  type SwitchAgentResultData,
} from '../run_agent/tools/switch_agent';

export interface ContinueAgentHandoffParams {
  execution: AgentExecution;
  request: KibanaRequest;
  executionClient: AgentExecutionClient;
  conversationService: ConversationService;
  executionService: AgentExecutionService;
  logger: Logger;
}

/** The last successful `switch_agent` call of a run, if it made one. */
const findHandoff = (events: ChatEvent[]): SwitchAgentResultData | undefined => {
  let handoff: SwitchAgentResultData | undefined;
  for (const event of events) {
    if (isToolResultEvent(event) && event.data.tool_id === internalTools.switchAgent) {
      const data = event.data.results.map((result) => result.data).find(isSwitchAgentResultData);
      if (data) {
        handoff = data;
      }
    }
  }
  return handoff;
};

/**
 * Finishes an agent switch once the run that called `switch_agent` has settled and released the
 * conversation: re-assigns the conversation to the new agent and starts the new agent's first
 * run on it, from an agent message carrying the handoff. That run is an ordinary execution of the
 * new agent, so its hooks and pre-execution workflows run as for any other turn. Never throws.
 */
export const continueAgentHandoff = async ({
  execution,
  request,
  executionClient,
  conversationService,
  executionService,
  logger,
}: ContinueAgentHandoffParams): Promise<void> => {
  if (
    execution.executionMode !== AgentExecutionMode.conversation ||
    execution.parentExecutionId ||
    !execution.owner
  ) {
    return;
  }
  const { conversationId } = execution.agentParams;
  if (!conversationId) {
    return;
  }

  try {
    const settled = await executionClient.get(execution.executionId);
    if (settled?.status !== ExecutionStatus.completed) {
      return;
    }
    const handoff = findHandoff(settled.events);
    if (!handoff) {
      return;
    }

    const conversationClient = await conversationService.getScopedClientAsUser({
      request,
      user: { ...execution.owner, isAdmin: false },
    });
    await conversationClient.update(
      { id: conversationId, agent_id: handoff.to_agent_id },
      { source: 'execution', retryOnConflict: true }
    );

    const { connectorId, reasoningLevel, projectRouting, telemetryMetadata, maxContentLength } =
      execution.agentParams;

    await executionService.maybeExecuteAgent({
      mode: AgentExecutionMode.conversation,
      request,
      useTaskManager: true,
      requestImmediateClaim: true,
      ...(execution.interactivity ? { interactive: execution.interactivity } : {}),
      params: {
        agentId: handoff.to_agent_id,
        conversationId,
        handoffFromExecution: execution.executionId,
        ...(connectorId ? { connectorId } : {}),
        ...(reasoningLevel ? { reasoningLevel } : {}),
        ...(projectRouting ? { projectRouting } : {}),
        ...(telemetryMetadata ? { telemetryMetadata } : {}),
        ...(maxContentLength ? { maxContentLength } : {}),
        nextInput: {
          message: formatAgentHandoffMessage({
            fromAgentId: handoff.from_agent_id,
            fromAgentName: handoff.from_agent_name,
            toAgentId: handoff.to_agent_id,
            toAgentName: handoff.to_agent_name,
            note: handoff.handoff_note,
          }),
        },
        actor: {
          type: EventActorType.agent,
          id: handoff.from_agent_id,
          username: handoff.from_agent_id,
        },
      },
    });
    logger.debug(
      `Conversation ${conversationId} switched from agent ${handoff.from_agent_id} to ${handoff.to_agent_id}`
    );
  } catch (error) {
    logger.warn(
      `Failed to switch conversation ${conversationId} to another agent after execution ${execution.executionId}: ${error.message}`
    );
  }
};
