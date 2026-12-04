/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { z } from '@kbn/zod/v4';
import type { AgentBuilderPluginStart } from '@kbn/agent-builder-server';
import type { Conversation } from '@kbn/agent-builder-common';
import { parseExecutionId } from '@kbn/agent-builder-common';
import { createServerStepDefinition } from '@kbn/workflows-extensions/server';
import {
  investigationRoundAttributionStepCommonDefinition,
  investigationRoundAttributionStepInputSchema,
  type investigationRoundAttributionStepOutputSchema,
} from '../../common/workflows/steps/investigation_round_attribution';
import { NIGHTSHIFT_INVESTIGATION_AGENT_ID } from '../agents/investigation';
import type { GetWorkflowsManagement } from '../routes/types';

type Output = z.infer<typeof investigationRoundAttributionStepOutputSchema>;

const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

interface RunWindow {
  startedAt: number;
  finishedAt: number | null;
}

export const investigationRoundAttributionStepDefinition = ({
  getAgentBuilder,
  getWorkflowsManagement,
}: {
  getAgentBuilder: () => AgentBuilderPluginStart | undefined;
  getWorkflowsManagement: GetWorkflowsManagement;
}) =>
  createServerStepDefinition({
    ...investigationRoundAttributionStepCommonDefinition,
    handler: async (context) => {
      const { executionId, conversationId } = investigationRoundAttributionStepInputSchema.parse(
        context.input
      );
      const agentBuilder = getAgentBuilder();
      if (!agentBuilder) {
        throw new Error('Agent Builder is not available');
      }
      const {
        workflow: { spaceId },
      } = context.contextManager.getContext();
      const request = context.contextManager.getFakeRequest();

      const result: Output = {
        round_id: null,
        round_started_at: null,
        round_status: null,
        is_nightshift_converse_round: false,
        reason: null,
      };
      const workflowRound = (reason: string) => ({ output: { ...result, reason } });

      let conversation: Conversation;
      try {
        const conversations = await agentBuilder.conversations.getScopedClient({ request });
        conversation = await conversations.get(conversationId);
      } catch (error) {
        return workflowRound(`conversation_read_failed: ${errorMessage(error)}`);
      }

      const roundId = parseExecutionId(executionId)?.roundId;
      const round = conversation.rounds.find((candidate) => candidate.id === roundId);
      if (!round) {
        return workflowRound(`round_not_found: ${executionId}`);
      }
      result.round_id = round.id;
      result.round_started_at = round.started_at;
      result.round_status = round.status;

      if (conversation.agent_id !== NIGHTSHIFT_INVESTIGATION_AGENT_ID) {
        return { output: { ...result, reason: 'other_agent' } };
      }

      const roundStart = Date.parse(round.started_at);
      if (Number.isNaN(roundStart)) {
        return workflowRound(`invalid_round_started_at: ${round.started_at}`);
      }
      const runIds = conversation.metadata?.workflow_execution_ids ?? [];
      if (!Array.isArray(runIds) || runIds.some((id) => typeof id !== 'string')) {
        return workflowRound('metadata_read_failed: workflow_execution_ids is not a string array');
      }
      if (runIds.length === 0) {
        return { output: { ...result, is_nightshift_converse_round: true } };
      }
      const management = getWorkflowsManagement()?.management;
      if (!management) {
        return workflowRound('workflows_management_unavailable');
      }

      let windows: RunWindow[];
      try {
        windows = await Promise.all(
          runIds.map(async (runId): Promise<RunWindow> => {
            const run = await management.getWorkflowExecution(runId, spaceId, {
              request,
              omitStepExecutions: true,
            });
            const startedAt = run ? Date.parse(run.startedAt) : NaN;
            const finishedAt = run?.finishedAt ? Date.parse(run.finishedAt) : null;
            if (
              !run ||
              Number.isNaN(startedAt) ||
              (finishedAt !== null && Number.isNaN(finishedAt))
            ) {
              throw new Error(`run [${runId}] is missing or has an invalid time window`);
            }
            return { startedAt, finishedAt };
          })
        );
      } catch (error) {
        return workflowRound(`run_read_failed: ${errorMessage(error)}`);
      }

      const insideRunWindow = windows.some(
        ({ startedAt, finishedAt }) =>
          roundStart >= startedAt && (finishedAt === null || roundStart <= finishedAt)
      );
      return insideRunWindow
        ? { output: { ...result, reason: 'inside_workflow_run_window' } }
        : { output: { ...result, is_nightshift_converse_round: true } };
    },
  });
