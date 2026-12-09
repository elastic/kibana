/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import { lazySchema, z } from '@kbn/zod/v4';
import { StepCategory } from '@kbn/workflows';
import type { CommonStepDefinition } from '@kbn/workflows-extensions/common';
import { MAX_KEYWORD_LENGTH } from '../..';
import { investigationRoundInputsSchema } from './investigation_round';
import { toolCallsSchema, toolResultsSchema } from './tool_calls_schema';

export const TrackAlertOutcomeStepId = 'nightshift.alertOutcomes.track' as const;

export const TRACK_SKIP_REASONS = [
  'disabled',
  'unauthorized',
  'unsupported_agent',
  'replay',
  'follow_up',
  'local_alert_subject',
  'already_tracked',
  'no_round',
  'model_unavailable',
  'failed',
] as const;
export type TrackSkipReason = (typeof TRACK_SKIP_REASONS)[number];

export const trackAlertOutcomeStepInputSchema = lazySchema(() =>
  z.object({
    prompt: investigationRoundInputsSchema.prompt
      .optional()
      .describe(
        i18n.translate('xpack.nightshiftInvestigations.steps.trackAlertOutcome.input.prompt', {
          defaultMessage: 'The message that started the completed round',
        })
      ),
    conversation_id: z
      .string()
      .max(1024)
      .optional()
      .describe(
        i18n.translate(
          'xpack.nightshiftInvestigations.steps.trackAlertOutcome.input.conversationId',
          {
            defaultMessage: 'The investigation conversation to track',
          }
        )
      ),
    round_id: z
      .string()
      .max(1024)
      .optional()
      .describe(
        i18n.translate('xpack.nightshiftInvestigations.steps.trackAlertOutcome.input.roundId', {
          defaultMessage: 'The completed conversation round',
        })
      ),
    agent_id: z
      .string()
      .max(1024)
      .optional()
      .describe(
        i18n.translate('xpack.nightshiftInvestigations.steps.trackAlertOutcome.input.agentId', {
          defaultMessage: 'Agent id that produced the round',
        })
      ),
    connector_id: z
      .string()
      .max(MAX_KEYWORD_LENGTH)
      .optional()
      .describe(
        i18n.translate('xpack.nightshiftInvestigations.steps.trackAlertOutcome.input.connectorId', {
          defaultMessage: 'Strict model override for extracting the alert identity',
        })
      ),
    round_connector_id: z
      .string()
      .max(MAX_KEYWORD_LENGTH)
      .optional()
      .describe(
        i18n.translate(
          'xpack.nightshiftInvestigations.steps.trackAlertOutcome.input.roundConnectorId',
          {
            defaultMessage: 'Inference connector the investigator used for the round',
          }
        )
      ),
    tool_calls: toolCallsSchema.describe(
      i18n.translate('xpack.nightshiftInvestigations.steps.trackAlertOutcome.input.toolCalls', {
        defaultMessage: 'Investigator tool calls from this round',
      })
    ),
    tool_results: toolResultsSchema.describe(
      i18n.translate('xpack.nightshiftInvestigations.steps.trackAlertOutcome.input.toolResults', {
        defaultMessage: 'Results of the investigator tool calls, keyed by tool_call_id',
      })
    ),
    replay: z
      .boolean()
      .optional()
      .describe(
        i18n.translate('xpack.nightshiftInvestigations.steps.trackAlertOutcome.input.replay', {
          defaultMessage: 'True when replaying a recorded evaluation transcript',
        })
      ),
  })
);

export const trackAlertOutcomeStepOutputSchema = lazySchema(() =>
  z.object({
    state: z
      .enum(['tracking', 'untrackable'])
      .optional()
      .describe(
        i18n.translate('xpack.nightshiftInvestigations.steps.trackAlertOutcome.output.state', {
          defaultMessage: 'The tracking record this run wrote',
        })
      ),
    reason: z
      .string()
      .optional()
      .describe(
        i18n.translate('xpack.nightshiftInvestigations.steps.trackAlertOutcome.output.reason', {
          defaultMessage: 'Why the alert is untrackable',
        })
      ),
    source: z
      .string()
      .optional()
      .describe(
        i18n.translate('xpack.nightshiftInvestigations.steps.trackAlertOutcome.output.source', {
          defaultMessage: 'The alert source the extractor detected',
        })
      ),
    skip_reason: z
      .enum(TRACK_SKIP_REASONS)
      .optional()
      .describe(
        i18n.translate('xpack.nightshiftInvestigations.steps.trackAlertOutcome.output.skipReason', {
          defaultMessage: 'Why nothing was recorded',
        })
      ),
  })
);

export const trackAlertOutcomeStepCommonDefinition: CommonStepDefinition<
  typeof trackAlertOutcomeStepInputSchema,
  typeof trackAlertOutcomeStepOutputSchema
> = {
  id: TrackAlertOutcomeStepId,
  label: i18n.translate('xpack.nightshiftInvestigations.steps.trackAlertOutcome.label', {
    defaultMessage: 'Track the Outcome of an External Alert',
  }),
  category: StepCategory.Ai,
  description: i18n.translate(
    'xpack.nightshiftInvestigations.steps.trackAlertOutcome.description',
    {
      defaultMessage:
        "Identifies the alert behind an investigation that did not start from an alert on this cluster, verifies it against the alert's source, and records it so its recovery queues a recovery round. Runs once per investigation and never fails the run.",
    }
  ),
  exposure: 'managed_only',
  inputSchema: trackAlertOutcomeStepInputSchema,
  outputSchema: trackAlertOutcomeStepOutputSchema,
};
