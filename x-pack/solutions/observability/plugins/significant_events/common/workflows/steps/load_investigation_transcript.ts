/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import { StepCategory } from '@kbn/workflows';
import type { CommonStepDefinition } from '@kbn/workflows-extensions/common';
import { lazySchema, z } from '@kbn/zod/v4';

/**
 * Fits an `ai.agent` message (`CHAT_MESSAGE_MAX_LENGTH` is 100_000) and a workflow
 * execution document. The Opus review spends the rest of its 1M window on tool
 * results and reasoning.
 */
export const TRANSCRIPT_CHAR_BUDGET = 90_000;

export const loadInvestigationTranscriptInputSchema = lazySchema(() =>
  z.object({
    investigation_id: z
      .string()
      .min(1)
      .max(256)
      .describe('Investigation id. This is the Agent Builder conversation id.'),
    round_id: z
      .string()
      .min(1)
      .max(256)
      .describe('Id of the round to compact. Earlier rounds are left out.'),
  })
);

export const loadInvestigationTranscriptOutputSchema = lazySchema(() =>
  z.object({
    transcript: z.string().max(TRANSCRIPT_CHAR_BUDGET),
    compacted: z.boolean().describe('True when an LLM brief replaced the structural transcript.'),
  })
);

export const loadInvestigationTranscriptStepCommonDefinition: CommonStepDefinition<
  typeof loadInvestigationTranscriptInputSchema,
  typeof loadInvestigationTranscriptOutputSchema
> = {
  id: 'significantEvents.loadInvestigationTranscript',
  label: i18n.translate('xpack.significantEvents.workflows.loadInvestigationTranscriptStepLabel', {
    defaultMessage: 'Load investigation transcript',
  }),
  category: StepCategory.Ai,
  description: i18n.translate(
    'xpack.significantEvents.workflows.loadInvestigationTranscriptStepDescription',
    {
      defaultMessage:
        'Loads one completed round of an investigation and compacts it for detections learning.',
    }
  ),
  exposure: 'internal',
  inputSchema: loadInvestigationTranscriptInputSchema,
  outputSchema: loadInvestigationTranscriptOutputSchema,
};
