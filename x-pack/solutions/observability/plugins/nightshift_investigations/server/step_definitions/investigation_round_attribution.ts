/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { lazySchema, z } from '@kbn/zod/v4';
import type { AgentBuilderPluginStart } from '@kbn/agent-builder-server';
import type { Conversation } from '@kbn/agent-builder-common';
import { parseExecutionId } from '@kbn/agent-builder-common';
import { StepCategory } from '@kbn/workflows';
import { createServerStepDefinition } from '@kbn/workflows-extensions/server';
import { NIGHTSHIFT_INVESTIGATION_AGENT_ID } from '../agents/investigation';
import type { GetWorkflowsManagement } from '../routes/types';

const inputSchema = lazySchema(() =>
  z.object({
    executionId: z
      .string()
      .min(1)
      .max(1024)
      .describe('`event.executionId` of the trigger: the round timeline execution id.'),
    conversationId: z.string().min(1).max(1024).describe('`event.conversationId` of the trigger.'),
  })
);

const outputSchema = lazySchema(() =>
  z.object({
    agent_id: z.string().nullable(),
    round_id: z.string().nullable(),
    round_started_at: z.string().nullable(),
    round_status: z.string().nullable(),
    workflow_execution_id: z
      .string()
      .nullable()
      .describe('The workflow run whose time window contains the round start.'),
    is_nightshift_converse_round: z
      .boolean()
      .describe(
        'The Nightshift investigation agent ran the round outside every workflow run window, so it came from a chat turn. False on any read error.'
      ),
    reason: z
      .string()
      .nullable()
      .describe('Why the round was treated as a workflow round or skipped.'),
  })
);

type Output = z.infer<typeof outputSchema>;

const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const findRoundId = (conversation: Conversation, executionId: string): string | undefined => {
  const event = conversation.events?.find((candidate) => candidate.execution_id === executionId);
  return parseExecutionId(event?.execution_id ?? executionId)?.roundId;
};

interface RunWindow {
  id: string;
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
    id: 'nightshift.investigationRoundAttribution',
    label: 'Attribute an Investigation Round',
    category: StepCategory.Ai,
    description:
      'Finds the conversation round behind a timeline execution id and reports whether it was started by an investigation workflow run (by time window) or by a chat turn.',
    inputSchema,
    outputSchema,
    handler: async (context) => {
      const { executionId, conversationId } = inputSchema.parse(context.input);
      const agentBuilder = getAgentBuilder();
      if (!agentBuilder) {
        throw new Error('Agent Builder is not available');
      }
      const {
        workflow: { spaceId },
      } = context.contextManager.getContext();
      const request = context.contextManager.getFakeRequest();

      const result: Output = {
        agent_id: null,
        round_id: null,
        round_started_at: null,
        round_status: null,
        workflow_execution_id: null,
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

      result.agent_id = conversation.agent_id;
      const roundId = findRoundId(conversation, executionId);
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
      const management = getWorkflowsManagement()?.management;
      if (runIds.length > 0 && !management) {
        return workflowRound('workflows_management_unavailable');
      }

      let windows: RunWindow[];
      try {
        windows = await Promise.all(
          runIds.map(async (runId): Promise<RunWindow> => {
            const run = await management?.getWorkflowExecution(runId, spaceId, { request });
            const startedAt = run ? Date.parse(run.startedAt) : NaN;
            const finishedAt = run?.finishedAt ? Date.parse(run.finishedAt) : null;
            if (
              !run ||
              Number.isNaN(startedAt) ||
              (finishedAt !== null && Number.isNaN(finishedAt))
            ) {
              throw new Error(`run [${runId}] is missing or has an invalid time window`);
            }
            return { id: runId, startedAt, finishedAt };
          })
        );
      } catch (error) {
        return workflowRound(`run_read_failed: ${errorMessage(error)}`);
      }

      const matched = windows.find(
        ({ startedAt, finishedAt }) =>
          roundStart >= startedAt && (finishedAt === null || roundStart <= finishedAt)
      );
      if (!matched) {
        return { output: { ...result, is_nightshift_converse_round: true } };
      }
      return {
        output: {
          ...result,
          workflow_execution_id: matched.id,
          reason: 'inside_workflow_run_window',
        },
      };
    },
  });
