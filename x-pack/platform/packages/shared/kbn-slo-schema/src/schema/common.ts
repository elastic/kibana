/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z, lazySchema } from '@kbn/zod';

import { ALL_VALUE, SLO_STATUS } from '../constants';
import { MAX_DATE_STRING_LENGTH, MAX_KEYWORD_LENGTH } from './limits';

const allOrAnyString = z.union([z.literal(ALL_VALUE), z.string()]);

const allOrAnyStringOrArray = z.union([allOrAnyString, z.array(allOrAnyString)]);

/**
 * Codec between a wire-form date string and a `Date` instance.
 *
 * Decoding accepts any string `new Date()` can parse, not only strict
 * ISO 8601. Encoding always produces the ISO string form.
 */
const dateType = lazySchema(() =>
  z.codec(
    z
      .string()
      .max(MAX_DATE_STRING_LENGTH)
      .meta({ format: 'date-time' })
      .describe('A date string, for example 2023-01-12T10:03:19.000Z'),
    z.instanceof(Date),
    {
      decode: (value, payload) => {
        const decoded = new Date(value);
        if (isNaN(decoded.getTime())) {
          payload.issues.push({
            code: 'custom',
            message: `Invalid date: ${value}`,
            input: value,
          });
          return z.NEVER;
        }
        return decoded;
      },
      encode: (date) => date.toISOString(),
    }
  )
);

const errorBudgetSchema = lazySchema(() =>
  z
    .object({
      initial: z.number().describe('The initial error budget, as 1 - objective'),
      consumed: z
        .number()
        .describe('The error budget consummed, as a percentage of the initial value.'),
      remaining: z
        .number()
        .describe('The error budget remaining, as a percentage of the initial value.'),
      isEstimated: z
        .boolean()
        .describe(
          'Only for SLO defined with occurrences budgeting method and calendar aligned time window.'
        ),
    })
    .meta({ id: 'SLOErrorBudget', additionalProperties: true })
);

const statusSchema = lazySchema(() =>
  z.enum(SLO_STATUS).meta({
    id: 'SLOSummaryStatus',
    description:
      'The SLO status. `HEALTHY`: The SLI meets or exceeds the target. `DEGRADING`: The SLI is below the target, but some error budget remains. `VIOLATED`: The SLI is below the target, and the error budget is used up. `NO_DATA`: The source has no events in the time window.',
  })
);

const summarySchema = lazySchema(() =>
  z
    .object({
      status: statusSchema,
      sliValue: z
        .number()
        .describe(
          'The SLI value over the time window, as a ratio from 0 to 1. The value is -1 when the source has no events in the time window.'
        ),
      errorBudget: errorBudgetSchema,
      fiveMinuteBurnRate: z
        .number()
        .describe(
          'The burn rate over the last 5 minutes. A burn rate of 1 uses up the error budget exactly at the end of the SLO time window. The value is 0 when the source has no events in that period.'
        ),
      oneHourBurnRate: z
        .number()
        .describe(
          'The burn rate over the last hour. A burn rate of 1 uses up the error budget exactly at the end of the SLO time window. The value is 0 when the source has no events in that period.'
        ),
      oneDayBurnRate: z
        .number()
        .describe(
          'The burn rate over the last day. A burn rate of 1 uses up the error budget exactly at the end of the SLO time window. The value is 0 when the source has no events in that period.'
        ),
      summaryUpdatedAt: z.string().meta({ format: 'date-time' }).nullable().optional(),
    })
    .meta({ id: 'SLOSummary', description: 'The SLO computed data', additionalProperties: true })
);

const groupingsSchema = lazySchema(() =>
  z.record(
    z.string().max(MAX_KEYWORD_LENGTH),
    z.union([z.string().max(MAX_KEYWORD_LENGTH), z.number()])
  )
);

const metaSchema = lazySchema(() =>
  z
    .object({
      synthetics: z
        .object({
          monitorId: z.string(),
          locationId: z.string(),
          configId: z.string(),
        })
        .meta({ additionalProperties: true })
        .optional(),
    })
    .meta({ additionalProperties: true })
);

const remoteSchema = lazySchema(() =>
  z
    .object({
      remoteName: z.string(),
      kibanaUrl: z.string(),
    })
    .meta({ additionalProperties: true })
);

const groupSummarySchema = z.object({
  total: z.number(),
  worst: z.object({
    sliValue: z.number(),
    status: z.string(),
    slo: z.object({
      id: z.string(),
      instanceId: z.string(),
      name: z.string(),
      groupings: z.record(z.string(), z.unknown()).optional(),
    }),
  }),
  violated: z.number(),
  healthy: z.number(),
  degrading: z.number(),
  noData: z.number(),
});

const dateRangeSchema = z.object({
  from: dateType,
  to: dateType,
});

export {
  allOrAnyString,
  allOrAnyStringOrArray,
  dateRangeSchema,
  dateType,
  errorBudgetSchema,
  groupingsSchema,
  statusSchema,
  summarySchema,
  metaSchema,
  groupSummarySchema,
  remoteSchema,
};

export type SLOStatus = z.output<typeof statusSchema>;
