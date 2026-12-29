/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  BulkSnoozeUnsnoozeAlertsResponseV1,
  BulkUnsnoozeAlertsRequestBodyV1,
} from '../../../../../common/routes/rule/apis/bulk_snooze_unsnooze';
import type {
  BulkAlertRuleTarget,
  BulkSnoozeUnsnoozeAlertsResult,
} from '../../../../application/rule/methods/bulk_snooze_unsnooze_alerts';

export const transformBulkSnoozeUnsnoozeRulesRequest = (
  rules: BulkUnsnoozeAlertsRequestBodyV1['rules']
): BulkAlertRuleTarget[] =>
  rules.map(({ rule_id: id, alert_instance_ids: alertInstanceIds }) => ({
    id,
    alertInstanceIds,
  }));

export const transformBulkSnoozeUnsnoozeResponse = (
  result: BulkSnoozeUnsnoozeAlertsResult
): BulkSnoozeUnsnoozeAlertsResponseV1 => ({
  succeeded: result.succeeded.map(({ id, alertInstanceIds }) => ({
    rule_id: id,
    alert_instance_ids: alertInstanceIds,
  })),
  errors: result.errors.map(({ ruleId, alertInstanceId, message, statusCode }) => ({
    rule_id: ruleId,
    ...(alertInstanceId !== undefined ? { alert_instance_id: alertInstanceId } : {}),
    message,
    status_code: statusCode,
  })),
});
