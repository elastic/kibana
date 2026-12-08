/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { schema } from '@kbn/config-schema';
import { TaskCost, TaskPriority } from '@kbn/task-manager-plugin/server';
import type { AlertingTaskDefinition } from '../../services/task_run_scope_service/create_task_runner';
import { ANNOTATION_GROUP_TASK_TIMEOUT, ANNOTATION_GROUP_TASK_TYPE } from './constants';
import { AnnotationGroupTaskRunner } from './task_runner';

export const AnnotationGroupTaskDefinition: AlertingTaskDefinition<AnnotationGroupTaskRunner> = {
  taskType: ANNOTATION_GROUP_TASK_TYPE,
  title: 'Alerting v2 annotation group',
  description:
    'Creates or updates the alert episodes annotation group in every space that has alerting v2 rules.',
  timeout: ANNOTATION_GROUP_TASK_TIMEOUT,
  maxAttempts: 1,
  cost: TaskCost.Tiny,
  priority: TaskPriority.Maintenance,
  paramsSchema: schema.object({}),
  taskRunnerClass: AnnotationGroupTaskRunner,
  requiresFakeRequest: false,
};
