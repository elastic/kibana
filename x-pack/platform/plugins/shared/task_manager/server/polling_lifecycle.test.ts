/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import sinon from 'sinon';
import { Subject } from 'rxjs';
import { errors as EsErrors } from '@elastic/elasticsearch';

import type { TaskLifecycleEvent } from './polling_lifecycle';
import { TaskPollingLifecycle, claimAvailableTasks } from './polling_lifecycle';
import { createInitialMiddleware } from './lib/middleware';
import { TaskTypeDictionary } from './task_type_dictionary';
import { taskStoreMock } from './task_store.mock';
import { createEsResponseError, mockLogger } from './test_utils';
import { taskClaimingMock } from './queries/task_claiming.mock';
import { TaskClaiming } from './queries/task_claiming';
import type {
  TaskClaiming as TaskClaimingClass,
  ClaimOwnershipResult,
} from './queries/task_claiming';
import { TaskManagerRunner, TaskRunResult } from './task_running';
import type { ConcreteTaskInstance } from './task';
import type { Err, Ok } from './lib/result_type';
import { asErr, asOk, isErr, isOk } from './lib/result_type';
import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import {
  ADJUST_THROUGHPUT_INTERVAL,
  BACKPRESSURE_HOLD_INTERVALS,
} from './lib/create_managed_configuration';
import { TASK_RUN_ES_PRESSURE_WINDOW_MS } from './lib/task_run_es_pressure';
import { BulkUpdateError } from './lib/errors';
import { FillPoolResult } from './lib/fill_pool';
import { executionContextServiceMock } from '@kbn/core/server/mocks';
import { TaskCost } from './task';
import type { TaskEventLogger } from './task';
import { ApiKeyType, CLAIM_STRATEGY_MGET, DEFAULT_KIBANAS_PER_PARTITION } from './config';
import { TaskPartitioner } from './lib/task_partitioner';
import type { KibanaDiscoveryService } from './kibana_discovery_service';
import type { TaskManagerBackpressure } from './task_events';
import { TaskEventType, TaskPersistence, asTaskRunEvent } from './task_events';
import { EsApiKeyStrategy } from './api_key_strategy';
import { resetInFlightTasksOwnedByThisNode } from './lib/task_reconciliation';
import type { TaskManagerClaimNudgeService } from './claim_nudge/claim_nudge_service';
import { taskExecutionControlServiceMock } from './execution_control/task_execution_control_service.mock';
import { TaskManagerCapacityMetrics } from './otel/capacity_telemetry';

const resetInFlightTasksMock = resetInFlightTasksOwnedByThisNode as jest.MockedFunction<
  typeof resetInFlightTasksOwnedByThisNode
>;

const executionContext = executionContextServiceMock.createSetupContract();
let mockTaskClaiming = taskClaimingMock.create({});
jest.mock('./queries/task_claiming', () => {
  return {
    TaskClaiming: jest.fn().mockImplementation(() => {
      return mockTaskClaiming;
    }),
  };
});

jest.mock('./constants', () => ({
  CONCURRENCY_ALLOW_LIST_BY_TASK_TYPE: ['report', 'quickReport'],
}));

jest.mock('./otel/capacity_telemetry', () => ({
  ...jest.requireActual('./otel/capacity_telemetry'),
  TaskManagerCapacityMetrics: jest.fn().mockImplementation(() => ({ stop: jest.fn() })),
}));

jest.mock('./lib/task_reconciliation', () => ({
  resetInFlightTasksOwnedByThisNode: jest.fn(),
}));

jest.mock('./task_running', () => {
  const actual = jest.requireActual('./task_running');
  return {
    ...actual,
    TaskManagerRunner: jest.fn(),
  };
});

interface EsError extends Error {
  name: string;
  statusCode: number;
  meta: {
    body: {
      error: {
        type: string;
      };
    };
  };
}

const eventLoggerMock = { logEvent: jest.fn() } as unknown as TaskEventLogger;

