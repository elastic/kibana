/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { schema } from '@kbn/config-schema';
import {
  MAX_BULK_SNOOZE_ALERT_INSTANCES,
  MAX_ID_LENGTH,
  MAX_SNOOZED_INSTANCE_ID_LENGTH,
} from '../../../../../common/max_alert_limit';

const validateTotalAlertInstances = (rules: Array<{ id: string; alertInstanceIds: string[] }>) => {
  const total = rules.reduce((acc, rule) => acc + rule.alertInstanceIds.length, 0);
  if (total > MAX_BULK_SNOOZE_ALERT_INSTANCES) {
    return `the total number of alert instances cannot exceed ${MAX_BULK_SNOOZE_ALERT_INSTANCES}`;
  }
};

export const bulkSnoozeUnsnoozeRulesParamsSchema = schema.object({
  rules: schema.arrayOf(
    schema.object({
      id: schema.savedObjectId({ maxLength: MAX_ID_LENGTH }),
      alertInstanceIds: schema.arrayOf(
        schema.boundedString({ minLength: 1, maxLength: MAX_SNOOZED_INSTANCE_ID_LENGTH }),
        { maxSize: MAX_BULK_SNOOZE_ALERT_INSTANCES }
      ),
    }),
    {
      maxSize: MAX_BULK_SNOOZE_ALERT_INSTANCES,
      validate: validateTotalAlertInstances,
    }
  ),
});
