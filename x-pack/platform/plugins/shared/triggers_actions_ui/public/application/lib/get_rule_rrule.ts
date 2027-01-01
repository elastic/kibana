/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import type { Rule } from '../../types';

export interface RuleRrule {
  expression: string;
  start?: string;
  timezone: string;
}

/**
 * Returns the rrule of a rule scheduled by rrule. These rules are only created with the rules
 * client, the APIs return their rrule but don't let users set it, so the UI shows it read only.
 */
export const getRuleRrule = (schedule: Rule['schedule']): RuleRrule | undefined => {
  // The rule type only has the interval schedule, since the UI can't set an rrule
  const { rrule } = schedule as { rrule?: RuleRrule };
  return rrule;
};

/**
 * Returns a short description of a rule schedule rrule, i.e. `FREQ=DAILY;BYHOUR=9 (Europe/Rome)`.
 */
export const formatRuleRrule = ({ expression, timezone }: RuleRrule) =>
  `${expression} (${timezone})`;
