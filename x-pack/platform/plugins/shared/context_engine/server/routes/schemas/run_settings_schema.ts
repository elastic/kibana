/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { schema } from '@kbn/config-schema';
import { MAINTENANCE_MODES, MAX_DREAMING_INTERVAL_LENGTH } from '../../../common/dreaming';
import { BUDGET_TIERS } from '../../../common/run_settings_model';

const intervalSchema = schema.string({ minLength: 2, maxLength: MAX_DREAMING_INTERVAL_LENGTH });

const tierSchema = schema.oneOf(
  BUDGET_TIERS.map((tier) => schema.literal(tier)) as [
    ReturnType<typeof schema.literal<'light'>>,
    ReturnType<typeof schema.literal<'normal'>>,
    ReturnType<typeof schema.literal<'heavy'>>,
  ]
);

export const putRunSettingsQuerySchema = schema.object({
  dry_run: schema.maybe(
    schema.boolean({
      meta: {
        description:
          'Returns the settings the budget would overwrite, and changes nothing. Needs a tier as `budget`.',
      },
    })
  ),
});

export const putRunSettingsBodySchema = schema.object(
  {
    budget_only: schema.maybe(schema.boolean()),
    budget: schema.maybe(schema.oneOf([tierSchema, schema.literal('custom')])),
    based_on: schema.maybe(tierSchema),
    knobs: schema.maybe(
      schema.object({
        dreaming: schema.maybe(schema.boolean()),
        learn_every: schema.maybe(intervalSchema),
        link_relationships: schema.maybe(schema.boolean()),
        tidy_up: schema.maybe(
          schema.object({
            enabled: schema.maybe(schema.boolean()),
            every: schema.maybe(intervalSchema),
            mode: schema.maybe(
              schema.oneOf(
                MAINTENANCE_MODES.map((mode) => schema.literal(mode)) as [
                  ReturnType<typeof schema.literal<'report'>>,
                  ReturnType<typeof schema.literal<'apply'>>,
                ]
              )
            ),
          })
        ),
        analyze_feedback_every: schema.maybe(intervalSchema),
      })
    ),
  },
  { meta: { description: 'The budget and settings to write. A tier writes its preset.' } }
);

export const runSettingsWorkflowParamsSchema = schema.object({
  aiIndexId: schema.string({ minLength: 1, maxLength: 256 }),
  workflowId: schema.string({ minLength: 1, maxLength: 1024 }),
});

export const putRunSettingsWorkflowBodySchema = schema.object({
  interval: intervalSchema,
});

const looseObject = () => schema.object({}, { unknowns: 'allow' });

export const runSettingsResponseSchema = () => looseObject();
