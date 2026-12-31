/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import type {
  ConcreteTaskInstance,
  TaskManagerStartContract,
} from '@kbn/task-manager-plugin/server';
import type {
  ScheduleOptions,
  TaskInstanceWithDeprecatedFields,
} from '@kbn/task-manager-plugin/server/task';
import { createPartialMock } from './create_partial_mock';

export class TaskManagerMock implements Partial<TaskManagerStartContract> {
  public static create(): jest.Mocked<TaskManagerStartContract> {
    return createPartialMock<jest.Mocked<TaskManagerStartContract>>({
      schedule: jest.fn().mockImplementation(this.schedule),
      removeIfExists: jest.fn().mockResolvedValue(undefined),
      get: jest
        .fn()
        .mockRejectedValue(SavedObjectsErrorHelpers.createGenericNotFoundError('task', 'missing')),
    });
  }

  private static async schedule(
    taskInstance: TaskInstanceWithDeprecatedFields,
    options?: ScheduleOptions | undefined
  ): Promise<ConcreteTaskInstance> {
    const taskId = taskInstance.id ?? 'fake_task_id';

    return {
      id: taskId,
      taskType: taskInstance.taskType,
      params: taskInstance.params,
      state: taskInstance.state,
      attempts: 0,
      runAt: taskInstance.runAt ?? new Date(),
      scheduledAt: new Date(),
      startedAt: null,
    } as ConcreteTaskInstance;
  }
}
