/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { IHttpFetchError, ResponseErrorBody } from '@kbn/core-http-browser';

export type ServerError = IHttpFetchError<ResponseErrorBody>;

export interface ToggleAlertParams {
  ruleId: string;
  alertInstanceId: string;
}

/**
 * Map from rule ids to muted alert instance ids
 */
export type MutedAlerts = Record<string, string[]>;

export type SnoozeConditionType = 'field_change' | 'severity_change' | 'severity_equals';

/** How multiple snooze conditions combine: any of them, or all of them. */
export type SnoozeConditionOperator = 'any' | 'all';

export type SnoozeCondition =
  | { type: 'field_change'; field: string }
  | { type: 'severity_change' }
  | { type: 'severity_equals'; value: 'critical' | 'high' | 'medium' | 'low' | 'info' };

export interface SnoozedInstance {
  instanceId: string;
  expiresAt?: string;
  conditions?: SnoozeCondition[];
  conditionOperator?: SnoozeConditionOperator;
  snoozedAt: string;
  snoozedBy: string;
}

/**
 * Map from rule ids to snoozed alert instances
 */
export type SnoozedAlerts = Record<string, SnoozedInstance[]>;

export interface BulkSnoozeUnsnoozeAlertsRule {
  rule_id: string;
  alert_instance_ids: string[];
}

export interface BulkSnoozeUnsnoozeAlertError {
  rule_id: string;
  alert_instance_id?: string;
  message: string;
  status_code: number;
}

export interface BulkSnoozeUnsnoozeAlertsResponse {
  succeeded: BulkSnoozeUnsnoozeAlertsRule[];
  errors: BulkSnoozeUnsnoozeAlertError[];
}
