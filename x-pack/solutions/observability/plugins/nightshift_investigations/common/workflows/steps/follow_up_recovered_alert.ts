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

const MAX_ALERT_FIELD_LENGTH = 500;

export const followUpRecoveredAlertStepInputSchema = lazySchema(() =>
  z.object({
    alert_uuid: z.string().min(1).max(MAX_ALERT_FIELD_LENGTH).describe('The recovered alert UUID'),
    alert_id: z.string().min(1).max(MAX_ALERT_FIELD_LENGTH).describe('The alert instance ID'),
    alert_start: z
      .string()
      .max(100)
      .nullable()
      .optional()
      .describe('When the alert first became active'),
    recovered_at: z
      .string()
      .max(100)
      .optional()
      .describe('When the recovery event was dispatched to workflows'),
    rule_id: z.string().max(MAX_ALERT_FIELD_LENGTH).nullish(),
    rule_name: z.string().max(MAX_ALERT_FIELD_LENGTH).nullish(),
    rule_type_id: z.string().max(MAX_ALERT_FIELD_LENGTH).nullish(),
    rule_tags: z.array(z.string().max(MAX_ALERT_FIELD_LENGTH)).max(50).nullish(),
  })
);

export const followUpRecoveredAlertStepOutputSchema = lazySchema(() =>
  z.object({
    investigation_id: z
      .string()
      .optional()
      .describe('The investigation the recovery round was requested on'),
    execution_id: z
      .string()
      .optional()
      .describe(
        'The investigation workflow execution of the recovery round, which records whether it ran'
      ),
    skip_reason: z
      .literal('no_open_investigation')
      .optional()
      .describe('Why no recovery round was queued'),
  })
);

export const followUpRecoveredAlertStepCommonDefinition: CommonStepDefinition<
  typeof followUpRecoveredAlertStepInputSchema,
  typeof followUpRecoveredAlertStepOutputSchema
> = {
  id: 'nightshift.followUpRecoveredAlert',
  label: i18n.translate('xpack.nightshiftInvestigations.steps.followUpRecoveredAlert.label', {
    defaultMessage: 'Follow Up on a Recovered Alert',
  }),
  category: StepCategory.Ai,
  description: i18n.translate(
    'xpack.nightshiftInvestigations.steps.followUpRecoveredAlert.description',
    {
      defaultMessage:
        'When an open investigation holds the recovered alert, runs a round on it that checks whether the recovery confirms or refutes its root cause. Never starts an investigation. Returns investigation_id and the execution_id of the round, or skip_reason when no open investigation holds the alert.',
    }
  ),
  inputSchema: followUpRecoveredAlertStepInputSchema,
  outputSchema: followUpRecoveredAlertStepOutputSchema,
};
