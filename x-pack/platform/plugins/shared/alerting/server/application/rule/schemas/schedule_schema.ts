/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { schema } from '@kbn/config-schema';
import { scheduleRruleSchemaV3 as scheduleRruleSchema } from '@kbn/task-manager-plugin/server';
import { validateDuration, validateRruleSchedule } from '../validation';

export { scheduleRruleSchema };

export const intervalScheduleSchema = schema.object({
  interval: schema.string(),
});

// A rule is scheduled either by interval or by rrule, never by both.
export const scheduleSchema = schema.oneOf([intervalScheduleSchema, scheduleRruleSchema]);

// Same as scheduleSchema, but checks the interval is a valid duration string and the rrule is one
// task manager can run. Used for the schedule callers pass in, not for the one read back from the
// saved object.
export const validatedScheduleSchema = schema.oneOf([
  schema.object({
    interval: schema.string({ validate: validateDuration }),
  }),
  schema.object(scheduleRruleSchema.getPropSchemas(), { validate: validateRruleSchedule }),
]);
