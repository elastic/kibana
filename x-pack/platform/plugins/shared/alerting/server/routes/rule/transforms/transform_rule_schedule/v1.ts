/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import type { Schedule } from '@kbn/response-ops-scheduling-types';
import { isRruleSchedule } from '@kbn/response-ops-scheduling-types';
import { transformRruleToRruleExpressionV1 } from '@kbn/response-ops-schedule-schema';
import type { RuleScheduleResponseV1 } from '../../../../../common/routes/rule/common';

/**
 * Transforms a rules client schedule into its public API shape.
 */
export const transformRuleScheduleResponse = (schedule: Schedule): RuleScheduleResponseV1 =>
  isRruleSchedule(schedule)
    ? { rrule: transformRruleToRruleExpressionV1(schedule.rrule) }
    : { interval: schedule.interval };
