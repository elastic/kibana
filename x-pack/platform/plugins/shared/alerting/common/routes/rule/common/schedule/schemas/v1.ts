/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import { schema } from '@kbn/config-schema';
import {
  RRULE_EXPRESSION_DESCRIPTION,
  RRULE_START_DESCRIPTION,
  RRULE_TIMEZONE_DESCRIPTION,
} from '@kbn/response-ops-schedule-schema';

export const ruleScheduleResponseSchema = schema.oneOf(
  [
    schema.object({
      interval: schema.string({
        meta: { description: 'The interval is specified in seconds, minutes, hours, or days.' },
      }),
    }),
    schema.object({
      rrule: schema.object({
        expression: schema.string({ meta: { description: RRULE_EXPRESSION_DESCRIPTION } }),
        start: schema.maybe(schema.string({ meta: { description: RRULE_START_DESCRIPTION } })),
        timezone: schema.string({ meta: { description: RRULE_TIMEZONE_DESCRIPTION } }),
      }),
    }),
  ],
  {
    meta: {
      description:
        'The schedule, which specifies how frequently the rule conditions are checked. It has either an `interval` or an `rrule`.',
    },
  }
);
