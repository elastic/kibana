/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z, lazySchema } from '@kbn/zod/v4';
import {
  AGENT_BUILDER_HOOK_TRIGGER_SOURCE,
  TerminalExecutionStatuses,
  WORKFLOW_STEP_TRIGGER_SOURCE,
  type WorkflowExecutionDto,
} from '@kbn/workflows';
import {
  getNightshiftBoundHookWorkflowId,
  NIGHTSHIFT_AGENT_OPTIMIZE_WORKFLOW_ID,
  NIGHTSHIFT_BOUND_AGENT_OPTIMIZE_WORKFLOW_ID,
} from '@kbn/workflows/managed';
import { getEmitterWorkflowExecutionIdFromRequest } from '@kbn/workflows-extensions/server';
import { MAX_KEYWORD_LENGTH, NIGHTSHIFT_INVESTIGATION_AGENT_ID } from '../../common';
import { investigationRoundInputsSchema } from '../../common/workflows/steps/investigation_round';
import { toolCallsSchema, toolResultsSchema } from '../../common/workflows/steps/tool_calls_schema';
import {
  trackInvestigationAlertOutcome,
  type TrackOutcome,
} from '../alert_outcomes/track_investigation';
import type { InvestigationToolCall } from '../decision_trees/accessed_trees';
import { withToolResults } from '../investigation_round';
import { withTimeout } from '../step_definitions/with_timeout';
import { createNightshiftInvestigationsServerRoute } from './create_server_route';

/** Bounds extraction and verification so this branch never holds up the optimize parallel step. */
const TRACK_TIMEOUT_MS = 30_000;
const TRACK_TIMEOUT_MESSAGE = `Alert outcome tracking timed out after ${TRACK_TIMEOUT_MS}ms`;

const optimizeInputsSchema = lazySchema(() =>
  z.object({
    prompt: investigationRoundInputsSchema.prompt.optional(),
    conversation_id: z.string().max(1024).optional(),
    round_id: z.string().max(1024).optional(),
    agent_id: z.string().max(1024).optional(),
    connector_id: z.string().max(MAX_KEYWORD_LENGTH).optional(),
    round_connector_id: z.string().max(MAX_KEYWORD_LENGTH).optional(),
    tool_calls: toolCallsSchema,
    tool_results: toolResultsSchema,
    replay: z.boolean().optional(),
  })
);

const getDirectParentWorkflowId = (
  context: Record<string, unknown> | undefined
): string | undefined => {
  if (!context || typeof context !== 'object') return undefined;
  if (typeof context.parentWorkflowId === 'string' && context.parentWorkflowId.length > 0) {
    return context.parentWorkflowId;
  }
  const chain = context.executionChain;
  if (Array.isArray(chain) && chain.length > 0) {
    const last = chain[chain.length - 1];
    if (
      last &&
      typeof last === 'object' &&
      typeof (last as { workflowId?: unknown }).workflowId === 'string'
    ) {
      return (last as { workflowId: string }).workflowId;
    }
  }
  return undefined;
};

/**
 * Only an in-flight, non-test run of the managed `agent_optimize` workflow started by Agent
 * Builder's post-execution hook (either directly or through the space's bound hook entry point)
 * may record alert tracking state.
 */
export const isAuthorizedTrackExecution = (
  execution: Pick<
    WorkflowExecutionDto,
    'workflowId' | 'spaceId' | 'status' | 'triggeredBy' | 'isTestRun' | 'context'
  >
): boolean => {
  if (execution.isTestRun) return false;
  if (TerminalExecutionStatuses.includes(execution.status)) return false;
  if (execution.workflowId !== NIGHTSHIFT_AGENT_OPTIMIZE_WORKFLOW_ID) return false;
  if (execution.triggeredBy === AGENT_BUILDER_HOOK_TRIGGER_SOURCE) return true;
  if (execution.triggeredBy !== WORKFLOW_STEP_TRIGGER_SOURCE) return false;
  const boundHookId = getNightshiftBoundHookWorkflowId(
    NIGHTSHIFT_BOUND_AGENT_OPTIMIZE_WORKFLOW_ID,
    execution.spaceId
  );
  return getDirectParentWorkflowId(execution.context) === boundHookId;
};

