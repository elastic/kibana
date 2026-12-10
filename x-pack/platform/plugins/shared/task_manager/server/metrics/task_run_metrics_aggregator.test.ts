/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import * as uuid from 'uuid';
import { loggingSystemMock } from '@kbn/core/server/mocks';
import { asOk, asErr, unwrap } from '../lib/result_type';
import { TaskStatus, TaskTypeGroup } from '../task';
import type { ErroredTask, TaskManagerStats } from '../task_events';
import { asTaskManagerStatEvent, asTaskRunEvent, TaskPersistence } from '../task_events';
import { TaskRunResult } from '../task_running';
import { createTaskRunError, TaskErrorSource } from '../task_running/errors';
import { taskManagerMetricsTelemetry } from '../otel/task_metrics_telemetry';
import { TaskRunMetricsAggregator } from './task_run_metrics_aggregator';

const logger = loggingSystemMock.createLogger();

export const getTaskRunSuccessEvent = (
  type: string,
  isExpired: boolean = false,
  taskTypeGroup?: TaskTypeGroup
) => {
  const id = uuid.v4();
  return asTaskRunEvent(
    id,
    asOk({
      task: {
        id,
        attempts: 0,
        status: TaskStatus.Running,
        version: '123',
        runAt: new Date(),
        scheduledAt: new Date(),
        startedAt: new Date(),
        retryAt: new Date(Date.now() + 5 * 60 * 1000),
        state: {},
        taskType: type,
        params: {},
        ownerId: null,
      },
      persistence: TaskPersistence.Recurring,
      result: TaskRunResult.Success,
      isExpired,
      taskTypeGroup,
    }),
    {
      start: 1689698780490,
      stop: 1689698780500,
    }
  );
};

export const getTaskRunFailedEvent = (
  type: string,
  isExpired: boolean = false,
  result: TaskRunResult = TaskRunResult.Failed,
  taskTypeGroup?: TaskTypeGroup
) => {
  const id = uuid.v4();
  return asTaskRunEvent(
    id,
    asErr({
      error: new Error('task failed to run'),
      task: {
        id,
        attempts: 0,
        status: TaskStatus.Running,
        version: '123',
        runAt: new Date(),
        scheduledAt: new Date(),
        startedAt: new Date(),
        retryAt: new Date(Date.now() + 5 * 60 * 1000),
        state: {},
        taskType: type,
        params: {},
        ownerId: null,
      },
      persistence: TaskPersistence.Recurring,
      result,
      isExpired,
      taskTypeGroup,
    })
  );
};

export const getTaskManagerStatEvent = (value: number, id: TaskManagerStats = 'runDelay') => {
  return asTaskManagerStatEvent(id, asOk(value));
};

