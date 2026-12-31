/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { JsonObject } from '@kbn/utility-types';
import { get, pick } from 'lodash';
import stats from 'stats-lite';
import type { Observable } from 'rxjs';
import { combineLatest, filter, map, startWith } from 'rxjs';
import type { AdHocTaskCounter } from '../lib/adhoc_task_counter';
import type { BackpressureReason } from '../lib/backpressure_reason';
import { mapOk, unwrap } from '../lib/result_type';
import type { TaskLifecycleEvent, TaskPollingLifecycle } from '../polling_lifecycle';
import type { ConcreteTaskInstance } from '../task';
import type { TaskRun, TaskTiming } from '../task_events';
import {
  isTaskManagerBackpressureEvent,
  isTaskManagerWorkerUtilizationStatEvent,
  isTaskRunEvent,
} from '../task_events';
import type { MonitoredStat } from './monitoring_stats_stream';
import type { AggregatedStat, AggregatedStatProvider } from '../lib/runtime_statistics_aggregator';
import { createRunningAveragedStat } from './task_run_calculators';
import { WORKER_UTILIZATION_RUNNING_AVERAGE_WINDOW_SIZE_MS } from '../config';

export interface PublicBackgroundTaskUtilizationStat extends JsonObject {
  load: number;
  es_backpressure_active: number;
}

export interface BackgroundTaskUtilizationStat extends PublicBackgroundTaskUtilizationStat {
  adhoc: AdhocTaskStat;
  recurring: TaskStat;
  es_backpressure_reason: BackpressureReason | null;
}

interface TaskStat extends JsonObject {
  ran: {
    service_time: {
      actual: number; // total service time for running recurring tasks
      adjusted: number; // total service time adjusted for polling interval
      task_counter: number; // recurring tasks counter, only increases for the lifetime of the process
    };
  };
}

interface AdhocTaskStat extends TaskStat {
  created: {
    counter: number; // counter for number of ad hoc tasks created
  };
}

export function createBackgroundTaskUtilizationAggregator(
  taskPollingLifecycle: TaskPollingLifecycle,
  adHocTaskCounter: AdHocTaskCounter,
  pollInterval: number,
  workerUtilizationRunningAverageWindowSize?: number
): AggregatedStatProvider<BackgroundTaskUtilizationStat> {
  const workerUtilizationWindowSize =
    workerUtilizationRunningAverageWindowSize ??
    WORKER_UTILIZATION_RUNNING_AVERAGE_WINDOW_SIZE_MS / pollInterval;

  const taskRunEventToAdhocStat = createTaskRunEventToAdhocStat();
  const taskRunAdhocEvents$: Observable<Pick<BackgroundTaskUtilizationStat, 'adhoc'>> =
    taskPollingLifecycle.events.pipe(
      filter((taskEvent: TaskLifecycleEvent) => isTaskRunEvent(taskEvent) && hasTiming(taskEvent)),
      map((taskEvent: TaskLifecycleEvent) => ({
        taskEvent,
        ...unwrap((taskEvent as TaskRun).event),
      })),
      filter(({ task }) => get(task, 'schedule.interval', null) == null),
      map(({ taskEvent }) => {
        return taskRunEventToAdhocStat(taskEvent.timing!, adHocTaskCounter, pollInterval);
      })
    );

  const taskRunEventToRecurringStat = createTaskRunEventToRecurringStat();
  const taskRunRecurringEvents$: Observable<Pick<BackgroundTaskUtilizationStat, 'recurring'>> =
    taskPollingLifecycle.events.pipe(
      filter((taskEvent: TaskLifecycleEvent) => isTaskRunEvent(taskEvent) && hasTiming(taskEvent)),
      map((taskEvent: TaskLifecycleEvent) => ({
        taskEvent,
        ...unwrap((taskEvent as TaskRun).event),
      })),
      filter(({ task }) => get(task, 'schedule.interval', null) != null),
      map(({ taskEvent, task }) => {
        return taskRunEventToRecurringStat(taskEvent.timing!, task, pollInterval);
      })
    );

  const taskManagerUtilizationEventToLoadStat = createTaskRunEventToLoadStat(
    workerUtilizationWindowSize
  );

  const taskManagerWorkerUtilizationEvent$: Observable<
    Pick<BackgroundTaskUtilizationStat, 'load'>
  > = taskPollingLifecycle.events.pipe(
    filter(isTaskManagerWorkerUtilizationStatEvent),
    map((taskEvent: TaskLifecycleEvent) => taskEvent.event),
    map(mapOk((num: number) => taskManagerUtilizationEventToLoadStat(num)))
  );

  const taskManagerBackpressureEvent$: Observable<
    Pick<BackgroundTaskUtilizationStat, 'es_backpressure_active' | 'es_backpressure_reason'>
  > = taskPollingLifecycle.events.pipe(
    filter(isTaskManagerBackpressureEvent),
    map((taskEvent) => {
      const { active, reason } = unwrap(taskEvent.event);
      return { es_backpressure_active: active ? 1 : 0, es_backpressure_reason: reason };
    })
  );

  return combineLatest([
    taskRunAdhocEvents$.pipe(
      startWith({
        adhoc: {
          created: {
            counter: 0,
          },
          ran: {
            service_time: {
              actual: 0,
              adjusted: 0,
              task_counter: 0,
            },
          },
        },
      })
    ),
    taskRunRecurringEvents$.pipe(
      startWith({
        recurring: {
          ran: {
            service_time: {
              actual: 0,
              adjusted: 0,
              task_counter: 0,
            },
          },
        },
      })
    ),
    taskManagerWorkerUtilizationEvent$.pipe(
      startWith({
        load: 0,
      })
    ),
    taskManagerBackpressureEvent$.pipe(
      startWith({
        es_backpressure_active: 0,
        es_backpressure_reason: null,
      })
    ),
  ]).pipe(
    map(
      ([adhoc, recurring, load, backpressure]: [
        Pick<BackgroundTaskUtilizationStat, 'adhoc'>,
        Pick<BackgroundTaskUtilizationStat, 'recurring'>,
        Pick<BackgroundTaskUtilizationStat, 'load'>,
        Pick<BackgroundTaskUtilizationStat, 'es_backpressure_active' | 'es_backpressure_reason'>,
      ]) => {
        return {
          key: 'utilization',
          value: {
            ...adhoc,
            ...recurring,
            ...load,
            ...backpressure,
          },
        } as AggregatedStat<BackgroundTaskUtilizationStat>;
      }
    )
  );
}

