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

export const SyncRuleSearchIndexStepTypeId = 'security.syncInstalledRuleSearch';

const inputSchema = lazySchema(() => z.object({}));
const outputSchema = lazySchema(() =>
  z.object({
    mode: z.enum(['rules', 'full']),
    written: z.number(),
    timestampOnly: z.number(),
    deleted: z.number(),
    unchanged: z.number(),
  })
);

/**
 * Syncs the AI search index of the space. A run that the rules changed event started syncs the
 * rules of the event. Any other run compares all rules of the space with the index.
 */
export const syncRuleSearchIndexStepDefinition: CommonStepDefinition<
  typeof inputSchema,
  typeof outputSchema
> = {
  id: SyncRuleSearchIndexStepTypeId,
  label: i18n.translate('xpack.securitySolution.workflows.steps.syncInstalledRuleSearch.label', {
    defaultMessage: 'Sync the AI search index of detection rules',
  }),
  description: i18n.translate(
    'xpack.securitySolution.workflows.steps.syncInstalledRuleSearch.description',
    {
      defaultMessage:
        'Writes, updates, and deletes the AI search documents of the detection rules in this space.',
    }
  ),
  category: StepCategory.KibanaSecurity,
  exposure: 'managed_only',
  inputSchema,
  outputSchema,
};
