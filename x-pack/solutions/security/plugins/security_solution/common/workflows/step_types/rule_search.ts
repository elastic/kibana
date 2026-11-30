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

const inputSchema = lazySchema(() => z.object({}));
const outputSchema = lazySchema(() =>
  z.object({
    checked: z.number(),
    indexed: z.number(),
    deleted: z.number(),
  })
);

export const ruleSearchStepDefinition: CommonStepDefinition<
  typeof inputSchema,
  typeof outputSchema
> = {
  id: 'security.syncInstalledRuleSearch',
  label: i18n.translate('xpack.securitySolution.workflows.steps.syncInstalledRuleSearch.label', {
    defaultMessage: 'Index installed detection rules',
  }),
  description: i18n.translate(
    'xpack.securitySolution.workflows.steps.syncInstalledRuleSearch.description',
    { defaultMessage: 'Updates the search index for installed detection rules in this space.' }
  ),
  category: StepCategory.KibanaSecurity,
  exposure: 'managed_only',
  inputSchema,
  outputSchema,
};
