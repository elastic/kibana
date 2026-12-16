/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/core/server';
import type { Interval } from '@kbn/task-manager-plugin/server/lib/intervals';
import { throwUnrecoverableError } from '@kbn/task-manager-plugin/server';
import { isRruleSchedule } from '@kbn/response-ops-scheduling-types';
import { isOk, type Result } from '../../lib/result_type';
import type { RuleSchedule } from '../../../common';
import { isAlertSavedObjectNotFoundError, isEsUnavailableError } from '../../lib/is_alerting_error';
import { parseDuration } from '../../../common';
import { isClusterBlockError } from '../../lib/error_with_type';

const CONNECTIVITY_RETRY_INTERVAL = '5m';
const CLUSTER_BLOCKED_EXCEPTION_RETRY_INTERVAL = '1m';
const FALLBACK_RETRY_INTERVAL = '5m';

// Task Manager takes either a new schedule or a one-off runAt that keeps the task's schedule
export type ScheduleResult =
  | { schedule: RuleSchedule | undefined; runAt?: never }
  | { runAt: Date; schedule?: never };

const getRetryInterval = (error: Error, ruleId: string, defaultInterval: Interval): Interval => {
  if (isClusterBlockError(error)) {
    return CLUSTER_BLOCKED_EXCEPTION_RETRY_INTERVAL;
  }

  // Retry sooner for ES connectivity errors
  if (
    isEsUnavailableError(error, ruleId) &&
    parseDuration(defaultInterval) > parseDuration(CONNECTIVITY_RETRY_INTERVAL)
  ) {
    return CONNECTIVITY_RETRY_INTERVAL;
  }

  return defaultInterval;
};

/** Returns how Task Manager should reschedule the rule task after a run. */
export function getSchedule({
  schedule,
  taskSchedule,
  ruleId,
  spaceId,
  logger,
}: {
  schedule: Result<RuleSchedule, Error>;
  taskSchedule?: RuleSchedule;
  ruleId: string;
  spaceId: string;
  logger: Logger;
}): ScheduleResult {
  if (isOk(schedule)) {
    return { schedule: schedule.value };
  }

  const { error } = schedule;

  if (isAlertSavedObjectNotFoundError(error, ruleId)) {
    const spaceMessage = spaceId ? `in the "${spaceId}" space ` : '';
    logger.warn(
      `Unable to execute rule "${ruleId}" ${spaceMessage}because ${error.message} - this rule will not be rescheduled. To restart rule execution, try disabling and re-enabling this rule.`
    );
    throwUnrecoverableError(error);
  }

  // Keep the rrule on the task, so a failing rule doesn't turn into an interval one.
  // Like interval rules, only connectivity and cluster block errors retry sooner.
  if (taskSchedule && isRruleSchedule(taskSchedule)) {
    const isTransientError = isEsUnavailableError(error, ruleId) || isClusterBlockError(error);
    if (!isTransientError) {
      return { schedule: taskSchedule };
    }

    const retryInterval = getRetryInterval(error, ruleId, CONNECTIVITY_RETRY_INTERVAL);
    return { runAt: new Date(Date.now() + parseDuration(retryInterval)) };
  }

  return {
    schedule: {
      interval: getRetryInterval(error, ruleId, taskSchedule?.interval ?? FALLBACK_RETRY_INTERVAL),
    },
  };
}