function hasTiming(taskEvent: TaskLifecycleEvent) {
  return !!taskEvent?.timing;
}

interface SummarizeUtilizationStatsOpts {
  lastUpdate: string;
  monitoredStats: MonitoredStat<BackgroundTaskUtilizationStat> | undefined;
  isInternal: boolean;
}

interface SummarizeUtilizationStatsResult {
  last_update: string;
  stats:
    | MonitoredStat<BackgroundTaskUtilizationStat>
    | MonitoredStat<PublicBackgroundTaskUtilizationStat>
    | null;
}

export function summarizeUtilizationStats({
  lastUpdate,
  monitoredStats,
  isInternal,
}: SummarizeUtilizationStatsOpts): SummarizeUtilizationStatsResult {
  const utilizationStats = monitoredStats?.value;

  if (!monitoredStats || !utilizationStats) {
    return { last_update: lastUpdate, stats: null };
  }

  return {
    last_update: lastUpdate,
    stats: {
      timestamp: monitoredStats.timestamp,
      value: isInternal
        ? utilizationStats
        : pick(utilizationStats, 'load', 'es_backpressure_active'),
    },
  };
}

function createTaskRunEventToAdhocStat() {
  let createdCounter = 0;
  let actualCounter = 0;
  let adjustedCounter = 0;
  let taskCounter = 0;
  return (
    timing: TaskTiming,
    adHocTaskCounter: AdHocTaskCounter,
    pollInterval: number
  ): Pick<BackgroundTaskUtilizationStat, 'adhoc'> => {
    const { duration, adjusted } = getServiceTimeStats(timing, pollInterval);
    const created = adHocTaskCounter.count;
    adHocTaskCounter.reset();
    return {
      adhoc: {
        created: {
          counter: (createdCounter += created),
        },
        ran: {
          service_time: {
            actual: (actualCounter += duration),
            adjusted: (adjustedCounter += adjusted),
            task_counter: (taskCounter += 1),
          },
        },
      },
    };
  };
}

function createTaskRunEventToRecurringStat() {
  let actualCounter = 0;
  let adjustedCounter = 0;
  let taskCounter = 0;
  return (
    timing: TaskTiming,
    task: ConcreteTaskInstance,
    pollInterval: number
  ): Pick<BackgroundTaskUtilizationStat, 'recurring'> => {
    const { duration, adjusted } = getServiceTimeStats(timing, pollInterval);
    return {
      recurring: {
        ran: {
          service_time: {
            actual: (actualCounter += duration),
            adjusted: (adjustedCounter += adjusted),
            task_counter: (taskCounter += 1),
          },
        },
      },
    };
  };
}

function createTaskRunEventToLoadStat(workerUtilizationRunningAverageWindowSize: number) {
  const loadQueue = createRunningAveragedStat<number>(workerUtilizationRunningAverageWindowSize);
  return (load: number): Pick<BackgroundTaskUtilizationStat, 'load'> => {
    const historicalLoad = loadQueue(load);
    return {
      load: stats.mean(historicalLoad),
    };
  };
}

function getServiceTimeStats(timing: TaskTiming, pollInterval: number) {
  const duration = timing!.stop - timing!.start;
  const adjusted = Math.ceil(duration / pollInterval) * pollInterval;
  return { duration, adjusted };
}
