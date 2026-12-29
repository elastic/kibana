/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import moment from 'moment';
import { isIntervalSchedule, isRruleSchedule } from '@kbn/response-ops-scheduling-types';
import {
  calculateNextRunAtFromSchedule,
  getFirstRunAtFromSchedule,
} from '@kbn/task-manager-plugin/server';
import type { RuleSchedule } from '../../common';
import { parseDuration } from '../../common';

// Task Manager's default poll interval (MGET_DEFAULT_POLL_INTERVAL). Runs at least this late
// count from when they started instead of when they were due.
const TASK_MANAGER_DEFAULT_POLL_INTERVAL_MS = 500;

/**
 * Returns the next run time for a rule as an ISO 8601 string. Interval schedules add the
 * interval to the start date, rrule schedules follow Task Manager.
 */
export const getNextRuleRun = ({
  startDate = null,
  runAt = null,
  schedule,
}: {
  startDate?: Date | null;
  // When the run was scheduled for, rrule schedules count from it like Task Manager does
  runAt?: Date | null;
  schedule: RuleSchedule;
}): string => {
  if (isIntervalSchedule(schedule)) {
    return moment(startDate || new Date())
      .add(parseDuration(schedule.interval), 'ms')
      .toISOString();
  }

  if (isRruleSchedule(schedule)) {
    // Use the same logic as Task Manager so nextRun matches when the task really runs:
    // the first run when the rule is enabled, then the next one after each run.
    if (!startDate) {
      return getFirstRunAtFromSchedule(schedule).toISOString();
    }

    // Like Task Manager, count from runAt unless the run started late, and always skip runAt,
    // so an early run doesn't pick the occurrence it just ran. Task Manager can raise its poll
    // interval under load, which we can't see here, so very slow clusters may still differ.
    const isOnTime =
      runAt && startDate.getTime() - runAt.getTime() < TASK_MANAGER_DEFAULT_POLL_INTERVAL_MS;
    const nextRun = new Date(
      calculateNextRunAtFromSchedule({
        schedule,
        startDate: isOnTime ? runAt : startDate,
        previousRunAt: runAt ?? undefined,
      })
    );

    return nextRun.toISOString();
  }

  throw new Error('Schedule is neither an interval nor an rrule, unable to calculate next run');
};
