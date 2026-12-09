/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z, lazySchema } from '@kbn/zod/v4';
import { StepCategory } from '@kbn/workflows';
import type { CommonStepDefinition } from '@kbn/workflows-extensions/common';
import { i18n } from '@kbn/i18n';

export const SyncRuleSearchStepId = 'security.syncRuleSearch' as const;

export const syncRuleSearchInputSchema = lazySchema(() =>
  z.object({
    rebuild: z
      .boolean()
      .optional()
      .describe('Delete the documents of the space first, so the run embeds every rule again.'),
  })
);

export const syncRuleSearchOutputSchema = lazySchema(() =>
  z.object({
    rulesCompared: z.number().describe('The rules of the space that the run compared.'),
    documentsWritten: z.number().describe('Rules with a new text, written and embedded again.'),
    documentsTimeUpdated: z
      .number()
      .describe('Rules with a new update time and the same text, updated with no new embedding.'),
    documentsDeleted: z.number().describe('Documents of rules that are not in the space anymore.'),
    completed: z
      .boolean()
      .describe(
        'The run compared every rule. False when the run timed out or was cancelled first.'
      ),
  })
);

export const syncRuleSearchStepCommonDefinition: CommonStepDefinition<
  typeof syncRuleSearchInputSchema,
  typeof syncRuleSearchOutputSchema
> = {
  id: SyncRuleSearchStepId,
  label: i18n.translate('xpack.securitySolution.workflows.steps.syncRuleSearch.label', {
    defaultMessage: 'Sync AI search',
  }),
  description: i18n.translate('xpack.securitySolution.workflows.steps.syncRuleSearch.description', {
    defaultMessage:
      'Compares the detection rules of the space with the AI search index, and writes the changed, new and deleted rules.',
  }),
  category: StepCategory.KibanaSecurity,
  exposure: 'managed_only',
  inputSchema: syncRuleSearchInputSchema,
  outputSchema: syncRuleSearchOutputSchema,
};
