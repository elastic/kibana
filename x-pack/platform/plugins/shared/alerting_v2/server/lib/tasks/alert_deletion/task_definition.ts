/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { TypeOf } from '@kbn/config-schema';
import { schema } from '@kbn/config-schema';
import { TaskCost, TaskPriority } from '@kbn/task-manager-plugin/server';
import type { AlertingTaskDefinition } from '../../services/task_run_scope_service/create_task_runner';
import {
  ALERT_DELETION_TASK_TIMEOUT,
  ALERT_DELETION_TASK_TYPE,
  MAX_THRESHOLD_DAYS,
  MIN_THRESHOLD_DAYS,
} from './constants';
import { AlertDeletionTaskRunner } from './task_runner';
import { stateSchemaByVersion } from './task_state';

const thresholdDaysSchema = schema.maybe(
  schema.number({ min: MIN_THRESHOLD_DAYS, max: MAX_THRESHOLD_DAYS })
);

export const alertDeletionTaskParamsSchema = schema.object({
  mode: schema.literal('adhoc'),
  spaceId: schema.spaceId(),
  activeThresholdDays: thresholdDaysSchema,
  inactiveThresholdDays: thresholdDaysSchema,
});

export type AlertDeletionTaskParams = TypeOf<typeof alertDeletionTaskParamsSchema>;

export const AlertDeletionTaskDefinition: AlertingTaskDefinition<AlertDeletionTaskRunner> = {
  taskType: ALERT_DELETION_TASK_TYPE,
  title: 'Alerting v2 alert deletion',
  description:
    'Deletes alerts in a space from .rule-events and .alert-actions based on active and inactive age thresholds.',
  timeout: ALERT_DELETION_TASK_TIMEOUT,
  maxAttempts: 3,
  cost: TaskCost.Tiny,
  priority: TaskPriority.Maintenance,
  paramsSchema: alertDeletionTaskParamsSchema,
  stateSchemaByVersion,
  taskRunnerClass: AlertDeletionTaskRunner,
  requiresFakeRequest: false,
};
