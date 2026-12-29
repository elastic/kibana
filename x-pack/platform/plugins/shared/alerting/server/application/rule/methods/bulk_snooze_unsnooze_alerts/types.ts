/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export interface BulkAlertRuleTarget {
  id: string;
  alertInstanceIds: string[];
}

export interface BulkUnsnoozeAlertsParams {
  rules: BulkAlertRuleTarget[];
}

export interface BulkSnoozeUnsnoozeAlertError {
  ruleId: string;
  alertInstanceId?: string;
  message: string;
  statusCode: number;
}

export interface BulkSnoozeUnsnoozeAlertsResult {
  succeeded: BulkAlertRuleTarget[];
  errors: BulkSnoozeUnsnoozeAlertError[];
}
