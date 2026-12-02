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
import type { NightshiftInvestigationsClient } from '../client/investigations_client';
import { loadInvestigationRound } from '../investigation_round/round_loader';
import type { GetWorkflowsManagement } from '../routes/types';
import type { NightshiftTelemetryClient } from '../telemetry';
import { classifyRound } from './classify_round';
import { getFailureCode } from './step_failure';

const ONLINE_EVALS_HOOK_ID = 'nightshift-online-evals';

interface OnlineEvalsHookDeps {
  getAgentBuilder: () => AgentBuilderPluginStart | undefined;
  getInvestigationsClient: (request: KibanaRequest) => NightshiftInvestigationsClient;
  getWorkflowsManagement: GetWorkflowsManagement;
  getSpaceId: (request: KibanaRequest) => string;
  isEvalsAvailable: () => boolean;
  isPaused: () => boolean;
  telemetry: NightshiftTelemetryClient;
  logger: Logger;
}

export const registerOnlineEvalsHook = ({
  agentBuilder,
  deps,
}: {
  agentBuilder: AgentBuilderPluginSetup;
  deps: OnlineEvalsHookDeps;
}): void => {
  const { logger, telemetry } = deps;
  agentBuilder.hooks.register({
    id: ONLINE_EVALS_HOOK_ID,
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
          abortSignal,
        }) => {
          if (
            agentId !== NIGHTSHIFT_INVESTIGATION_AGENT_ID ||
            !conversationId ||
            conversationAccess === 'readOnly' ||
            round.status !== ConversationRoundStatus.completed ||
            !deps.isEvalsAvailable() ||
            deps.isPaused()
          ) {
            return;
          }
          // Scoring runs as the Nightshift service account or not at all: without it no round ran
          // before either, and the hooks runner only swaps in the account's request when `runAs` is set.
          if (!runAs) {
            logger.debug(
              `Not scoring round ${round.id} of investigation ${conversationId}: it did not run as a service account`
            );
            return;
          }

          try {
            const client = deps.getInvestigationsClient(request);
            const runContext = workflowExecutionId
              ? await client.getRunScoringContext(conversationId, workflowExecutionId)
              : {};
            const output = await classifyRound({
              getAgentBuilder: deps.getAgentBuilder,
              request,
              investigationId: conversationId,
              followUp: runContext.followUp,
              roundId: round.id,
            });
            if (!output.should_score || !output.round_id || !output.round_kind) {
              return;
            }

            // Agent Builder runs hooks before it saves the round, and the scoring workflow reads it.
            const saved = await loadInvestigationRound({
              agentBuilder: deps.getAgentBuilder(),
              request,
              conversationId,
              roundId: round.id,
              logger,
              signal: abortSignal,
            });
            if (saved.source !== 'persisted_round') {
              throw new Error(`Round "${round.id}" was not saved in time to be scored`);
            }

            const management = deps.getWorkflowsManagement()?.management;
            const spaceId = deps.getSpaceId(request);
            const workflow = await management?.getWorkflow(
              NIGHTSHIFT_ONLINE_EVALS_WORKFLOW_ID,
              spaceId,
              request
            );
            if (!management || !workflow?.definition) {
              throw new Error('The online evals workflow is not installed');
            }
            await management.runWorkflow(
              { ...workflow, definition: workflow.definition },
              spaceId,
              {
                investigation_id: conversationId,
                round_id: output.round_id,
                round_kind: output.round_kind,
                investigation_started_at: round.started_at,
                investigation_ended_at: new Date().toISOString(),
                ...(workflowExecutionId ? { investigation_execution_id: workflowExecutionId } : {}),
                ...(runContext.entryPoint ? { entry_point: runContext.entryPoint } : {}),
                ...(runContext.alertRuleType ? { alert_rule_type: runContext.alertRuleType } : {}),
              },
              request,
              'nightshift-online-evals'
            );
          } catch (error) {
            logger.warn(
              `Could not start online evals for investigation ${conversationId} round ${round.id}: ${
                error instanceof Error ? error.message : String(error)
              }`
            );
            telemetry.reportOnlineEvalsStepFailed({
              step: 'classify_round',
              code: getFailureCode(error),
              investigation_id: conversationId,
              round_id: round.id,
              ...(workflowExecutionId ? { workflow_execution_id: workflowExecutionId } : {}),
              space_id: deps.getSpaceId(request),
            });
          }
        },
      },
    },
  });
};
