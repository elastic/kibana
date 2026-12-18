/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export const ALERT_DELETION_TASK_TYPE = 'alerting_v2:alert_deletion';
export const ALERT_DELETION_TASK_TIMEOUT = '5m';
export const ALERT_DELETION_AUDIT_ACTION = 'alerting_v2_alert_delete';
export const ALERT_DELETION_SCHEDULE_AUDIT_ACTION = 'alerting_v2_alert_schedule_delete';

export {
  ALERT_DELETION_MIN_THRESHOLD_DAYS as MIN_THRESHOLD_DAYS,
  ALERT_DELETION_MAX_THRESHOLD_DAYS as MAX_THRESHOLD_DAYS,
} from '@kbn/alerting-v2-schemas';

export const RUN_BUDGET_MS = 60_000;
export const POLL_INTERVAL_MS = 5_000;
export const BUSY_SPACE_RETRY_MS = 60_000;
export const TRANSIENT_ERROR_RETRY_MS = 60_000;
export const MAX_CLEANUP_DURATION_MS = 24 * 60 * 60 * 1000;

export const PREVIEW_BUDGET_MS = 10_000;

export const PAGE_SIZE = 500;
export const REQUESTS_PER_SECOND = 1_000;

export const getAdhocAlertDeletionTaskId = (spaceId: string): string =>
  `${ALERT_DELETION_TASK_TYPE}:adhoc:${spaceId}`;

export const getAlertDeletionSpaceScope = (spaceId: string): string =>
  `${ALERT_DELETION_TASK_TYPE}:space:${spaceId}`;
