/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isNegligibleChange, type ChangeUnit } from './negligible_change';

/** Which direction of change is an improvement; traffic is neither. */
export type BetterWhen = 'lower' | 'higher' | 'neutral';

/** `neutral` is a change that is neither better nor worse, such as traffic; `unknown` lacks a value. */
export type ChangeVerdict = 'better' | 'worse' | 'unchanged' | 'neutral' | 'unknown';

/**
 * Whether `value` is better or worse than `previous`, `unchanged` when the change is noise by the
 * Overview's cutoffs, so that the Overview, the scorecard and the versions comparison call the
 * same change unchanged.
 */
export const getDirection = (
  betterWhen: BetterWhen,
  value: number | null,
  previous: number | null,
  changeUnit: ChangeUnit
): ChangeVerdict => {
  if (value === null || previous === null) {
    return 'unknown';
  }
  if (isNegligibleChange(value, previous, changeUnit)) {
    return 'unchanged';
  }
  if (betterWhen === 'neutral') {
    return 'neutral';
  }
  return value > previous === (betterWhen === 'higher') ? 'better' : 'worse';
};