describe('TaskPollingLifecycle', () => {
  let clock: sinon.SinonFakeTimers;
  const taskManagerLogger = mockLogger();
  const mockTaskStore = taskStoreMock.create({});
  const taskManagerOpts = {
    config: {
      discovery: {
        active_nodes_lookback: '30s',
        interval: 10000,
      },
      execution_control: {
        paused_task_ids: [],
        poll_interval: 5000,
      },
      kibanas_per_partition: 2,
      invalidate_api_key_task: {
        interval: '5m',
        removalDelay: '1h',
      },
      enabled: true,
      index: 'foo',
      max_attempts: 9,
      poll_interval: 6000000,
      version_conflict_threshold: 80,
      request_capacity: 1000,
      allow_reading_invalid_state: false,
      monitored_aggregated_stats_refresh_rate: 5000,
      monitored_stats_health_verbose_log: {
        enabled: false,
        level: 'debug' as const,
        warn_delayed_task_start_in_seconds: 60,
      },
      monitored_stats_required_freshness: 5000,
      monitored_stats_running_average_window: 50,
      monitored_task_execution_thresholds: {
        default: {
          error_threshold: 90,
          warn_threshold: 80,
        },
        custom: {},
      },
      unsafe: {
        exclude_task_types: [],
        authenticate_background_task_utilization: true,
      },
      event_loop_delay: {
        monitor: true,
        warn_threshold: 5000,
      },
      worker_utilization_running_average_window: 5,
      metrics_reset_interval: 3000,
      claim_strategy: 'mget',
      request_timeouts: {
        update_by_query: 1000,
      },
      auto_calculate_default_ech_capacity: false,
      api_key_type: ApiKeyType.ES,
      grant_uiam_api_keys: false,
      claim_nudge: {
        enabled: true,
      },
    },
    taskStore: mockTaskStore,
    executionControlService: taskExecutionControlServiceMock.create(),
    logger: taskManagerLogger,
    definitions: new TaskTypeDictionary(taskManagerLogger),
    middleware: createInitialMiddleware(),
    startingCapacity: 20,
    executionContext,
    taskPartitioner: new TaskPartitioner({
      logger: taskManagerLogger,
      podName: 'test',
      kibanaDiscoveryService: {} as KibanaDiscoveryService,
      kibanasPerPartition: DEFAULT_KIBANAS_PER_PARTITION,
    }),
    apiKeyStrategy: new EsApiKeyStrategy(),
    eventLogger: eventLoggerMock,
  };

  beforeEach(() => {
    mockTaskClaiming = taskClaimingMock.create({});
    (TaskClaiming as jest.Mock<TaskClaimingClass>).mockClear();
    (TaskManagerRunner as jest.Mock).mockClear();
    resetInFlightTasksMock.mockReset().mockResolvedValue(undefined);
    clock = sinon.useFakeTimers();
  });

  afterEach(() => clock.restore());

  interface TaskRunOptions {
    taskType?: string;
    persistence?: TaskPersistence;
  }

  const buildTask = (id: string, taskType = 'bar'): ConcreteTaskInstance => ({
    id,
    taskType,
    runAt: new Date(),
    scheduledAt: new Date(),
    startedAt: new Date(),
    retryAt: null,
    attempts: 0,
    params: {},
    state: {},
    status: 'running' as ConcreteTaskInstance['status'],
    ownerId: null,
    traceparent: '',
  });

  const captureTaskRunEmitters = (lifecycle: TaskPollingLifecycle) => {
    (
      lifecycle as unknown as {
        createTaskRunnerForTask: (instance: ConcreteTaskInstance) => void;
      }
    ).createTaskRunnerForTask(buildTask('runner'));
    const [{ onTaskEvent }] = (TaskManagerRunner as jest.Mock).mock.calls[0];
    const emitTaskEvent = onTaskEvent as (event: TaskLifecycleEvent) => void;

    const runSucceeded = (
      id: string,
      { taskType, persistence = TaskPersistence.Recurring }: TaskRunOptions = {}
    ) =>
      emitTaskEvent(
        asTaskRunEvent(
          id,
          asOk({
            task: buildTask(id, taskType),
            persistence,
            result: TaskRunResult.Success,
            isExpired: false,
          })
        )
      );
    const runFailed = (
      id: string,
      error: Error,
      { taskType, persistence = TaskPersistence.Recurring }: TaskRunOptions = {}
    ) =>
      emitTaskEvent(
        asTaskRunEvent(
          id,
          asErr({
            task: buildTask(id, taskType),
            persistence,
            result: TaskRunResult.Failed,
            isExpired: false,
            error,
          })
        )
      );

    return { runSucceeded, runFailed };
  };

  describe('start', () => {
    taskManagerOpts.definitions.registerTaskDefinitions({
      report: {
        title: 'report',
        maxConcurrency: 1,
        cost: TaskCost.ExtraLarge,
        createTaskRunner: jest.fn(),
      },
      quickReport: {
        title: 'quickReport',
        maxConcurrency: 5,
        createTaskRunner: jest.fn(),
      },
    });

    test('begins polling once the ES and SavedObjects services are available', async () => {
      clock.restore();
      const elasticsearchAndSOAvailability$ = new Subject<boolean>();
      new TaskPollingLifecycle({ ...taskManagerOpts, elasticsearchAndSOAvailability$ });

      expect(mockTaskClaiming.claimAvailableTasksIfCapacityIsAvailable).not.toHaveBeenCalled();

      elasticsearchAndSOAvailability$.next(true);

      await retryUntil(
        'polling started',
        () => mockTaskClaiming.claimAvailableTasksIfCapacityIsAvailable.mock.calls.length > 0
      );
    });

    test('waits for the startup task reconciliation to finish before polling', async () => {
      clock.restore();
      let resolveReconciliation: () => void = () => {};
      resetInFlightTasksMock.mockReturnValue(
        new Promise<void>((resolve) => {
          resolveReconciliation = resolve;
        })
      );
      const elasticsearchAndSOAvailability$ = new Subject<boolean>();
      new TaskPollingLifecycle({ ...taskManagerOpts, elasticsearchAndSOAvailability$ });

      elasticsearchAndSOAvailability$.next(true);

      await retryUntil(
        'reconciliation started',
        () => resetInFlightTasksMock.mock.calls.length > 0
      );
      expect(resetInFlightTasksMock).toHaveBeenCalledWith({
        logger: taskManagerLogger,
        taskStore: mockTaskStore,
      });
      // the poller must not start until reconciliation resolves
      await delay(100);
      expect(mockTaskClaiming.claimAvailableTasksIfCapacityIsAvailable).not.toHaveBeenCalled();

      resolveReconciliation();
      await retryUntil(
        'polling started',
        () => mockTaskClaiming.claimAvailableTasksIfCapacityIsAvailable.mock.calls.length > 0
      );
    });

    test('begins polling even when the startup task reconciliation fails', async () => {
      clock.restore();
      resetInFlightTasksMock.mockRejectedValue(new Error('reconciliation failed'));
      const elasticsearchAndSOAvailability$ = new Subject<boolean>();
      new TaskPollingLifecycle({ ...taskManagerOpts, elasticsearchAndSOAvailability$ });

      elasticsearchAndSOAvailability$.next(true);

      await retryUntil(
        'polling started',
        () => mockTaskClaiming.claimAvailableTasksIfCapacityIsAvailable.mock.calls.length > 0
      );
    });

    test('runs the startup task reconciliation only once across availability changes', async () => {
      clock.restore();
      const elasticsearchAndSOAvailability$ = new Subject<boolean>();
      new TaskPollingLifecycle({ ...taskManagerOpts, elasticsearchAndSOAvailability$ });

      elasticsearchAndSOAvailability$.next(true);
      await retryUntil(
        'reconciliation started',
        () => resetInFlightTasksMock.mock.calls.length > 0
      );
      elasticsearchAndSOAvailability$.next(false);
      elasticsearchAndSOAvailability$.next(true);
      await delay(100);

      expect(resetInFlightTasksMock).toHaveBeenCalledTimes(1);
    });

    test('pauses polling while the ES and SavedObjects services are unavailable and resumes when they are available again', async () => {
      clock.restore();
      const elasticsearchAndSOAvailability$ = new Subject<boolean>();
      const pollingLifecycle = new TaskPollingLifecycle({
        ...taskManagerOpts,
        config: { ...taskManagerOpts.config, poll_interval: 100 },
        elasticsearchAndSOAvailability$,
      });

      elasticsearchAndSOAvailability$.next(true);
      expect(
        await retryUntil(
          'polling started',
          () => mockTaskClaiming.claimAvailableTasksIfCapacityIsAvailable.mock.calls.length > 0
        )
      ).toBe(true);

      taskManagerLogger.warn.mockClear();
      elasticsearchAndSOAvailability$.next(false);
      const callsAfterPause =
        mockTaskClaiming.claimAvailableTasksIfCapacityIsAvailable.mock.calls.length;

      await delay(300);
      expect(mockTaskClaiming.claimAvailableTasksIfCapacityIsAvailable).toHaveBeenCalledTimes(
        callsAfterPause
      );
      expect(taskManagerLogger.warn).toHaveBeenCalledWith(
        'Elasticsearch or saved objects are unavailable, pausing task claiming until they are available again.'
      );

      elasticsearchAndSOAvailability$.next(true);
      expect(
        await retryUntil(
          'polling resumed',
          () =>
            mockTaskClaiming.claimAvailableTasksIfCapacityIsAvailable.mock.calls.length >
            callsAfterPause
        )
      ).toBe(true);
      expect(resetInFlightTasksMock).toHaveBeenCalledTimes(1);
      pollingLifecycle.stop();
    });

    test('waits for the ES and SavedObjects services to be available again if they become unavailable during the startup task reconciliation', async () => {
      clock.restore();
      let resolveReconciliation: () => void = () => {};
      resetInFlightTasksMock.mockReturnValue(
        new Promise<void>((resolve) => {
          resolveReconciliation = resolve;
        })
      );
      const elasticsearchAndSOAvailability$ = new Subject<boolean>();
      const pollingLifecycle = new TaskPollingLifecycle({
        ...taskManagerOpts,
        config: { ...taskManagerOpts.config, poll_interval: 100 },
        elasticsearchAndSOAvailability$,
      });

      elasticsearchAndSOAvailability$.next(true);
      expect(
        await retryUntil(
          'reconciliation started',
          () => resetInFlightTasksMock.mock.calls.length > 0
        )
      ).toBe(true);
      elasticsearchAndSOAvailability$.next(false);

      resolveReconciliation();
      await delay(100);
      expect(mockTaskClaiming.claimAvailableTasksIfCapacityIsAvailable).not.toHaveBeenCalled();

      elasticsearchAndSOAvailability$.next(true);
      expect(
        await retryUntil(
          'polling started',
          () => mockTaskClaiming.claimAvailableTasksIfCapacityIsAvailable.mock.calls.length > 0
        )
      ).toBe(true);
      expect(resetInFlightTasksMock).toHaveBeenCalledTimes(1);
      pollingLifecycle.stop();
    });

    test('keeps the polling schedule when the ES and SavedObjects availability flaps', async () => {
      clock.restore();
      const elasticsearchAndSOAvailability$ = new Subject<boolean>();
      new TaskPollingLifecycle({ ...taskManagerOpts, elasticsearchAndSOAvailability$ });

      elasticsearchAndSOAvailability$.next(true);
      expect(
        await retryUntil(
          'polling started',
          () => mockTaskClaiming.claimAvailableTasksIfCapacityIsAvailable.mock.calls.length > 0
        )
      ).toBe(true);

      elasticsearchAndSOAvailability$.next(false);
      elasticsearchAndSOAvailability$.next(true);
      elasticsearchAndSOAvailability$.next(false);
      elasticsearchAndSOAvailability$.next(true);
      await delay(100);

      // a restarted poller would claim immediately instead of waiting for the next poll interval
      expect(mockTaskClaiming.claimAvailableTasksIfCapacityIsAvailable).toHaveBeenCalledTimes(1);
    });

    test('provides TaskClaiming with the capacity available when strategy = CLAIM_STRATEGY_MGET', () => {
      const elasticsearchAndSOAvailability$ = new Subject<boolean>();
      new TaskPollingLifecycle({
        ...taskManagerOpts,
        config: { ...taskManagerOpts.config, claim_strategy: CLAIM_STRATEGY_MGET },
        elasticsearchAndSOAvailability$,
        startingCapacity: 40,
      });

      const taskClaimingGetCapacity = (TaskClaiming as jest.Mock<TaskClaimingClass>).mock
        .calls[0][0].getAvailableCapacity;

      expect(taskClaimingGetCapacity()).toEqual(80);
      expect(taskClaimingGetCapacity('report')).toEqual(10);
      expect(taskClaimingGetCapacity('quickReport')).toEqual(10);
    });
  });

  describe('paused task ids', () => {
    test('passes the configured task ids to TaskClaiming', () => {
      new TaskPollingLifecycle({
        ...taskManagerOpts,
        config: {
          ...taskManagerOpts.config,
          execution_control: {
            ...taskManagerOpts.config.execution_control,
            paused_task_ids: ['held-1', 'held-2'],
          },
        },
        elasticsearchAndSOAvailability$: new Subject<boolean>(),
      });

      expect(
        (TaskClaiming as jest.Mock<TaskClaimingClass>).mock.calls[0][0].excludedTaskIds
      ).toEqual(['held-1', 'held-2']);
    });

    test('passes an empty list to TaskClaiming when no task ids are configured', () => {
      new TaskPollingLifecycle({
        ...taskManagerOpts,
        elasticsearchAndSOAvailability$: new Subject<boolean>(),
      });

      expect(
        (TaskClaiming as jest.Mock<TaskClaimingClass>).mock.calls[0][0].excludedTaskIds
      ).toEqual([]);
    });
  });

  describe('stop', () => {
    test('stops polling if stop() is called', async () => {
      clock.restore();
      const elasticsearchAndSOAvailability$ = new Subject<boolean>();
      const pollingLifecycle = new TaskPollingLifecycle({
        elasticsearchAndSOAvailability$,
        ...taskManagerOpts,
        config: {
          ...taskManagerOpts.config,
          poll_interval: 100,
        },
      });

      expect(mockTaskClaiming.claimAvailableTasksIfCapacityIsAvailable).toHaveBeenCalledTimes(0);
      elasticsearchAndSOAvailability$.next(true);

      await retryUntil(
        'polling started',
        () => mockTaskClaiming.claimAvailableTasksIfCapacityIsAvailable.mock.calls.length > 0
      );

      pollingLifecycle.stop();
      const callsAfterStop =
        mockTaskClaiming.claimAvailableTasksIfCapacityIsAvailable.mock.calls.length;

      await delay(300);
      expect(mockTaskClaiming.claimAvailableTasksIfCapacityIsAvailable).toHaveBeenCalledTimes(
        callsAfterStop
      );
    });

    test('does not begin polling if stopped while the startup task reconciliation is in flight', async () => {
      clock.restore();
      let resolveReconciliation: () => void = () => {};
      resetInFlightTasksMock.mockReturnValue(
        new Promise<void>((resolve) => {
          resolveReconciliation = resolve;
        })
      );
      const elasticsearchAndSOAvailability$ = new Subject<boolean>();
      const pollingLifecycle = new TaskPollingLifecycle({
        elasticsearchAndSOAvailability$,
        ...taskManagerOpts,
      });

      elasticsearchAndSOAvailability$.next(true);
      await retryUntil(
        'reconciliation started',
        () => resetInFlightTasksMock.mock.calls.length > 0
      );
      pollingLifecycle.stop();

      resolveReconciliation();
      await delay(100);
      expect(mockTaskClaiming.claimAvailableTasksIfCapacityIsAvailable).not.toHaveBeenCalled();
    });

    test('does not resume polling on ES and SavedObjects availability changes after stop() is called', async () => {
      clock.restore();
      const elasticsearchAndSOAvailability$ = new Subject<boolean>();
      const pollingLifecycle = new TaskPollingLifecycle({
        ...taskManagerOpts,
        config: { ...taskManagerOpts.config, poll_interval: 100 },
        elasticsearchAndSOAvailability$,
      });

      elasticsearchAndSOAvailability$.next(true);
      expect(
        await retryUntil(
          'polling started',
          () => mockTaskClaiming.claimAvailableTasksIfCapacityIsAvailable.mock.calls.length > 0
        )
      ).toBe(true);

      pollingLifecycle.stop();
      const callsAfterStop =
        mockTaskClaiming.claimAvailableTasksIfCapacityIsAvailable.mock.calls.length;
      elasticsearchAndSOAvailability$.next(false);
      elasticsearchAndSOAvailability$.next(true);

      await delay(300);
      expect(mockTaskClaiming.claimAvailableTasksIfCapacityIsAvailable).toHaveBeenCalledTimes(
        callsAfterStop
      );
    });
  });

  describe('execution control', () => {
    test('cancels all running tasks when execution is paused', () => {
      const executionControlService = taskExecutionControlServiceMock.create();
      const elasticsearchAndSOAvailability$ = new Subject<boolean>();
      const pollingLifecycle = new TaskPollingLifecycle({
        ...taskManagerOpts,
        executionControlService,
        elasticsearchAndSOAvailability$,
      });
      const cancelSpy = jest.spyOn(pollingLifecycle.pool, 'cancelRunningTasks');

      executionControlService.state.next({ paused: true, pausedTaskTypes: [] });

      expect(cancelSpy).toHaveBeenCalledTimes(1);
    });

    test('cancels only the newly paused task types', () => {
      const executionControlService = taskExecutionControlServiceMock.create();
      const elasticsearchAndSOAvailability$ = new Subject<boolean>();
      const pollingLifecycle = new TaskPollingLifecycle({
        ...taskManagerOpts,
        executionControlService,
        elasticsearchAndSOAvailability$,
      });
      const cancelByTypesSpy = jest.spyOn(pollingLifecycle.pool, 'cancelRunningTasksByTypes');

      executionControlService.state.next({ paused: false, pausedTaskTypes: ['foo'] });

      expect(cancelByTypesSpy).toHaveBeenCalledWith(['foo']);
    });

    test('does not cancel running tasks when execution is resumed', () => {
      const executionControlService = taskExecutionControlServiceMock.create({
        paused: true,
        pausedTaskTypes: [],
      });
      const elasticsearchAndSOAvailability$ = new Subject<boolean>();
      const pollingLifecycle = new TaskPollingLifecycle({
        ...taskManagerOpts,
        executionControlService,
        elasticsearchAndSOAvailability$,
      });
      const cancelSpy = jest.spyOn(pollingLifecycle.pool, 'cancelRunningTasks');

      executionControlService.state.next({ paused: false, pausedTaskTypes: [] });

      expect(cancelSpy).not.toHaveBeenCalled();
    });
  });

  describe('claimAvailableTasks', () => {
    test('should claim Available Tasks when there are available workers', async () => {
      const claimResult = {
        docs: [],
        stats: { tasksUpdated: 0, tasksConflicted: 0, tasksClaimed: 0 },
      };
      const logger = mockLogger();
      const taskClaiming = taskClaimingMock.create({});
      taskClaiming.claimAvailableTasksIfCapacityIsAvailable.mockImplementation(() =>
        Promise.resolve(asOk(claimResult))
      );

      const result = await claimAvailableTasks(taskClaiming, logger);
      expect(isOk(result)).toBeTruthy();
      expect((result as Ok<ClaimOwnershipResult>).value).toEqual(claimResult);

      expect(taskClaiming.claimAvailableTasksIfCapacityIsAvailable).toHaveBeenCalledTimes(1);
    });

    /**
     * This handles the case in which Elasticsearch has had inline script disabled.
     * This is achieved by setting the `script.allowed_types` flag on Elasticsearch to `none`
     */
    test('handles failure due to inline scripts being disabled', async () => {
      const logger = mockLogger();
      const taskClaiming = taskClaimingMock.create({});
      taskClaiming.claimAvailableTasksIfCapacityIsAvailable.mockImplementation(() => {
        const error = new Error(`fail`) as EsError;
        error.name = 'ResponseError';
        error.meta = {
          body: {
            error: {
              // @ts-ignore
              root_cause: [
                {
                  type: 'illegal_argument_exception',
                  reason: 'cannot execute [inline] scripts',
                },
              ],
              type: 'search_phase_execution_exception',
              reason: 'all shards failed',
              phase: 'query',
              grouped: true,
              failed_shards: [
                {
                  shard: 0,
                  index: '.kibana_task_manager_1',
                  node: '24A4QbjHSK6prvtopAKLKw',
                  reason: {
                    type: 'illegal_argument_exception',
                    reason: 'cannot execute [inline] scripts',
                  },
                },
              ],
              caused_by: {
                type: 'illegal_argument_exception',
                reason: 'cannot execute [inline] scripts',
                caused_by: {
                  type: 'illegal_argument_exception',
                  reason: 'cannot execute [inline] scripts',
                },
              },
            },
            status: 400,
          },
        };
        error.statusCode = 400;
        throw error;
      });

      const claimErr = await claimAvailableTasks(taskClaiming, logger);

      expect(isErr(claimErr)).toBeTruthy();
      expect((claimErr as Err<FillPoolResult>).error).toEqual(FillPoolResult.Failed);

      expect(logger.warn).toHaveBeenCalledTimes(1);
      expect(logger.warn).toHaveBeenCalledWith(
        `Task Manager cannot operate when inline scripts are disabled in Elasticsearch`
      );
    });
  });

  describe('workerUtilization events', () => {
    test('should emit event when polling is successful', async () => {
      clock.restore();
      mockTaskClaiming.claimAvailableTasksIfCapacityIsAvailable.mockImplementation(() =>
        Promise.resolve(
          asOk({
            docs: [],
            stats: { tasksUpdated: 0, tasksConflicted: 0, tasksClaimed: 0 },
          })
        )
      );
      const elasticsearchAndSOAvailability$ = new Subject<boolean>();
      const taskPollingLifecycle = new TaskPollingLifecycle({
        ...taskManagerOpts,
        elasticsearchAndSOAvailability$,
      });

      const emittedEvents: TaskLifecycleEvent[] = [];

      taskPollingLifecycle.events.subscribe((event: TaskLifecycleEvent) =>
        emittedEvents.push(event)
      );

      elasticsearchAndSOAvailability$.next(true);
      // flush the microtask queue so the startup task reconciliation
      // completes and the poller starts
      await new Promise((resolve) => setImmediate(resolve));
      expect(mockTaskClaiming.claimAvailableTasksIfCapacityIsAvailable).toHaveBeenCalled();
      await retryUntil('workerUtilizationEvent emitted', () => {
        return !!emittedEvents.find(
          (event: TaskLifecycleEvent) => event.id === 'workerUtilization'
        );
      });

      const workerUtilizationEvent = emittedEvents.find(
        (event: TaskLifecycleEvent) => event.id === 'workerUtilization'
      );
      expect(workerUtilizationEvent).toEqual({
        id: 'workerUtilization',
        type: 'TASK_MANAGER_STAT',
        event: { tag: 'ok', value: 0 },
      });
    });

    test('should set utilization to max when capacity is not fully reached but there are tasks left unclaimed', async () => {
      clock.restore();
      mockTaskClaiming.claimAvailableTasksIfCapacityIsAvailable.mockImplementation(() =>
        Promise.resolve(
          asOk({
            docs: [],
            stats: { tasksUpdated: 0, tasksConflicted: 0, tasksClaimed: 0, tasksLeftUnclaimed: 2 },
          })
        )
      );
      const elasticsearchAndSOAvailability$ = new Subject<boolean>();
      const taskPollingLifecycle = new TaskPollingLifecycle({
        ...taskManagerOpts,
        elasticsearchAndSOAvailability$,
      });

      const emittedEvents: TaskLifecycleEvent[] = [];

      taskPollingLifecycle.events.subscribe((event: TaskLifecycleEvent) =>
        emittedEvents.push(event)
      );

      elasticsearchAndSOAvailability$.next(true);
      // flush the microtask queue so the startup task reconciliation
      // completes and the poller starts
      await new Promise((resolve) => setImmediate(resolve));
      expect(mockTaskClaiming.claimAvailableTasksIfCapacityIsAvailable).toHaveBeenCalled();
      await retryUntil('workerUtilizationEvent emitted', () => {
        return !!emittedEvents.find(
          (event: TaskLifecycleEvent) => event.id === 'workerUtilization'
        );
      });

      const workerUtilizationEvent = emittedEvents.find(
        (event: TaskLifecycleEvent) => event.id === 'workerUtilization'
      );
      expect(workerUtilizationEvent).toEqual({
        id: 'workerUtilization',
        type: 'TASK_MANAGER_STAT',
        event: { tag: 'ok', value: 100 },
      });
    });

    test('should emit event when polling error occurs', async () => {
      clock.restore();
      mockTaskClaiming.claimAvailableTasksIfCapacityIsAvailable.mockImplementation(() => {
        throw new Error('booo');
      });
      const elasticsearchAndSOAvailability$ = new Subject<boolean>();
      const taskPollingLifecycle = new TaskPollingLifecycle({
        ...taskManagerOpts,
        elasticsearchAndSOAvailability$,
      });

      const emittedEvents: TaskLifecycleEvent[] = [];

      taskPollingLifecycle.events.subscribe((event: TaskLifecycleEvent) =>
        emittedEvents.push(event)
      );

      elasticsearchAndSOAvailability$.next(true);
      // flush the microtask queue so the startup task reconciliation
      // completes and the poller starts
      await new Promise((resolve) => setImmediate(resolve));
      expect(mockTaskClaiming.claimAvailableTasksIfCapacityIsAvailable).toHaveBeenCalled();
      await retryUntil('workerUtilizationEvent emitted', () => {
        return !!emittedEvents.find(
          (event: TaskLifecycleEvent) => event.id === 'workerUtilization'
        );
      });
    });
  });

  describe('capacity telemetry', () => {
    test('creates capacity metrics whose providers follow backpressure', () => {
      const errors$ = new Subject<Error>();
      const store = taskStoreMock.create({});
      (store as unknown as { errors$: Subject<Error> }).errors$ = errors$;
      new TaskPollingLifecycle({
        ...taskManagerOpts,
        taskStore: store,
        elasticsearchAndSOAvailability$: new Subject<boolean>(),
        startingCapacity: 20,
      });
      const { getConfiguredCapacity, getEffectiveCapacity } = (
        TaskManagerCapacityMetrics as jest.Mock
      ).mock.lastCall![0];

      expect(getConfiguredCapacity()).toEqual(20);
      expect(getEffectiveCapacity()).toEqual(20);

      errors$.next(SavedObjectsErrorHelpers.createTooManyRequestsError('a', 'b'));
      clock.tick(ADJUST_THROUGHPUT_INTERVAL);

      expect(getConfiguredCapacity()).toEqual(20);
      expect(getEffectiveCapacity()).toBeLessThan(20);
    });

    test('stops its capacity metrics when stopped', () => {
      const stop = jest.fn();
      (TaskManagerCapacityMetrics as jest.Mock).mockImplementationOnce(() => ({ stop }));
      const lifecycle = new TaskPollingLifecycle({
        ...taskManagerOpts,
        elasticsearchAndSOAvailability$: new Subject<boolean>(),
      });

      lifecycle.stop();

      expect(stop).toHaveBeenCalledTimes(1);
    });
  });

  describe('pollingLifecycleEvents events', () => {
    test('should emit success event when polling is successful', async () => {
      clock.restore();
      mockTaskClaiming.claimAvailableTasksIfCapacityIsAvailable.mockImplementation(() =>
        Promise.resolve(
          asOk({
            docs: [],
            stats: { tasksUpdated: 0, tasksConflicted: 0, tasksClaimed: 0 },
          })
        )
      );
      const elasticsearchAndSOAvailability$ = new Subject<boolean>();
      const taskPollingLifecycle = new TaskPollingLifecycle({
        ...taskManagerOpts,
        elasticsearchAndSOAvailability$,
      });

      const emittedEvents: TaskLifecycleEvent[] = [];

      taskPollingLifecycle.events.subscribe((event: TaskLifecycleEvent) =>
        emittedEvents.push(event)
      );

      elasticsearchAndSOAvailability$.next(true);
      // flush the microtask queue so the startup task reconciliation
      // completes and the poller starts
      await new Promise((resolve) => setImmediate(resolve));
      expect(mockTaskClaiming.claimAvailableTasksIfCapacityIsAvailable).toHaveBeenCalled();
      await retryUntil('pollingCycleEvent emitted', () => {
        return !!emittedEvents.find(
          (event: TaskLifecycleEvent) => event.type === TaskEventType.TASK_POLLING_CYCLE
        );
      });

      const pollingCycleEvent = emittedEvents.find(
        (event: TaskLifecycleEvent) => event.type === TaskEventType.TASK_POLLING_CYCLE
      );

      expect(pollingCycleEvent!.event).toEqual({
        tag: 'ok',
        value: {
          result: 'NoTasksClaimed',
          stats: {
            tasksUpdated: 0,
            tasksConflicted: 0,
            tasksClaimed: 0,
          },
        },
      });
    });

    test('should emit failure event when polling error occurs', async () => {
      clock.restore();
      mockTaskClaiming.claimAvailableTasksIfCapacityIsAvailable.mockImplementation(() => {
        throw new Error('booo');
      });
      const elasticsearchAndSOAvailability$ = new Subject<boolean>();
      const taskPollingLifecycle = new TaskPollingLifecycle({
        ...taskManagerOpts,
        elasticsearchAndSOAvailability$,
      });

      const emittedEvents: TaskLifecycleEvent[] = [];

      taskPollingLifecycle.events.subscribe((event: TaskLifecycleEvent) =>
        emittedEvents.push(event)
      );

      elasticsearchAndSOAvailability$.next(true);
      // flush the microtask queue so the startup task reconciliation
      // completes and the poller starts
      await new Promise((resolve) => setImmediate(resolve));
      expect(mockTaskClaiming.claimAvailableTasksIfCapacityIsAvailable).toHaveBeenCalled();
      await retryUntil('pollingCycleEvent emitted', () => {
        return !!emittedEvents.find(
          (event: TaskLifecycleEvent) => event.type === TaskEventType.TASK_POLLING_CYCLE
        );
      });

      const pollingCycleEvent = emittedEvents.find(
        (event: TaskLifecycleEvent) => event.type === TaskEventType.TASK_POLLING_CYCLE
      );

      expect(pollingCycleEvent!.event.tag).toEqual('err');
      expect(pollingCycleEvent!.event).toEqual({
        tag: 'err',
        error: new Error(`Failed to poll for work: booo`),
      });
    });

    test('should emit failure event when polling is successful but individual task errors reported', async () => {
      clock.restore();
      mockTaskClaiming.claimAvailableTasksIfCapacityIsAvailable.mockImplementation(() =>
        Promise.resolve(
          asOk({
            docs: [],
            stats: { tasksUpdated: 0, tasksConflicted: 0, tasksClaimed: 0, tasksErrors: 2 },
          })
        )
      );
      const elasticsearchAndSOAvailability$ = new Subject<boolean>();
      const taskPollingLifecycle = new TaskPollingLifecycle({
        ...taskManagerOpts,
        elasticsearchAndSOAvailability$,
      });

      const emittedEvents: TaskLifecycleEvent[] = [];

      taskPollingLifecycle.events.subscribe((event: TaskLifecycleEvent) =>
        emittedEvents.push(event)
      );

      elasticsearchAndSOAvailability$.next(true);
      // flush the microtask queue so the startup task reconciliation
      // completes and the poller starts
      await new Promise((resolve) => setImmediate(resolve));
      expect(mockTaskClaiming.claimAvailableTasksIfCapacityIsAvailable).toHaveBeenCalled();
      await retryUntil('pollingCycleEvent emitted', () => {
        return !!emittedEvents.find(
          (event: TaskLifecycleEvent) => event.type === TaskEventType.TASK_POLLING_CYCLE
        );
      });

      const pollingCycleEvent = emittedEvents.find(
        (event: TaskLifecycleEvent) => event.type === TaskEventType.TASK_POLLING_CYCLE
      );

      expect(pollingCycleEvent!.event).toEqual({
        tag: 'err',
        error: new Error(`Partially failed to poll for work: some tasks could not be claimed.`),
      });
    });
  });

  describe('pollingLifecycleEvents capacity and poll interval', () => {
    test('returns observables with initialized values', async () => {
      const elasticsearchAndSOAvailability$ = new Subject<boolean>();
      const taskPollingLifecycle = new TaskPollingLifecycle({
        ...taskManagerOpts,
        config: {
          ...taskManagerOpts.config,
          poll_interval: 2,
        },
        elasticsearchAndSOAvailability$,
      });

      elasticsearchAndSOAvailability$.next(true);

      const capacitySubscription = jest.fn();
      const pollIntervalSubscription = jest.fn();

      taskPollingLifecycle.capacityConfiguration$.subscribe(capacitySubscription);
      taskPollingLifecycle.pollIntervalConfiguration$.subscribe(pollIntervalSubscription);
      expect(capacitySubscription).toHaveBeenCalledTimes(1);
      expect(capacitySubscription).toHaveBeenNthCalledWith(1, 20);
      expect(pollIntervalSubscription).toHaveBeenCalledTimes(1);
      expect(pollIntervalSubscription).toHaveBeenNthCalledWith(1, 2);
    });
  });

  describe('enrichFakeRequest', () => {
    const buildMockTaskInstance = (): ConcreteTaskInstance => ({
      id: 'foo',
      taskType: 'bar',
      runAt: new Date(),
      scheduledAt: new Date(),
      startedAt: new Date(),
      retryAt: null,
      attempts: 0,
      params: {},
      state: {},
      status: 'idle' as ConcreteTaskInstance['status'],
      ownerId: null,
      traceparent: '',
    });

    test('stores the enrichFakeRequest option on the lifecycle instance', () => {
      const enrichFakeRequest = jest.fn();
      const elasticsearchAndSOAvailability$ = new Subject<boolean>();
      const lifecycle = new TaskPollingLifecycle({
        ...taskManagerOpts,
        elasticsearchAndSOAvailability$,
        enrichFakeRequest,
      });

      expect(
        (lifecycle as unknown as { enrichFakeRequest: typeof enrichFakeRequest }).enrichFakeRequest
      ).toBe(enrichFakeRequest);
    });

    test('forwards enrichFakeRequest to TaskManagerRunner when creating a runner for a task', () => {
      const enrichFakeRequest = jest.fn();
      const elasticsearchAndSOAvailability$ = new Subject<boolean>();
      const lifecycle = new TaskPollingLifecycle({
        ...taskManagerOpts,
        elasticsearchAndSOAvailability$,
        enrichFakeRequest,
      });

      (
        lifecycle as unknown as {
          createTaskRunnerForTask: (instance: ConcreteTaskInstance) => void;
        }
      ).createTaskRunnerForTask(buildMockTaskInstance());

      expect(TaskManagerRunner).toHaveBeenCalledTimes(1);
      expect(TaskManagerRunner).toHaveBeenCalledWith(
        expect.objectContaining({ enrichFakeRequest })
      );
    });
  });

  describe('claim nudge', () => {
    const claimResult = {
      docs: [],
      stats: { tasksUpdated: 0, tasksConflicted: 0, tasksClaimed: 0 },
    };

    // Drain chained microtasks without advancing sinon's fake timers
    const flushPromises = async (times: number = 10) => {
      for (let i = 0; i < times; i++) {
        await Promise.resolve();
      }
    };

    const claimCalls = () =>
      mockTaskClaiming.claimAvailableTasksIfCapacityIsAvailable.mock.calls.length;

    const startLifecycleWithNudge = async (config = taskManagerOpts.config) => {
      const errors$ = new Subject<Error>();
      const claimNudgeSubject = new Subject<void>();
      const taskStore = taskStoreMock.create({});
      Object.assign(taskStore, { errors$ });
      mockTaskClaiming.claimAvailableTasksIfCapacityIsAvailable.mockImplementation(() =>
        Promise.resolve(asOk(claimResult))
      );

      const elasticsearchAndSOAvailability$ = new Subject<boolean>();
      const lifecycle = new TaskPollingLifecycle({
        ...taskManagerOpts,
        config,
        taskStore,
        elasticsearchAndSOAvailability$,
        claimNudgeService: {
          claimNudge$: claimNudgeSubject.asObservable(),
        } as unknown as TaskManagerClaimNudgeService,
      });

      elasticsearchAndSOAvailability$.next(true);
      // let the startup reconciliation resolve and the initial poll cycle complete
      await flushPromises();
      // fire the deferred `setTimeout(() => subscribe(), 0)` that activates claimNudge$
      clock.tick(0);
      await flushPromises();

      return { errors$, claimNudgeSubject, lifecycle };
    };

    test('a claim nudge triggers an immediate claim cycle when there is no error backoff', async () => {
      const { claimNudgeSubject } = await startLifecycleWithNudge();
      const baseline = claimCalls();

      claimNudgeSubject.next();
      await flushPromises();

      expect(claimCalls()).toBe(baseline + 1);
    });

    test('allows a nudge after low utilization raises the managed interval', async () => {
      const { claimNudgeSubject } = await startLifecycleWithNudge({
        ...taskManagerOpts.config,
        poll_interval: 500,
      });
      clock.tick(ADJUST_THROUGHPUT_INTERVAL);
      await flushPromises();
      clock.tick(0);
      await flushPromises();
      expect(taskManagerLogger.debug).toHaveBeenCalledWith(
        'Task poller now using interval of 3000ms'
      );
      const baseline = claimCalls();
      claimNudgeSubject.next();
      await flushPromises();
      expect(claimCalls()).toBe(baseline + 1);
      clock.tick(499);
      await flushPromises();
      claimNudgeSubject.next();
      await flushPromises();
      expect(claimCalls()).toBe(baseline + 1);
      clock.tick(1);
      await flushPromises();
      // The held nudge runs without another notification or a regular 3s poll.
      expect(claimCalls()).toBe(baseline + 2);
    });

    test('suppresses nudges throughout partial recovery and resumes after backpressure clears', async () => {
      const { errors$, claimNudgeSubject } = await startLifecycleWithNudge();
      const baseline = claimCalls();

      // a qualifying error, flushed into the next error-count window, activates the backoff
      errors$.next(SavedObjectsErrorHelpers.createTooManyRequestsError('a', 'b'));
      clock.tick(ADJUST_THROUGHPUT_INTERVAL);
      await flushPromises();

      claimNudgeSubject.next();
      await flushPromises();
      expect(claimCalls()).toBe(baseline);
      expect(taskManagerLogger.debug).toHaveBeenCalledWith(
        'Ignoring claim nudge because task manager is backing off after Elasticsearch errors; the next regular poll cycle will claim the task'
      );

      // Partial capacity recovery does not re-enable nudges.
      for (let window = 1; window < BACKPRESSURE_HOLD_INTERVALS; window++) {
        clock.tick(ADJUST_THROUGHPUT_INTERVAL);
        await flushPromises();
        claimNudgeSubject.next();
        await flushPromises();
        expect(claimCalls()).toBe(baseline);
      }
      clock.tick(ADJUST_THROUGHPUT_INTERVAL);
      await flushPromises();
      claimNudgeSubject.next();
      await flushPromises();
      expect(claimCalls()).toBe(baseline + 1);
    });

    test('keeps nudges working while task runs fail on Elasticsearch', async () => {
      const { claimNudgeSubject, lifecycle } = await startLifecycleWithNudge();
      const backpressureEvents: TaskManagerBackpressure[] = [];
      lifecycle.events.subscribe((event) => {
        if (event.type === TaskEventType.TASK_MANAGER_BACKPRESSURE) {
          backpressureEvents.push(event as TaskManagerBackpressure);
        }
      });
      const { runFailed } = captureTaskRunEmitters(lifecycle);
      const esTimeout = () => new EsErrors.TimeoutError('Request timed out');

      runFailed('rule-1', esTimeout());
      runFailed('rule-2', esTimeout());
      runFailed('rule-3', esTimeout());
      clock.tick(ADJUST_THROUGHPUT_INTERVAL);
      await flushPromises();
      expect(backpressureEvents.pop()?.event).toEqual(
        asOk({ active: true, reason: 'task_run_es_errors' })
      );

      const baseline = claimCalls();
      claimNudgeSubject.next();
      await flushPromises();
      expect(claimCalls()).toBe(baseline + 1);
    });

    test('keeps nudges disabled when interval recovery outlasts capacity recovery', async () => {
      const { errors$, claimNudgeSubject, lifecycle } = await startLifecycleWithNudge({
        ...taskManagerOpts.config,
        poll_interval: 10_000,
      });
      const backpressureEvents: TaskManagerBackpressure[] = [];
      lifecycle.events.subscribe((event) => {
        if (event.type === TaskEventType.TASK_MANAGER_BACKPRESSURE) {
          backpressureEvents.push(event as TaskManagerBackpressure);
        }
      });
      for (let window = 0; window < 10; window++) {
        errors$.next(SavedObjectsErrorHelpers.createTooManyRequestsError('a', 'b'));
        clock.tick(ADJUST_THROUGHPUT_INTERVAL);
        await flushPromises();
      }
      // Capacity and the error hold recover before the poll interval returns to normal.
      for (let window = 0; window < 20; window++) {
        clock.tick(ADJUST_THROUGHPUT_INTERVAL);
        await flushPromises();
      }
      // The backpressure metric has cleared even though nudges are still suppressed.
      expect(backpressureEvents[backpressureEvents.length - 1].event).toEqual(
        asOk({ active: false, reason: null })
      );
      const baseline = claimCalls();
      claimNudgeSubject.next();
      await flushPromises();
      expect(claimCalls()).toBe(baseline);
    });

    test('discards an in-flight nudge when the claim reports a cluster block', async () => {
      const { errors$, claimNudgeSubject } = await startLifecycleWithNudge();
      let finishClaim = () => {};
      mockTaskClaiming.claimAvailableTasksIfCapacityIsAvailable.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finishClaim = () => {
              errors$.next(
                new BulkUpdateError({ statusCode: 403, type: 'cluster_block_exception' })
              );
              resolve(asOk(claimResult));
            };
          })
      );
      // A regular cycle is still running when the first eligible nudge arrives.
      clock.tick(taskManagerOpts.config.poll_interval);
      await flushPromises();
      const baseline = claimCalls();
      claimNudgeSubject.next();
      finishClaim();
      await flushPromises();
      clock.tick(1);
      await flushPromises();
      expect(claimCalls()).toBe(baseline);

      // Quiet windows during a sustained block do not reopen the nudge gate.
      for (let window = 0; window < 5; window++) {
        clock.tick(ADJUST_THROUGHPUT_INTERVAL);
        await flushPromises();
        claimNudgeSubject.next();
        await flushPromises();
        expect(claimCalls()).toBe(baseline);
      }
    });

    test('discards a throttled trailing nudge when Elasticsearch backpressure starts', async () => {
      const { errors$, claimNudgeSubject } = await startLifecycleWithNudge();
      const baseline = claimCalls();
      claimNudgeSubject.next();
      await flushPromises();
      clock.tick(100);
      claimNudgeSubject.next();
      errors$.next(new BulkUpdateError({ statusCode: 403, type: 'cluster_block_exception' }));
      clock.tick(400);
      await flushPromises();
      expect(claimCalls()).toBe(baseline + 1);
    });

    test('keeps polling through a sustained stream of throttled nudges', async () => {
      const { claimNudgeSubject } = await startLifecycleWithNudge({
        ...taskManagerOpts.config,
        poll_interval: 500,
      });
      const claimTimes: number[] = [];
      mockTaskClaiming.claimAvailableTasksIfCapacityIsAvailable.mockImplementation(async () => {
        claimTimes.push(Date.now());
        return asOk(claimResult);
      });
      for (let notification = 0; notification < 21; notification++) {
        clock.tick(100);
        await flushPromises();
        claimNudgeSubject.next();
        await flushPromises();
      }
      // The trailing and regular deadlines share one claim, even with a continuous nudge stream.
      expect(claimTimes).toEqual([100, 600, 1100, 1600, 2100]);
      clock.tick(500);
      await flushPromises();
      expect(claimTimes).toEqual([100, 600, 1100, 1600, 2100, 2600]);
    });

    test('throttles a burst of claim nudges down to one immediate claim cycle', async () => {
      const { claimNudgeSubject } = await startLifecycleWithNudge();
      const baseline = claimCalls();

      claimNudgeSubject.next();
      await flushPromises();
      claimNudgeSubject.next();
      claimNudgeSubject.next();
      await flushPromises();

      expect(claimCalls()).toBe(baseline + 1);

      // Inside the window, where neither a held nudge nor a regular cycle is due.
      clock.tick(250);
      await flushPromises();

      expect(claimCalls()).toBe(baseline + 1);
    });

    test('coalesces a trailing nudge and the regular 500ms claim without an extra follow-up', async () => {
      const { claimNudgeSubject } = await startLifecycleWithNudge({
        ...taskManagerOpts.config,
        poll_interval: 500,
      });
      const initialClaims = claimCalls();

      claimNudgeSubject.next();
      await flushPromises();
      claimNudgeSubject.next();
      await flushPromises();
      expect(claimCalls()).toBe(initialClaims + 1);

      let finishClaim = () => {};
      mockTaskClaiming.claimAvailableTasksIfCapacityIsAvailable.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finishClaim = () => resolve(asOk(claimResult));
          })
      );

      clock.tick(500);
      await flushPromises();

      expect(claimCalls()).toBe(initialClaims + 2);
      finishClaim();
      await flushPromises();
      clock.tick(1);
      await flushPromises();
      expect(claimCalls()).toBe(initialClaims + 2);
    });
  });

  describe('backpressure events', () => {
    const collectBackpressureEvents = (lifecycle: TaskPollingLifecycle) => {
      const events: TaskManagerBackpressure[] = [];
      lifecycle.events.subscribe((event) => {
        if (event.type === TaskEventType.TASK_MANAGER_BACKPRESSURE) {
          events.push(event as TaskManagerBackpressure);
        }
      });
      return events;
    };

    test('emits an active backpressure event with the ES-pressure reason when Elasticsearch errors', () => {
      const errors$ = new Subject<Error>();
      const store = taskStoreMock.create({});
      (store as unknown as { errors$: Subject<Error> }).errors$ = errors$;

      const lifecycle = new TaskPollingLifecycle({
        ...taskManagerOpts,
        taskStore: store,
        elasticsearchAndSOAvailability$: new Subject<boolean>(),
      });
      const events = collectBackpressureEvents(lifecycle);

      errors$.next(SavedObjectsErrorHelpers.createTooManyRequestsError('a', 'b'));
      clock.tick(ADJUST_THROUGHPUT_INTERVAL);

      const active = events
        .map((event) => (isOk(event.event) ? event.event.value : undefined))
        .filter((snapshot) => snapshot?.active);
      expect(active.length).toBeGreaterThan(0);
      expect(active[active.length - 1]).toMatchObject({
        active: true,
        reason: 'too_many_requests',
      });
    });

    test('emits an active backpressure event when a raw Elasticsearch request fails with 503', () => {
      const errors$ = new Subject<Error>();
      const store = taskStoreMock.create({});
      (store as unknown as { errors$: Subject<Error> }).errors$ = errors$;

      const lifecycle = new TaskPollingLifecycle({
        ...taskManagerOpts,
        taskStore: store,
        elasticsearchAndSOAvailability$: new Subject<boolean>(),
      });
      const events = collectBackpressureEvents(lifecycle);

      errors$.next(createEsResponseError(503));
      clock.tick(ADJUST_THROUGHPUT_INTERVAL);

      const active = events
        .map((event) => (isOk(event.event) ? event.event.value : undefined))
        .filter((snapshot) => snapshot?.active);
      expect(active.length).toBeGreaterThan(0);
      expect(active[active.length - 1]).toMatchObject({
        active: true,
        reason: 'es_unavailable',
      });
    });

    test('stays inactive when a raw Elasticsearch request fails without ES pressure', () => {
      const errors$ = new Subject<Error>();
      const store = taskStoreMock.create({});
      (store as unknown as { errors$: Subject<Error> }).errors$ = errors$;

      const lifecycle = new TaskPollingLifecycle({
        ...taskManagerOpts,
        taskStore: store,
        elasticsearchAndSOAvailability$: new Subject<boolean>(),
      });
      const events = collectBackpressureEvents(lifecycle);

      errors$.next(createEsResponseError(404));
      clock.tick(ADJUST_THROUGHPUT_INTERVAL);

      const anyActive = events.some((event) => isOk(event.event) && event.event.value.active);
      expect(anyActive).toBe(false);
    });

    test('stays inactive under the low-utilization poll-interval change (capacity-driven, not ES)', () => {
      const errors$ = new Subject<Error>();
      const store = taskStoreMock.create({});
      (store as unknown as { errors$: Subject<Error> }).errors$ = errors$;

      const lifecycle = new TaskPollingLifecycle({
        ...taskManagerOpts,
        taskStore: store,
        elasticsearchAndSOAvailability$: new Subject<boolean>(),
      });
      const events = collectBackpressureEvents(lifecycle);

      // No ES errors: advancing time exercises the managed-config loop without
      // reducing capacity, so backpressure must never report active.
      clock.tick(ADJUST_THROUGHPUT_INTERVAL);

      const anyActive = events.some((event) => isOk(event.event) && event.event.value.active);
      expect(anyActive).toBe(false);
    });

    test('stays continuously active across the idle windows of a sustained cluster block', () => {
      const errors$ = new Subject<Error>();
      const store = taskStoreMock.create({});
      (store as unknown as { errors$: Subject<Error> }).errors$ = errors$;

      const lifecycle = new TaskPollingLifecycle({
        ...taskManagerOpts,
        taskStore: store,
        elasticsearchAndSOAvailability$: new Subject<boolean>(),
      });
      const events = collectBackpressureEvents(lifecycle);

      const clusterBlockError = () =>
        new BulkUpdateError({ statusCode: 403, type: 'cluster_block_exception' });

      // A real block re-errors only ~once per 61s poll, so model one block error
      // followed by error-free windows within the hold.
      errors$.next(clusterBlockError());
      clock.tick(ADJUST_THROUGHPUT_INTERVAL);
      for (let i = 0; i < BACKPRESSURE_HOLD_INTERVALS - 1; i++) {
        clock.tick(ADJUST_THROUGHPUT_INTERVAL);
      }

      // Once active it must not flip back mid-block (one inactive snapshot is
      // expected at startup, before the block error arrives).
      const snapshots = events
        .map((event) => (isOk(event.event) ? event.event.value : undefined))
        .filter((snapshot): snapshot is NonNullable<typeof snapshot> => snapshot !== undefined);
      const activeStates = snapshots.map((snapshot) => snapshot.active);
      const firstActive = activeStates.indexOf(true);
      expect(firstActive).toBeGreaterThanOrEqual(0);
      expect(activeStates.slice(firstActive).every(Boolean)).toBe(true);
      expect(snapshots[snapshots.length - 1]).toMatchObject({
        active: true,
        reason: 'cluster_block',
      });
    });

    test('clears once the hold elapses with no further ES errors', () => {
      const errors$ = new Subject<Error>();
      const store = taskStoreMock.create({});
      (store as unknown as { errors$: Subject<Error> }).errors$ = errors$;

      const lifecycle = new TaskPollingLifecycle({
        ...taskManagerOpts,
        taskStore: store,
        elasticsearchAndSOAvailability$: new Subject<boolean>(),
      });
      const events = collectBackpressureEvents(lifecycle);

      errors$.next(new BulkUpdateError({ statusCode: 403, type: 'cluster_block_exception' }));
      // Advance well past the hold with no further errors so backpressure clears.
      for (let i = 0; i < BACKPRESSURE_HOLD_INTERVALS + 2; i++) {
        clock.tick(ADJUST_THROUGHPUT_INTERVAL);
      }

      const last = events
        .map((event) => (isOk(event.event) ? event.event.value : undefined))
        .filter((snapshot): snapshot is NonNullable<typeof snapshot> => snapshot !== undefined)
        .pop();
      expect(last).toMatchObject({ active: false, reason: null });
    });

    describe('task runs failing on Elasticsearch', () => {
      const createLifecycle = () => {
        const errors$ = new Subject<Error>();
        const store = taskStoreMock.create({});
        (store as unknown as { errors$: Subject<Error> }).errors$ = errors$;
        const lifecycle = new TaskPollingLifecycle({
          ...taskManagerOpts,
          taskStore: store,
          elasticsearchAndSOAvailability$: new Subject<boolean>(),
        });

        return { errors$, lifecycle, ...captureTaskRunEmitters(lifecycle) };
      };

      const snapshotsOf = (events: TaskManagerBackpressure[]) =>
        events
          .map((event) => (isOk(event.event) ? event.event.value : undefined))
          .filter((snapshot): snapshot is NonNullable<typeof snapshot> => snapshot !== undefined);

      const ruleTimeout = () =>
        new Error('Request timed out', { cause: new EsErrors.TimeoutError('Request timed out') });
      const esTimeout = () => new EsErrors.TimeoutError('Request timed out');

      test('reports task_run_es_errors without reducing capacity while its own requests succeed', () => {
        const { lifecycle, runFailed } = createLifecycle();
        const events = collectBackpressureEvents(lifecycle);
        const capacities: number[] = [];
        lifecycle.capacityConfiguration$.subscribe((capacity) => capacities.push(capacity));

        runFailed('rule-1', ruleTimeout());
        runFailed('rule-2', ruleTimeout());
        runFailed('rule-3', ruleTimeout());
        clock.tick(ADJUST_THROUGHPUT_INTERVAL * 3);

        expect(snapshotsOf(events).pop()).toEqual({ active: true, reason: 'task_run_es_errors' });
        expect(capacities.every((capacity) => capacity === taskManagerOpts.startingCapacity)).toBe(
          true
        );
      });

      test('keeps reporting task_run_es_errors when later runs are cancelled at their timeout', () => {
        const { lifecycle, runFailed } = createLifecycle();
        const events = collectBackpressureEvents(lifecycle);
        const cancelledSearch = () =>
          new Error('Search has been aborted due to cancelled execution');

        runFailed('rule-1', ruleTimeout());
        runFailed('rule-2', ruleTimeout());
        runFailed('rule-3', ruleTimeout());
        clock.tick(ADJUST_THROUGHPUT_INTERVAL);
        runFailed('rule-1', cancelledSearch());
        runFailed('rule-2', cancelledSearch());
        runFailed('rule-3', cancelledSearch());
        clock.tick(ADJUST_THROUGHPUT_INTERVAL);

        expect(snapshotsOf(events).pop()).toEqual({ active: true, reason: 'task_run_es_errors' });
      });

      test('stays inactive when task runs only succeed', () => {
        const { lifecycle, runSucceeded } = createLifecycle();
        const events = collectBackpressureEvents(lifecycle);

        for (let i = 0; i < 50; i++) {
          runSucceeded(`task-${i}`);
        }
        clock.tick(ADJUST_THROUGHPUT_INTERVAL);

        expect(snapshotsOf(events).some((snapshot) => snapshot.active)).toBe(false);
      });

      test('stays inactive when task runs fail without Elasticsearch-pressure errors', () => {
        const { lifecycle, runFailed } = createLifecycle();
        const events = collectBackpressureEvents(lifecycle);

        runFailed('rule-1', new Error('rule failed'));
        runFailed('rule-2', createEsResponseError(400));
        runFailed('rule-3', new EsErrors.RequestAbortedError('Request aborted'));
        clock.tick(ADJUST_THROUGHPUT_INTERVAL);

        expect(snapshotsOf(events).some((snapshot) => snapshot.active)).toBe(false);
      });

      test("keeps the reason of Task Manager's own errors, then falls back to task_run_es_errors", () => {
        const { errors$, lifecycle, runFailed } = createLifecycle();
        const events = collectBackpressureEvents(lifecycle);

        errors$.next(createEsResponseError(429));
        runFailed('rule-1', ruleTimeout());
        runFailed('rule-2', ruleTimeout());
        runFailed('rule-3', ruleTimeout());
        clock.tick(ADJUST_THROUGHPUT_INTERVAL);

        expect(snapshotsOf(events).pop()).toEqual({ active: true, reason: 'too_many_requests' });

        for (let i = 0; i < BACKPRESSURE_HOLD_INTERVALS + 2; i++) {
          clock.tick(ADJUST_THROUGHPUT_INTERVAL);
        }

        expect(snapshotsOf(events).pop()).toEqual({ active: true, reason: 'task_run_es_errors' });
      });

      test('ignores one-off task runs, which get a new id per run', () => {
        const { lifecycle, runFailed } = createLifecycle();
        const events = collectBackpressureEvents(lifecycle);
        const actionRun = {
          taskType: 'actions:.webhook',
          persistence: TaskPersistence.NonRecurring,
        };

        runFailed('action-1', esTimeout(), actionRun);
        runFailed('action-2', esTimeout(), actionRun);
        runFailed('action-3', esTimeout(), actionRun);
        clock.tick(ADJUST_THROUGHPUT_INTERVAL);

        expect(snapshotsOf(events).some((snapshot) => snapshot.active)).toBe(false);
      });

      test('does not let one-off task runs dilute the share of failing recurring tasks', () => {
        const { lifecycle, runFailed, runSucceeded } = createLifecycle();
        const events = collectBackpressureEvents(lifecycle);

        for (let i = 0; i < 100; i++) {
          runSucceeded(`action-${i}`, {
            taskType: 'actions:.webhook',
            persistence: TaskPersistence.NonRecurring,
          });
        }
        runFailed('rule-1', ruleTimeout());
        runFailed('rule-2', ruleTimeout());
        runFailed('rule-3', ruleTimeout());
        clock.tick(ADJUST_THROUGHPUT_INTERVAL);

        expect(snapshotsOf(events).pop()).toEqual({ active: true, reason: 'task_run_es_errors' });
      });

      describe('for non-rule tasks on long schedules', () => {
        const ONE_HOUR_MS = 60 * 60 * 1000;
        const deleteUnenrolledAgents = { taskType: 'fleet:delete-unenrolled-agents-task' };
        const automaticAgentUpgrade = { taskType: 'fleet:automatic-agent-upgrade-task' };
        const entityStoreResilience = { taskType: 'entity_store:v2:resilience_task' };

        test('reports task_run_es_errors when their Elasticsearch client requests fail', () => {
          const { lifecycle, runFailed } = createLifecycle();
          const events = collectBackpressureEvents(lifecycle);

          runFailed('fleet-1', esTimeout(), deleteUnenrolledAgents);
          runFailed('fleet-2', createEsResponseError(429), automaticAgentUpgrade);
          runFailed(
            'entity-store-1',
            new EsErrors.ConnectionError('connect ECONNREFUSED'),
            entityStoreResilience
          );
          clock.tick(ADJUST_THROUGHPUT_INTERVAL);

          expect(snapshotsOf(events).pop()).toEqual({
            active: true,
            reason: 'task_run_es_errors',
          });
        });

        test('reports each round of failures for the window only, then again on the next run', () => {
          const { lifecycle, runFailed } = createLifecycle();
          const events = collectBackpressureEvents(lifecycle);
          const failAll = () => {
            runFailed('fleet-1', esTimeout(), deleteUnenrolledAgents);
            runFailed('fleet-2', esTimeout(), automaticAgentUpgrade);
            runFailed('entity-store-1', esTimeout(), entityStoreResilience);
          };

          failAll();
          clock.tick(ADJUST_THROUGHPUT_INTERVAL);
          expect(snapshotsOf(events).pop()).toEqual({
            active: true,
            reason: 'task_run_es_errors',
          });

          clock.tick(TASK_RUN_ES_PRESSURE_WINDOW_MS);
          expect(snapshotsOf(events).pop()).toEqual({ active: false, reason: null });

          clock.tick(ONE_HOUR_MS - TASK_RUN_ES_PRESSURE_WINDOW_MS - ADJUST_THROUGHPUT_INTERVAL);
          failAll();
          clock.tick(ADJUST_THROUGHPUT_INTERVAL);
          expect(snapshotsOf(events).pop()).toEqual({
            active: true,
            reason: 'task_run_es_errors',
          });
        });

        test('does not add up failures that are further apart than the window', () => {
          const { lifecycle, runFailed } = createLifecycle();
          const events = collectBackpressureEvents(lifecycle);

          runFailed('fleet-1', esTimeout(), deleteUnenrolledAgents);
          clock.tick(TASK_RUN_ES_PRESSURE_WINDOW_MS);
          runFailed('fleet-2', esTimeout(), automaticAgentUpgrade);
          clock.tick(TASK_RUN_ES_PRESSURE_WINDOW_MS);
          runFailed('entity-store-1', esTimeout(), entityStoreResilience);
          clock.tick(ADJUST_THROUGHPUT_INTERVAL);

          expect(snapshotsOf(events).some((snapshot) => snapshot.active)).toBe(false);
        });
      });
    });
  });
});

type RetryableFunction = () => boolean;

const RETRY_UNTIL_DEFAULT_COUNT = 20;
const RETRY_UNTIL_DEFAULT_WAIT = 1000; // milliseconds

async function retryUntil(
  label: string,
  fn: RetryableFunction,
  count: number = RETRY_UNTIL_DEFAULT_COUNT,
  wait: number = RETRY_UNTIL_DEFAULT_WAIT
): Promise<boolean> {
  while (count > 0) {
    count--;

    if (fn()) return true;

    // eslint-disable-next-line no-console
    console.log(`attempt failed waiting for "${label}", attempts left: ${count}`);

    if (count === 0) return false;
    await delay(wait);
  }

  return false;
}

async function delay(millis: number) {
  await new Promise((resolve) => setTimeout(resolve, millis));
}
