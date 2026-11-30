/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import type { TypeOf } from '@kbn/config-schema';
import type { Schedule as RuleSchedule } from '@kbn/response-ops-scheduling-types';

import type { rawRuleActionSchema, rawRuleAlertsFilterSchema } from './v3';

import type { rawRuleMonitoringSchema } from './v11';
import type { rawRuleSnoozedInstanceSchema } from './v14';
import type { rawRuleExecutionStatusSchema, rawRuleLastRunSchema } from './v17';
import type { rawRuleSchema } from './v18';

type Mutable<T> = { -readonly [P in keyof T]: T[P] extends object ? Mutable<T[P]> : T[P] };

export type RawRuleAction = Mutable<TypeOf<typeof rawRuleActionSchema>>;
export type RawRuleExecutionStatus = Mutable<TypeOf<typeof rawRuleExecutionStatusSchema>>;
export type RawRuleAlertsFilter = Mutable<TypeOf<typeof rawRuleAlertsFilterSchema>>;
export type RawRuleLastRun = Mutable<TypeOf<typeof rawRuleLastRunSchema>>;
export type RawRuleMonitoring = Mutable<TypeOf<typeof rawRuleMonitoringSchema>>;
export type RawRuleSnoozedInstance = Mutable<TypeOf<typeof rawRuleSnoozedInstanceSchema>>;
// The schedule is validated by the config-schema above, but exposed as the scheduling-types
// union. config-schema turns the mutually exclusive rrule fields into required `never`
// properties, which no caller can write without a cast.
export type RawRule = Omit<Mutable<TypeOf<typeof rawRuleSchema>>, 'schedule'> & {
  schedule: RuleSchedule;
};
