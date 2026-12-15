/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { parseDuration } from './parse_duration';
import { DEFAULT_RULE_INTERVAL } from '../constants';
import type { MinimumScheduleInterval, RuleTypeWithDescription } from '../common/types';
import type { RuleFormData } from '../types';

const getInitialInterval = (interval: string) => {
  if (parseDuration(interval) > parseDuration(DEFAULT_RULE_INTERVAL)) {
    return interval;
  }
  return DEFAULT_RULE_INTERVAL;
};

// Start from the rule type default, but never below the minimum (enforced or not),
// otherwise a new form would show the minimum interval warning right away.
const getRuleTypeDefaultInterval = (
  defaultInterval: string,
  minimumScheduleInterval?: MinimumScheduleInterval
) => {
  if (
    minimumScheduleInterval?.value &&
    parseDuration(defaultInterval) < parseDuration(minimumScheduleInterval.value)
  ) {
    return minimumScheduleInterval.value;
  }
  return defaultInterval;
};

export const getInitialSchedule = ({
  ruleType,
  minimumScheduleInterval,
  initialSchedule,
}: {
  ruleType: RuleTypeWithDescription;
  minimumScheduleInterval?: MinimumScheduleInterval;
  initialSchedule?: RuleFormData['schedule'];
}): RuleFormData['schedule'] => {
  if (initialSchedule) {
    return initialSchedule;
  }

  if (ruleType.defaultScheduleInterval) {
    return {
      interval: getRuleTypeDefaultInterval(
        ruleType.defaultScheduleInterval,
        minimumScheduleInterval
      ),
    };
  }

  if (minimumScheduleInterval?.value) {
    return { interval: getInitialInterval(minimumScheduleInterval.value) };
  }

  return { interval: DEFAULT_RULE_INTERVAL };
};
