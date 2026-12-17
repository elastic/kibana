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
            'The SLI index rounding settings. The request replaces the whole block. A change applies from the next UTC day. If the schedule has a segment that starts in the future, the change applies from the start of that segment instead.'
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
                    'The first `@timestamp` routed with this rounding, or null for the first segment, which covers all SLI data before the next segment'
                  )
                  .nullable(),
                rounding: z
                  .enum(['legacy', ...SLI_INDEX_ROUNDINGS])
                  .describe(
                    'The period covered by each dated SLI index. `legacy` keeps the rounding that existing SLI indices already use, based on the version in their name: daily for `.slo-observability.sli-v3.6.*` and monthly for the others.'
                  ),
              })
            )
            .describe(
              'The rounding schedule that routes the SLI data of every SLO, oldest segment first, or null when Kibana has not created it yet. Each segment applies from its `from` date until the next segment starts, and a segment already in effect never changes. A saved rounding applies from the next UTC day, or replaces the rounding of the segment that starts in the future when there is one.'
            )
            .nullable(),
        })
        .meta({
          description:
            '`rounding` holds the saved value, or the default when nothing was saved. `schedule` shows the rounding that SLI data uses over time.',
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
