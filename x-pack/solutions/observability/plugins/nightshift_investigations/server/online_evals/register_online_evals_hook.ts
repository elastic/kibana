/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest, Logger } from '@kbn/core/server';
import {
  HookExecutionMode,
  HookLifecycle,
  type AgentBuilderPluginSetup,
  type AgentBuilderPluginStart,
} from '@kbn/agent-builder-server';
import { ConversationRoundStatus } from '@kbn/agent-builder-common';
import { NIGHTSHIFT_ONLINE_EVALS_WORKFLOW_ID } from '@kbn/workflows/managed';
import { NIGHTSHIFT_INVESTIGATION_AGENT_ID } from '../../common';
import { resolveRound } from '../investigation_round';
import { waitForCompletedRound } from '../investigation_round/round_loader';
import type { GetWorkflowsManagement } from '../routes/types';

interface OnlineEvalsHookDeps {
  getAgentBuilder: () => AgentBuilderPluginStart | undefined;
  getWorkflowsManagement: GetWorkflowsManagement;
  getSpaceId: (request: KibanaRequest) => string;
  isEvalsAvailable: () => boolean;
  isPaused: () => boolean;
  logger: Logger;
}

export const registerOnlineEvalsHook = ({
  agentBuilder,
  deps,
}: {
  agentBuilder: AgentBuilderPluginSetup;
  deps: OnlineEvalsHookDeps;
}): void => {
  const { logger } = deps;
  agentBuilder.hooks.register({
    id: 'nightshift-online-evals',
    hooks: {
      [HookLifecycle.afterExecution]: {
        mode: HookExecutionMode.nonBlocking,
        requiresServiceAccountRequest: true,
        handler: async ({
          agentId,
          conversationId,
          conversationAccess,
          round,
          request,
          runAs,
          workflowExecutionId,
        }) => {
          if (
            agentId !== NIGHTSHIFT_INVESTIGATION_AGENT_ID ||
            !conversationId ||
            conversationAccess === 'readOnly' ||
            workflowExecutionId ||
            round.status !== ConversationRoundStatus.completed ||
            !deps.isEvalsAvailable() ||
            deps.isPaused()
          ) {
            return;
          }
          // The hooks runner hands a non-blocking hook a request that still authenticates after the
          // round only when the round ran as a service account.
          if (!runAs) {
            logger.debug(
              `Not scoring round ${round.id} of investigation ${conversationId}: it did not run as a service account`
            );
            return;
          }

          try {
            const agentBuilderStart = deps.getAgentBuilder();
            const conversations = await agentBuilderStart?.conversations.getScopedClient({
              request,
            });
            const conversation = await conversations?.get(conversationId);
            if (
              !conversation ||
              resolveRound(conversation, { roundId: round.id })?.roundKind !== 'initial'
            ) {
              return;
            }

            // Agent Builder runs hooks before it saves the round, and the scoring workflow reads it.
            const saved = await waitForCompletedRound({
              agentBuilder: agentBuilderStart,
              request,
              conversationId,
              roundId: round.id,
              logger,
            });
            if (!saved) {
              throw new Error('the round was not stored as completed in time');
            }

            const management = deps.getWorkflowsManagement()?.management;
            const spaceId = deps.getSpaceId(request);
            const workflow = await management?.getWorkflow(
              NIGHTSHIFT_ONLINE_EVALS_WORKFLOW_ID,
              spaceId,
              request
            );
            if (!management || !workflow?.definition) {
              throw new Error('the online evals workflow is not installed');
            }
            await management.runWorkflow(
              { ...workflow, definition: workflow.definition },
              spaceId,
              {
                investigation_id: conversationId,
                round_id: round.id,
                round_kind: 'initial',
                investigation_started_at: round.started_at,
                investigation_ended_at: new Date().toISOString(),
              },
              request,
              'nightshift-online-evals'
            );
          } catch (error) {
            logger.warn(
              `Could not start online evals for round ${round.id} of investigation ${conversationId}: ${
                error instanceof Error ? error.message : String(error)
              }`
            );
          }
        },
      },
    },
  });
};
