/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { StepCategory } from '@kbn/workflows';
import type { BaseStepDefinition } from '@kbn/workflows';
import { i18n } from '@kbn/i18n';
import { z, lazySchema } from '@kbn/zod/v4';

export const DraftDetectionRuleStepId = 'security.draftDetectionRule' as const;

export const draftDetectionRuleInputSchema = lazySchema(() =>
  z.object({
    user_query: z
      .string()
      .min(1)
      .max(10000)
      .describe('What the rule should detect, with the evidence for it'),
    context: z
      .string()
      .max(40000)
      .optional()
      .describe(
        'Background for writing the query, such as the data sources and query of a threat hunt. A hint only: the index is still picked from the data that exists'
      ),
    feature_id: z
      .string()
      .min(1)
      .max(100)
      .describe('Inference feature whose model drafts the rule'),
    plugin_id: z.string().max(100).optional().describe('Feature the token usage is recorded under'),
    aggregate_by: z
      .string()
      .max(100)
      .optional()
      .describe('Parent feature the token usage rolls up to'),
    combine_metadata: z
      .boolean()
      .default(false)
      .describe('Write the name, tags, MITRE mapping, severity and schedule in one model call'),
  })
);

const ruleSchema = lazySchema(() =>
  z.object({
    name: z.string(),
    description: z.string(),
    query: z.string(),
    language: z.literal('esql'),
    type: z.literal('esql'),
    interval: z.string(),
    from: z.string(),
    to: z.string(),
    severity: z.string(),
    risk_score: z.number(),
    threat: z.array(z.record(z.string(), z.unknown())),
    tags: z.array(z.string()),
  })
);

export type DraftedRule = z.infer<typeof ruleSchema>;

export const draftDetectionRuleOutputSchema = lazySchema(() =>
  z.object({
    rule: ruleSchema.describe(
      'The drafted rule. Name, description and query are empty when no rule was drafted'
    ),
    rejection_code: z
      .string()
      .describe('Why no rule could be drafted, such as NO_DATA. Empty when a rule was drafted'),
    reason: z.string().describe('Why no rule was drafted, in one sentence. Empty otherwise'),
    // Where the workflow engine reads a step's token usage.
    metadata: z.object({
      usage: z.object({
        connectorId: z.string().optional(),
        inputTokens: z.number(),
        outputTokens: z.number(),
        cachedTokens: z.number(),
        cacheWriteTokens: z.number(),
        llmCalls: z.number(),
      }),
    }),
  })
);

export const draftDetectionRuleStepCommonDefinition: BaseStepDefinition<
  typeof draftDetectionRuleInputSchema,
  typeof draftDetectionRuleOutputSchema
> = {
  id: DraftDetectionRuleStepId,
  label: i18n.translate('xpack.securitySolution.workflows.steps.draftDetectionRule.label', {
    defaultMessage: 'Draft Detection Rule',
  }),
  description: i18n.translate(
    'xpack.securitySolution.workflows.steps.draftDetectionRule.description',
    {
      defaultMessage:
        'Drafts an ES|QL detection rule from a description of what to detect, with the same rule creation logic as AI rule creation in chat.',
    }
  ),
  category: StepCategory.KibanaSecurity,
  inputSchema: draftDetectionRuleInputSchema,
  outputSchema: draftDetectionRuleOutputSchema,
  documentation: {
    details: i18n.translate(
      'xpack.securitySolution.workflows.steps.draftDetectionRule.documentation.details',
      {
        defaultMessage:
          'Picks an index, writes and validates the ES|QL query, then writes the name, description, tags, MITRE mapping, severity and schedule. Returns the rule without saving it, or the reason no rule fits, such as no matching data. Reports the tokens and model calls it used.',
      }
    ),
    examples: [
      `## Draft a rule for a detection gap
\`\`\`yaml
- name: draft
  type: security.draftDetectionRule
  with:
    user_query: "Detect fodhelper.exe started to bypass UAC on Windows hosts"
    feature_id: my_inference_feature
\`\`\``,
    ],
  },
};
