/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import { z, lazySchema } from '@kbn/zod';

import { dateType } from '../../schema/common';
import {
  SLI_INDEX_ROUNDINGS,
  sliIndexRoundingSchema,
  sliRetentionSchema,
} from '../../schema/global_settings';

const putSLOGlobalSettingsParamsSchema = lazySchema(() =>
  z.object({
    body: z
      .object({
        sliRetention: sliRetentionSchema
          .describe('The SLI retention settings. The request replaces the whole block.')
          .optional(),
        sliIndexRounding: sliIndexRoundingSchema
          .describe(
            'The SLI index rounding settings. The request replaces the whole block. A change applies from the next UTC day (or the day after, when saved in the last 5 minutes before UTC midnight), or from the start of the pending schedule segment when it starts at least 5 minutes later.'
          )
          .optional(),
      })
      .refine(
        ({ sliRetention, sliIndexRounding }) =>
          sliRetention !== undefined || sliIndexRounding !== undefined,
        { message: 'At least one settings block is required' }
      ),
  })
);

const effectiveSliRetentionSchema = lazySchema(() =>
  z
    .object({
      enabled: z.boolean().describe('Indicates if SLI retention is enabled'),
      periodDays: z.number().int().min(1).describe('The number of days of SLI data to keep'),
      source: z
        .enum(['default', 'settings', 'config'])
        .describe(
          'Where the resolved value comes from: `default` is the built-in value, `settings` is the saved value, and `config` is the `xpack.slo.sliRetention` setting in `kibana.yml`'
        ),
    })
    .meta({ id: 'SLOEffectiveSliRetention', additionalProperties: true })
);

// Shape only, like the stored settings: a value saved under older bounds must still be returned.
const sloGlobalSettingsResponseSchema = lazySchema(() =>
  z
    .object({
      sliRetention: sliRetentionSchema
        .extend({
          periodDays: z
            .number()
            .int()
            .min(1)
            .describe('The number of days of SLI data kept when SLI retention is enabled'),
          updatedAt: dateType
            .describe('When the SLI retention was last saved, or null when it was never saved')
            .nullable(),
          effective: effectiveSliRetentionSchema.describe(
            'The SLI retention policy resolved from the saved value and kibana.yml, which can differ from the saved value'
          ),
        })
        .meta({
          description:
            '`enabled` and `periodDays` hold the saved values, or the defaults when nothing was saved.',
          additionalProperties: true,
        }),
      sliIndexRounding: sliIndexRoundingSchema
        .extend({
          source: z
            .enum(['default', 'settings'])
            .describe(
              'Where the rounding comes from: `default` is the value Elastic chooses when nothing is saved, and `settings` is the saved value'
            ),
          updatedAt: dateType
            .describe('When the SLI index rounding was last saved, or null when it was never saved')
            .nullable(),
          schedule: z
            .array(
              z.object({
                from: dateType
                  .describe(
                    'The first @timestamp routed with this rounding, or null for the first segment'
                  )
                  .nullable(),
                rounding: z
                  .enum(['legacy', ...SLI_INDEX_ROUNDINGS])
                  .describe(
                    'The period covered by each dated SLI index. `legacy` keeps the rounding each SLO resources version used before the schedule: monthly before 3.6, daily for 3.6, monthly after.'
                  ),
              })
            )
            .describe(
              'The rounding schedule applied to the SLI data of every SLO, oldest segment first, or null when it was not created yet. A segment in effect never changes: a saved rounding applies from the next UTC day (or the day after, when saved in the last 5 minutes before UTC midnight), or replaces the rounding of a pending segment that starts at least 5 minutes later.'
            )
            .nullable(),
        })
        .meta({
          description: '`rounding` holds the saved value, or the default when nothing was saved.',
          additionalProperties: true,
        }),
    })
    .meta({
      id: 'SLOGlobalSettingsResponse',
      description:
        'The saved global SLO settings, the date they were last saved, and the resolved settings',
      additionalProperties: true,
    })
);

const getSLOGlobalSettingsResponseSchema = sloGlobalSettingsResponseSchema;
const putSLOGlobalSettingsResponseSchema = sloGlobalSettingsResponseSchema;

type PutSLOGlobalSettingsParams = z.output<typeof putSLOGlobalSettingsParamsSchema.shape.body>;
type GetSLOGlobalSettingsResponse = z.input<typeof sloGlobalSettingsResponseSchema>;
type PutSLOGlobalSettingsResponse = z.input<typeof sloGlobalSettingsResponseSchema>;

export {
  getSLOGlobalSettingsResponseSchema,
  putSLOGlobalSettingsParamsSchema,
  putSLOGlobalSettingsResponseSchema,
};
export type {
  GetSLOGlobalSettingsResponse,
  PutSLOGlobalSettingsParams,
  PutSLOGlobalSettingsResponse,
};