export const trackAlertOutcomeRoute = createNightshiftInvestigationsServerRoute({
  endpoint: 'POST /internal/nightshift/alert_outcomes/_track',
  options: {
    access: 'internal',
    summary: 'Track the alert outcome of a completed investigation round',
    description:
      'Called by the managed agent_optimize workflow to identify and verify the external alert ' +
      'behind a completed first round so its recovery can later trigger a follow-up. All round ' +
      'inputs are read from the verified in-flight workflow execution document. Never fails the ' +
      'workflow: every problem becomes a skip_reason.',
  },
  security: {
    authz: {
      requiredPrivileges: ['agentBuilder:write'],
    },
  },
  params: lazySchema(() =>
    z.object({
      body: z
        .object({
          execution_id: z.string().min(1).max(MAX_KEYWORD_LENGTH).optional(),
        })
        .nullish(),
    })
  ),
  handler: async ({
    request,
    params,
    logger,
    getSpaceId,
    getWorkflowsManagement,
    getAlertOutcomeServices,
  }): Promise<TrackOutcome> => {
    try {
      const services = getAlertOutcomeServices();
      if (!services.isEnabled()) return { skip_reason: 'disabled' };

      const headerExecutionId = request.isInternalApiRequest
        ? getEmitterWorkflowExecutionIdFromRequest(request)
        : undefined;
      if (!headerExecutionId) return { skip_reason: 'unauthorized' };
      if (params?.body?.execution_id && params.body.execution_id !== headerExecutionId) {
        return { skip_reason: 'unauthorized' };
      }

      const workflowsManagement = getWorkflowsManagement();
      if (!workflowsManagement) return { skip_reason: 'failed' };

      const spaceId = getSpaceId(request);
      const execution = await workflowsManagement.management.getWorkflowExecution(
        headerExecutionId,
        spaceId,
        { includeInput: true, includeOutput: false, omitStepExecutions: true, request }
      );
      if (!execution) return { skip_reason: 'unauthorized' };
      if (execution.isTestRun) return { skip_reason: 'disabled' };
      if (!isAuthorizedTrackExecution(execution)) return { skip_reason: 'unauthorized' };

      const rawInputs =
        execution.context && typeof execution.context === 'object'
          ? (execution.context as { inputs?: unknown }).inputs
          : undefined;
      const input = optimizeInputsSchema.parse(rawInputs ?? {});
      if (input.replay === true) return { skip_reason: 'replay' };
      if (input.agent_id?.trim() !== NIGHTSHIFT_INVESTIGATION_AGENT_ID) {
        return { skip_reason: 'unsupported_agent' };
      }
      if (!input.conversation_id || !input.round_id) {
        return { skip_reason: 'no_round' };
      }

      const deps = await services.getTrackDeps(request, {
        investigationId: input.conversation_id,
        connectorId: input.connector_id || undefined,
        roundConnectorId: input.round_connector_id || undefined,
      });
      const toolCalls =
        input.tool_calls !== undefined
          ? withToolResults(input.tool_calls as InvestigationToolCall[], input.tool_results ?? [])
          : undefined;

      return await withTimeout(
        (signal) =>
          trackInvestigationAlertOutcome(deps, {
            spaceId: execution.spaceId,
            investigationId: input.conversation_id!,
            roundId: input.round_id!,
            prompt: input.prompt,
            toolCalls,
            executionStartedAt: execution.startedAt || new Date().toISOString(),
            abortSignal: signal,
          }),
        TRACK_TIMEOUT_MS,
        TRACK_TIMEOUT_MESSAGE
      );
    } catch (error) {
      logger.warn(
        `Could not track the alert outcome: ${
          error instanceof Error ? error.message : String(error)
        }`
      );
      return { skip_reason: 'failed' };
    }
  },
});
