/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { DEFAULT_EXCLUDED_GAP_REASONS } from '@kbn/alerting-plugin/common';
import {
  MAX_SCHEDULE_BACKFILL_LOOKBACK_WINDOW_DAYS,
  gapAutoFillSchedulerLimits,
} from '@kbn/alerting-plugin/common/constants';
import { SECURITY_SOLUTION_RULE_TYPE_IDS } from '@kbn/securitysolution-rules';
import { SERVER_APP_ID } from '../../constants';

/**
 * Defaults for the Security Solution gap auto fill scheduler. There is exactly one
 * scheduler per Kibana space; its id, name, scope and rule types are derived by the
 * server and cannot be set by API callers.
 */
export const DEFAULT_GAP_AUTO_FILL_SCHEDULER_NAME = 'Security Solution Gap Auto Fill Scheduler';
export const DEFAULT_GAP_AUTO_FILL_SCHEDULER_INTERVAL = '2m';
export const DEFAULT_GAP_AUTO_FILL_SCHEDULER_MAX_BACKFILLS = 100;
export const DEFAULT_GAP_AUTO_FILL_SCHEDULER_NUM_RETRIES = 3;
export const DEFAULT_GAP_AUTO_FILL_SCHEDULER_GAP_FILL_RANGE = 'now-90d';
export const DEFAULT_GAP_AUTO_FILL_SCHEDULER_SCOPE = ['security_solution'];
export const DEFAULT_GAP_AUTO_FILL_SCHEDULER_EXCLUDED_REASONS = DEFAULT_EXCLUDED_GAP_REASONS;
export const DEFAULT_GAP_AUTO_FILL_SCHEDULER_ID_PREFIX =
  'security-solution-gap-auto-fill-scheduler';

/**
 * Limits taken from alerting so they cannot drift from the internal scheduler API: the
 * scheduler cannot run more often than once a minute and cannot look back further than the
 * backfill lookback window (90 days). The `max_backfills` and `num_retries` bounds come from
 * the same source.
 */
export const MIN_GAP_AUTO_FILL_SCHEDULER_INTERVAL_MS =
  gapAutoFillSchedulerLimits.minScheduleIntervalInMs;
export const MAX_GAP_AUTO_FILL_SCHEDULER_LOOKBACK_DAYS = MAX_SCHEDULE_BACKFILL_LOOKBACK_WINDOW_DAYS;
export const GAP_AUTO_FILL_SCHEDULER_MAX_BACKFILLS_LIMITS = gapAutoFillSchedulerLimits.maxBackfills;
export const GAP_AUTO_FILL_SCHEDULER_NUM_RETRIES_LIMITS = gapAutoFillSchedulerLimits.numRetries;
/**
 * A scheduler that runs less often than it looks back would miss gaps, so the interval is
 * capped at the lookback window. This also keeps the interval within what task manager can
 * turn into a next run date.
 */
export const MAX_GAP_AUTO_FILL_SCHEDULER_INTERVAL_MS =
  MAX_GAP_AUTO_FILL_SCHEDULER_LOOKBACK_DAYS * 24 * 60 * 60 * 1000;

export const getGapAutoFillSchedulerId = (spaceId: string) =>
  `${DEFAULT_GAP_AUTO_FILL_SCHEDULER_ID_PREFIX}-${spaceId}`;

export const getGapAutoFillSchedulerRuleTypes = () =>
  SECURITY_SOLUTION_RULE_TYPE_IDS.map((type) => ({ type, consumer: SERVER_APP_ID }));
