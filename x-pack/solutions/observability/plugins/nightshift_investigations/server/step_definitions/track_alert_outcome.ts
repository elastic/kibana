/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { AGENT_BUILDER_HOOK_TRIGGER_SOURCE, type StepContext } from '@kbn/workflows';
import {
  getNightshiftBoundHookWorkflowId,
  NIGHTSHIFT_AGENT_OPTIMIZE_WORKFLOW_ID,
  NIGHTSHIFT_BOUND_AGENT_OPTIMIZE_WORKFLOW_ID,
} from '@kbn/workflows/managed';
import { createServerStepDefinition } from '@kbn/workflows-extensions/server';
import { NIGHTSHIFT_INVESTIGATION_AGENT_ID } from '../../common';
import {
  trackAlertOutcomeStepCommonDefinition,
  trackAlertOutcomeStepInputSchema,
} from '../../common/workflows/steps/track_alert_outcome';
import type { AlertOutcomeServices } from '../alert_outcomes/deps';
import { trackInvestigationAlertOutcome } from '../alert_outcomes/track_investigation';
import type { InvestigationToolCall } from '../decision_trees/accessed_trees';
import { withToolResults } from '../investigation_round';
import { withTimeout } from './with_timeout';

/** Bounds extraction and verification so this branch never holds up the optimize parallel step. */
const TRACK_TIMEOUT_MS = 30_000;
const TRACK_TIMEOUT_MESSAGE = `Alert outcome tracking timed out after ${TRACK_TIMEOUT_MS}ms`;

/**
 * Only the managed `agent_optimize` workflow invoked via Agent Builder's post-execution hook (either
 * directly or through the space's bound hook entry point) may record alert tracking state.
 */
export const isAuthorizedTrackOrigin = ({
  workflow,
  execution,
  parent,
}: Pick<StepContext, 'workflow' | 'execution' | 'parent'>): boolean =>
  workflow.id === NIGHTSHIFT_AGENT_OPTIMIZE_WORKFLOW_ID &&
  (execution.triggeredBy === AGENT_BUILDER_HOOK_TRIGGER_SOURCE ||
    parent?.workflowId ===
      getNightshiftBoundHookWorkflowId(
        NIGHTSHIFT_BOUND_AGENT_OPTIMIZE_WORKFLOW_ID,
        workflow.spaceId
      ));

/**
 * Runs inside the post-round `agent_optimize` workflow after a completed investigator first round.
 * Never fails the workflow: every problem becomes a skip reason.
 */
export const trackAlertOutcomeStepDefinition = (getServices: () => AlertOutcomeServices) =>
  createServerStepDefinition({
    ...trackAlertOutcomeStepCommonDefinition,
    handler: async (context) => {
      const { workflow, execution, parent } = context.contextManager.getContext();
      if (execution.isTestRun) return { output: { skip_reason: 'disabled' as const } };
      try {
        const services = getServices();
        if (!services.isEnabled()) return { output: { skip_reason: 'disabled' as const } };
        if (!isAuthorizedTrackOrigin({ workflow, execution, parent })) {
          return { output: { skip_reason: 'unauthorized' as const } };
        }

        const input = trackAlertOutcomeStepInputSchema.parse(context.input);
        if (input.replay === true) return { output: { skip_reason: 'replay' as const } };
        if (input.agent_id?.trim() !== NIGHTSHIFT_INVESTIGATION_AGENT_ID) {
          return { output: { skip_reason: 'unsupported_agent' as const } };
        }
        if (!input.conversation_id || !input.round_id) {
          return { output: { skip_reason: 'no_round' as const } };
        }

        const deps = await services.getTrackDeps(context.contextManager.getFakeRequest(), {
          investigationId: input.conversation_id,
          connectorId: input.connector_id || undefined,
          roundConnectorId: input.round_connector_id || undefined,
        });
        const toolCalls =
          input.tool_calls !== undefined
            ? withToolResults(
                input.tool_calls as InvestigationToolCall[],
                input.tool_results ?? []
              )
            : undefined;
        const output = await withTimeout(
          (signal) =>
            trackInvestigationAlertOutcome(deps, {
              spaceId: workflow.spaceId,
              investigationId: input.conversation_id!,
              roundId: input.round_id!,
              prompt: input.prompt,
              toolCalls,
              executionStartedAt: execution.startedAt.toISOString(),
              abortSignal: signal,
            }),
          TRACK_TIMEOUT_MS,
          TRACK_TIMEOUT_MESSAGE,
          context.abortSignal
        );
        return { output };
      } catch (error) {
        context.logger.warn(
          `Could not track the alert outcome: ${
            error instanceof Error ? error.message : String(error)
          }`
        );
        return { output: { skip_reason: 'failed' as const } };
      }
    },
  });
