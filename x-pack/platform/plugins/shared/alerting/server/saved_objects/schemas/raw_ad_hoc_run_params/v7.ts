/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { schema } from '@kbn/config-schema';
import { scheduleRruleSchemaV3 } from '@kbn/task-manager-plugin/server';
import {
  rawAdHocRunParamsSchema as rawAdHocRunParamsSchemaV6,
  rawAdHocRunParamsRuleSchema as rawAdHocRunParamsRuleSchemaV6,
} from './v6';

// The snapshotted rule schedule can be an rrule, same as the rule saved object
export const rawAdHocRunParamsRuleSchema = rawAdHocRunParamsRuleSchemaV6.extends({
  schedule: schema.oneOf([
    schema.object({
      interval: schema.string(),
    }),
    scheduleRruleSchemaV3,
  ]),
});

export const rawAdHocRunParamsSchema = rawAdHocRunParamsSchemaV6.extends({
  rule: rawAdHocRunParamsRuleSchema,
});