describe('TaskRunMetricsAggregator', () => {
  let taskRunMetricsAggregator: TaskRunMetricsAggregator;
  beforeEach(() => {
    taskRunMetricsAggregator = new TaskRunMetricsAggregator(logger);
  });

  test('should correctly initialize', () => {
    expect(taskRunMetricsAggregator.collect()).toEqual({
      overall: {
        success: 0,
        not_timed_out: 0,
        total: 0,
        framework_errors: 0,
        user_errors: 0,
        delay: { counts: [], values: [] },
        total_errors: 0,
        delay_values: [],
        rescheduled_failures: 0,
      },
    });
  });

  test('should correctly return initialMetrics', () => {
    expect(taskRunMetricsAggregator.initialMetric()).toEqual({
      overall: {
        success: 0,
        not_timed_out: 0,
        total: 0,
        framework_errors: 0,
        user_errors: 0,
        delay: { counts: [], values: [] },
        total_errors: 0,
        delay_values: [],
        rescheduled_failures: 0,
      },
      by_type: {},
    });
  });

  test('should correctly process task run success event', () => {
    taskRunMetricsAggregator.processTaskLifecycleEvent(getTaskRunSuccessEvent('telemetry'));
    taskRunMetricsAggregator.processTaskLifecycleEvent(getTaskRunSuccessEvent('telemetry'));
    expect(taskRunMetricsAggregator.collect()).toEqual({
      overall: {
        success: 2,
        not_timed_out: 2,
        total: 2,
        framework_errors: 0,
        user_errors: 0,
        delay: { counts: [], values: [] },
        total_errors: 0,
        delay_values: [],
        rescheduled_failures: 0,
      },
      by_type: {
        telemetry: {
          success: 2,
          not_timed_out: 2,
          total: 2,
          framework_errors: 0,
          user_errors: 0,
          total_errors: 0,
          rescheduled_failures: 0,
        },
      },
    });
  });

  test('should correctly process task manager runDelay stat', () => {
    taskRunMetricsAggregator.processTaskLifecycleEvent(getTaskManagerStatEvent(3.343));
    expect(taskRunMetricsAggregator.collect()).toEqual({
      overall: {
        success: 0,
        not_timed_out: 0,
        total: 0,
        framework_errors: 0,
        user_errors: 0,
        delay: { counts: [1], values: [10] },
        total_errors: 0,
        delay_values: [3],
        rescheduled_failures: 0,
      },
    });
  });

  test('should ignore task manager stats that are not runDelays', () => {
    taskRunMetricsAggregator.processTaskLifecycleEvent(
      getTaskManagerStatEvent(3.343, 'pollingDelay')
    );
    expect(taskRunMetricsAggregator.collect()).toEqual({
      overall: {
        success: 0,
        not_timed_out: 0,
        total: 0,
        framework_errors: 0,
        user_errors: 0,
        delay: { counts: [], values: [] },
        total_errors: 0,
        delay_values: [],
        rescheduled_failures: 0,
      },
    });
  });

  test('should correctly process task run success event where task run has timed out', () => {
    taskRunMetricsAggregator.processTaskLifecycleEvent(getTaskRunSuccessEvent('telemetry', true));
    taskRunMetricsAggregator.processTaskLifecycleEvent(getTaskRunSuccessEvent('telemetry', true));
    expect(taskRunMetricsAggregator.collect()).toEqual({
      overall: {
        success: 2,
        not_timed_out: 0,
        total: 2,
        framework_errors: 0,
        user_errors: 0,
        delay: { counts: [], values: [] },
        total_errors: 0,
        delay_values: [],
        rescheduled_failures: 0,
      },
      by_type: {
        telemetry: {
          success: 2,
          not_timed_out: 0,
          total: 2,
          framework_errors: 0,
          user_errors: 0,
          total_errors: 0,
          rescheduled_failures: 0,
        },
      },
    });
  });

  test('should correctly process task run failure event', () => {
    taskRunMetricsAggregator.processTaskLifecycleEvent(getTaskRunFailedEvent('telemetry'));
    taskRunMetricsAggregator.processTaskLifecycleEvent(getTaskRunFailedEvent('telemetry'));
    expect(taskRunMetricsAggregator.collect()).toEqual({
      overall: {
        success: 0,
        not_timed_out: 2,
        total: 2,
        framework_errors: 2,
        user_errors: 0,
        delay: { counts: [], values: [] },
        total_errors: 2,
        delay_values: [],
        rescheduled_failures: 0,
      },
      by_type: {
        telemetry: {
          success: 0,
          not_timed_out: 2,
          total: 2,
          framework_errors: 2,
          user_errors: 0,
          total_errors: 2,
          rescheduled_failures: 0,
        },
      },
    });
  });

  test('should correctly process task run rescheduled failure event', () => {
    taskRunMetricsAggregator.processTaskLifecycleEvent(
      getTaskRunFailedEvent('telemetry', false, TaskRunResult.RetryScheduled)
    );
    taskRunMetricsAggregator.processTaskLifecycleEvent(
      getTaskRunFailedEvent('telemetry', false, TaskRunResult.RetryScheduled)
    );
    expect(taskRunMetricsAggregator.collect()).toEqual({
      overall: {
        success: 0,
        not_timed_out: 2,
        total: 2,
        framework_errors: 2,
        user_errors: 0,
        delay: { counts: [], values: [] },
        total_errors: 2,
        delay_values: [],
        rescheduled_failures: 2,
      },
      by_type: {
        telemetry: {
          success: 0,
          not_timed_out: 2,
          total: 2,
          framework_errors: 2,
          user_errors: 0,
          total_errors: 2,
          rescheduled_failures: 2,
        },
      },
    });
  });

  test('should correctly process task run failure event where task run has timed out', () => {
    taskRunMetricsAggregator.processTaskLifecycleEvent(getTaskRunFailedEvent('telemetry', true));
    taskRunMetricsAggregator.processTaskLifecycleEvent(getTaskRunFailedEvent('telemetry', true));
    expect(taskRunMetricsAggregator.collect()).toEqual({
      overall: {
        success: 0,
        not_timed_out: 0,
        total: 2,
        framework_errors: 2,
        user_errors: 0,
        delay: { counts: [], values: [] },
        total_errors: 2,
        delay_values: [],
        rescheduled_failures: 0,
      },
      by_type: {
        telemetry: {
          success: 0,
          not_timed_out: 0,
          total: 2,
          framework_errors: 2,
          user_errors: 0,
          total_errors: 2,
          rescheduled_failures: 0,
        },
      },
    });
  });

  test('should correctly process different task types', () => {
    taskRunMetricsAggregator.processTaskLifecycleEvent(getTaskRunSuccessEvent('telemetry'));
    taskRunMetricsAggregator.processTaskLifecycleEvent(getTaskRunSuccessEvent('report'));
    taskRunMetricsAggregator.processTaskLifecycleEvent(getTaskRunSuccessEvent('report', true));
    taskRunMetricsAggregator.processTaskLifecycleEvent(getTaskRunFailedEvent('telemetry'));
    expect(taskRunMetricsAggregator.collect()).toEqual({
      overall: {
        success: 3,
        not_timed_out: 3,
        total: 4,
        framework_errors: 1,
        user_errors: 0,
        delay: { counts: [], values: [] },
        total_errors: 1,
        delay_values: [],
        rescheduled_failures: 0,
      },
      by_type: {
        report: {
          success: 2,
          not_timed_out: 1,
          total: 2,
          framework_errors: 0,
          user_errors: 0,
          total_errors: 0,
          rescheduled_failures: 0,
        },
        telemetry: {
          success: 1,
          not_timed_out: 2,
          total: 2,
          framework_errors: 1,
          user_errors: 0,
          total_errors: 1,
          rescheduled_failures: 0,
        },
      },
    });
  });

  test('should correctly group alerting and action task types', () => {
    taskRunMetricsAggregator.processTaskLifecycleEvent(getTaskRunSuccessEvent('telemetry'));
    taskRunMetricsAggregator.processTaskLifecycleEvent(getTaskRunSuccessEvent('report'));
    taskRunMetricsAggregator.processTaskLifecycleEvent(getTaskRunSuccessEvent('report'));
    taskRunMetricsAggregator.processTaskLifecycleEvent(getTaskRunFailedEvent('telemetry'));
    taskRunMetricsAggregator.processTaskLifecycleEvent(
      getTaskRunSuccessEvent('alerting:example', true, TaskTypeGroup.Alerting)
    );
    taskRunMetricsAggregator.processTaskLifecycleEvent(
      getTaskRunSuccessEvent('alerting:example', false, TaskTypeGroup.Alerting)
    );
    taskRunMetricsAggregator.processTaskLifecycleEvent(
      getTaskRunSuccessEvent('alerting:.index-threshold', false, TaskTypeGroup.Alerting)
    );
    taskRunMetricsAggregator.processTaskLifecycleEvent(
      getTaskRunSuccessEvent('actions:webhook', false, TaskTypeGroup.Actions)
    );
    taskRunMetricsAggregator.processTaskLifecycleEvent(
      getTaskRunFailedEvent('alerting:example', false, TaskRunResult.Failed, TaskTypeGroup.Alerting)
    );
    taskRunMetricsAggregator.processTaskLifecycleEvent(
      getTaskRunSuccessEvent('actions:webhook', false, TaskTypeGroup.Actions)
    );
    taskRunMetricsAggregator.processTaskLifecycleEvent(
      getTaskRunSuccessEvent('alerting:example', false, TaskTypeGroup.Alerting)
    );
    taskRunMetricsAggregator.processTaskLifecycleEvent(
      getTaskRunFailedEvent('alerting:example', false, TaskRunResult.Failed, TaskTypeGroup.Alerting)
    );
    taskRunMetricsAggregator.processTaskLifecycleEvent(
      getTaskRunSuccessEvent('actions:.email', false, TaskTypeGroup.Actions)
    );
    taskRunMetricsAggregator.processTaskLifecycleEvent(
      getTaskRunSuccessEvent('alerting:.index-threshold', true, TaskTypeGroup.Alerting)
    );
    expect(taskRunMetricsAggregator.collect()).toEqual({
      overall: {
        success: 11,
        not_timed_out: 12,
        total: 14,
        framework_errors: 3,
        user_errors: 0,
        delay: { counts: [], values: [] },
        total_errors: 3,
        delay_values: [],
        rescheduled_failures: 0,
      },
      by_type: {
        actions: {
          success: 3,
          not_timed_out: 3,
          total: 3,
          framework_errors: 0,
          user_errors: 0,
          total_errors: 0,
          rescheduled_failures: 0,
        },
        'actions:__email': {
          success: 1,
          not_timed_out: 1,
          total: 1,
          framework_errors: 0,
          user_errors: 0,
          total_errors: 0,
          rescheduled_failures: 0,
        },
        'actions:webhook': {
          success: 2,
          not_timed_out: 2,
          total: 2,
          framework_errors: 0,
          user_errors: 0,
          total_errors: 0,
          rescheduled_failures: 0,
        },
        alerting: {
          success: 5,
          not_timed_out: 5,
          total: 7,
          framework_errors: 2,
          user_errors: 0,
          total_errors: 2,
          rescheduled_failures: 0,
        },
        'alerting:example': {
          success: 3,
          not_timed_out: 4,
          total: 5,
          framework_errors: 2,
          user_errors: 0,
          total_errors: 2,
          rescheduled_failures: 0,
        },
        'alerting:__index-threshold': {
          success: 2,
          not_timed_out: 1,
          total: 2,
          framework_errors: 0,
          user_errors: 0,
          total_errors: 0,
          rescheduled_failures: 0,
        },
        report: {
          success: 2,
          not_timed_out: 2,
          total: 2,
          framework_errors: 0,
          user_errors: 0,
          total_errors: 0,
          rescheduled_failures: 0,
        },
        telemetry: {
          success: 1,
          not_timed_out: 2,
          total: 2,
          framework_errors: 1,
          user_errors: 0,
          total_errors: 1,
          rescheduled_failures: 0,
        },
      },
    });
  });

  test('should correctly reset counter', () => {
    taskRunMetricsAggregator.processTaskLifecycleEvent(getTaskManagerStatEvent(3.343));
    taskRunMetricsAggregator.processTaskLifecycleEvent(getTaskManagerStatEvent(25.45));
    taskRunMetricsAggregator.processTaskLifecycleEvent(getTaskManagerStatEvent(6.4478));
    taskRunMetricsAggregator.processTaskLifecycleEvent(getTaskManagerStatEvent(9.241));

    taskRunMetricsAggregator.processTaskLifecycleEvent(getTaskRunSuccessEvent('telemetry'));
    taskRunMetricsAggregator.processTaskLifecycleEvent(getTaskRunSuccessEvent('report'));
    taskRunMetricsAggregator.processTaskLifecycleEvent(getTaskRunSuccessEvent('report'));
    taskRunMetricsAggregator.processTaskLifecycleEvent(getTaskRunFailedEvent('telemetry'));
    taskRunMetricsAggregator.processTaskLifecycleEvent(
      getTaskRunSuccessEvent('alerting:example', true, TaskTypeGroup.Alerting)
    );
    taskRunMetricsAggregator.processTaskLifecycleEvent(
      getTaskRunSuccessEvent('alerting:example', false, TaskTypeGroup.Alerting)
    );
    taskRunMetricsAggregator.processTaskLifecycleEvent(
      getTaskRunSuccessEvent('alerting:.index-threshold', true, TaskTypeGroup.Alerting)
    );
    taskRunMetricsAggregator.processTaskLifecycleEvent(
      getTaskRunSuccessEvent('actions:webhook', false, TaskTypeGroup.Actions)
    );
    taskRunMetricsAggregator.processTaskLifecycleEvent(
      getTaskRunFailedEvent('alerting:example', false, TaskRunResult.Failed, TaskTypeGroup.Alerting)
    );
    taskRunMetricsAggregator.processTaskLifecycleEvent(
      getTaskRunSuccessEvent('actions:webhook', false, TaskTypeGroup.Actions)
    );
    taskRunMetricsAggregator.processTaskLifecycleEvent(
      getTaskRunSuccessEvent('alerting:example', false, TaskTypeGroup.Alerting)
    );
    taskRunMetricsAggregator.processTaskLifecycleEvent(
      getTaskRunFailedEvent('alerting:example', false, TaskRunResult.Failed, TaskTypeGroup.Alerting)
    );
    taskRunMetricsAggregator.processTaskLifecycleEvent(
      getTaskRunSuccessEvent('actions:.email', false, TaskTypeGroup.Actions)
    );
    taskRunMetricsAggregator.processTaskLifecycleEvent(
      getTaskRunSuccessEvent('alerting:.index-threshold', false, TaskTypeGroup.Alerting)
    );
    expect(taskRunMetricsAggregator.collect()).toEqual({
      overall: {
        success: 11,
        not_timed_out: 12,
        total: 14,
        delay: { counts: [3, 0, 1], values: [10, 20, 30] },
        delay_values: [3, 25, 6, 9],
        framework_errors: 3,
        user_errors: 0,
        total_errors: 3,
        rescheduled_failures: 0,
      },
      by_type: {
        actions: {
          success: 3,
          not_timed_out: 3,
          total: 3,
          framework_errors: 0,
          user_errors: 0,
          total_errors: 0,
          rescheduled_failures: 0,
        },
        'actions:__email': {
          success: 1,
          not_timed_out: 1,
          total: 1,
          framework_errors: 0,
          user_errors: 0,
          total_errors: 0,
          rescheduled_failures: 0,
        },
        'actions:webhook': {
          success: 2,
          not_timed_out: 2,
          total: 2,
          framework_errors: 0,
          user_errors: 0,
          total_errors: 0,
          rescheduled_failures: 0,
        },
        alerting: {
          success: 5,
          not_timed_out: 5,
          total: 7,
          framework_errors: 2,
          user_errors: 0,
          total_errors: 2,
          rescheduled_failures: 0,
        },
        'alerting:example': {
          success: 3,
          not_timed_out: 4,
          total: 5,
          framework_errors: 2,
          user_errors: 0,
          total_errors: 2,
          rescheduled_failures: 0,
        },
        'alerting:__index-threshold': {
          success: 2,
          not_timed_out: 1,
          total: 2,
          framework_errors: 0,
          user_errors: 0,
          total_errors: 0,
          rescheduled_failures: 0,
        },
        report: {
          success: 2,
          not_timed_out: 2,
          total: 2,
          framework_errors: 0,
          user_errors: 0,
          total_errors: 0,
          rescheduled_failures: 0,
        },
        telemetry: {
          success: 1,
          not_timed_out: 2,
          total: 2,
          framework_errors: 1,
          user_errors: 0,
          total_errors: 1,
          rescheduled_failures: 0,
        },
      },
    });

    taskRunMetricsAggregator.reset();
    expect(taskRunMetricsAggregator.collect()).toEqual({
      overall: {
        success: 0,
        not_timed_out: 0,
        total: 0,
        framework_errors: 0,
        user_errors: 0,
        delay: { counts: [], values: [] },
        total_errors: 0,
        delay_values: [],
        rescheduled_failures: 0,
      },
      by_type: {
        actions: {
          success: 0,
          not_timed_out: 0,
          total: 0,
          framework_errors: 0,
          user_errors: 0,
          total_errors: 0,
          rescheduled_failures: 0,
        },
        'actions:__email': {
          success: 0,
          not_timed_out: 0,
          total: 0,
          framework_errors: 0,
          user_errors: 0,
          total_errors: 0,
          rescheduled_failures: 0,
        },
        'actions:webhook': {
          success: 0,
          not_timed_out: 0,
          total: 0,
          framework_errors: 0,
          user_errors: 0,
          total_errors: 0,
          rescheduled_failures: 0,
        },
        alerting: {
          success: 0,
          not_timed_out: 0,
          total: 0,
          framework_errors: 0,
          user_errors: 0,
          total_errors: 0,
          rescheduled_failures: 0,
        },
        'alerting:example': {
          success: 0,
          not_timed_out: 0,
          total: 0,
          framework_errors: 0,
          user_errors: 0,
          total_errors: 0,
          rescheduled_failures: 0,
        },
        'alerting:__index-threshold': {
          success: 0,
          not_timed_out: 0,
          total: 0,
          framework_errors: 0,
          user_errors: 0,
          total_errors: 0,
          rescheduled_failures: 0,
        },
        report: {
          success: 0,
          not_timed_out: 0,
          total: 0,
          framework_errors: 0,
          user_errors: 0,
          total_errors: 0,
          rescheduled_failures: 0,
        },
        telemetry: {
          success: 0,
          not_timed_out: 0,
          total: 0,
          framework_errors: 0,
          user_errors: 0,
          total_errors: 0,
          rescheduled_failures: 0,
        },
      },
    });
  });

  describe('OTel telemetry', () => {
    let recordTaskRunSpy: jest.SpyInstance;
    beforeEach(() => {
      recordTaskRunSpy = jest
        .spyOn(taskManagerMetricsTelemetry, 'recordTaskRun')
        .mockImplementation(() => {});
    });
    afterEach(() => {
      recordTaskRunSpy.mockRestore();
    });

    test('records a successful run with the raw task type and group', () => {
      taskRunMetricsAggregator.processTaskLifecycleEvent(
        getTaskRunSuccessEvent('alerting:.index-threshold', false, TaskTypeGroup.Alerting)
      );
      expect(recordTaskRunSpy).toHaveBeenCalledTimes(1);
      expect(recordTaskRunSpy).toHaveBeenCalledWith({
        taskType: 'alerting:.index-threshold',
        taskTypeGroup: TaskTypeGroup.Alerting,
        success: true,
        errorType: undefined,
        timedOut: false,
        rescheduledFailure: false,
      });
    });

    test('records a framework error that was rescheduled and timed out', () => {
      taskRunMetricsAggregator.processTaskLifecycleEvent(
        getTaskRunFailedEvent('report', true, TaskRunResult.RetryScheduled)
      );
      expect(recordTaskRunSpy).toHaveBeenCalledWith({
        taskType: 'report',
        taskTypeGroup: undefined,
        success: false,
        errorType: 'framework',
        timedOut: true,
        rescheduledFailure: true,
      });
    });

    test('records a user error', () => {
      const event = getTaskRunFailedEvent('actions:.email', false, TaskRunResult.Failed);
      createTaskRunError((unwrap(event.event) as ErroredTask).error, TaskErrorSource.USER);
      taskRunMetricsAggregator.processTaskLifecycleEvent(event);
      expect(recordTaskRunSpy).toHaveBeenCalledWith(
        expect.objectContaining({ success: false, errorType: 'user', rescheduledFailure: false })
      );
    });

    test('records the total event-loop blocked time from the run timing', () => {
      taskRunMetricsAggregator.processTaskLifecycleEvent({
        ...getTaskRunSuccessEvent('report'),
        timing: { start: 0, stop: 20_000, eventLoopBlockMs: 1000, eventLoopBlockedTotalMs: 9900 },
      });
      expect(recordTaskRunSpy).toHaveBeenCalledWith(
        expect.objectContaining({ taskType: 'report', eventLoopBlockedTotalMs: 9900 })
      );
    });

    test('does not record runs for task manager stat events', () => {
      taskRunMetricsAggregator.processTaskLifecycleEvent(getTaskManagerStatEvent(3.2));
      expect(recordTaskRunSpy).not.toHaveBeenCalled();
    });
  });
});
