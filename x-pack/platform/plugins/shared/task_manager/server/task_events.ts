/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { monitorEventLoopDelay, type IntervalHistogram } from 'perf_hooks';

import type { ConcreteTaskInstance, TaskTypeGroup } from './task';

import type { Result, Err } from './lib/result_type';
import type { ClaimAndFillPoolResult } from './lib/fill_pool';
import type { PollingError } from './polling';
import type { DecoratedError, TaskRunResult } from './task_running';
import type { EventLoopDelayConfig } from './config';
import type { TaskManagerMetrics } from './metrics/task_metrics_collector';
import type { BackpressureReason } from './lib/backpressure_reason';

export enum TaskPersistence {
  Recurring = 'recurring',
  NonRecurring = 'non_recurring',
}

export enum TaskEventType {
  TASK_CLAIM = 'TASK_CLAIM',
  TASK_MARK_RUNNING = 'TASK_MARK_RUNNING',
  TASK_RUN = 'TASK_RUN',
  TASK_RUN_REQUEST = 'TASK_RUN_REQUEST',
  TASK_POLLING_CYCLE = 'TASK_POLLING_CYCLE',
  TASK_MANAGER_METRIC = 'TASK_MANAGER_METRIC',
  TASK_MANAGER_STAT = 'TASK_MANAGER_STAT',
  TASK_MANAGER_BACKPRESSURE = 'TASK_MANAGER_BACKPRESSURE',
}

export interface TaskTiming {
  start: number;
  stop: number;
  /** Longest single event-loop delay during the run, in ms. */
  eventLoopBlockMs?: number;
  /** Sum of the event-loop delays longer than EVENT_LOOP_BLOCK_THRESHOLD_MS during the run, in ms. */
  eventLoopBlockedTotalMs?: number;
}
export type WithTaskTiming<T> = T & { timing: TaskTiming };
export type EventLoopBlockTiming = Pick<TaskTiming, 'eventLoopBlockMs' | 'eventLoopBlockedTotalMs'>;

/** Event-loop delays at or below this are normal loop activity and don't count as blocked time. */
export const EVENT_LOOP_BLOCK_THRESHOLD_MS = 100;
const EVENT_LOOP_SAMPLE_INTERVAL_MS = 10;
const NS_PER_MS = 1_000_000;

export function startTaskTimer(): () => TaskTiming {
  const start = Date.now();
  return () => ({ start, stop: Date.now() });
}

/**
 * Sums how far each sample above the block threshold exceeded the sampling interval, in ns.
 * The histogram has no sum, so samples with equal values are grouped by rank through `percentile()`.
 * Each `percentile()` call scans the histogram, so lookups are cached and each group's lowest rank
 * is found by galloping down from its highest one, costing about one lookup per distinct value.
 */
const sumBlockedNs = (histogram: IntervalHistogram): number => {
  const { count, max } = histogram;
  const thresholdNs = EVENT_LOOP_BLOCK_THRESHOLD_MS * NS_PER_MS;
  if (count === 0 || max <= thresholdNs) {
    return 0;
  }

  const valuesByRank = new Map<number, number>();
  const valueAtRank = (rank: number): number => {
    let value = valuesByRank.get(rank);
    if (value === undefined) {
      value = histogram.percentile((rank / count) * 100);
      valuesByRank.set(rank, value);
    }
    return value;
  };
  let totalNs = 0;
  let rank = count;
  while (rank >= 1) {
    const value = valueAtRank(rank);
    if (value <= thresholdNs) {
      break;
    }
    let highestRank = rank;
    let step = 1;
    let probeRank = rank - 1;
    while (probeRank >= 1 && valueAtRank(probeRank) >= value) {
      highestRank = probeRank;
      step *= 2;
      probeRank = rank - step;
    }
    let lowestRank = Math.max(probeRank + 1, 1);
    while (lowestRank < highestRank) {
      const middleRank = Math.floor((lowestRank + highestRank) / 2);
      if (valueAtRank(middleRank) >= value) {
        highestRank = middleRank;
      } else {
        lowestRank = middleRank + 1;
      }
    }
    totalNs += (rank - lowestRank + 1) * (value - EVENT_LOOP_SAMPLE_INTERVAL_MS * NS_PER_MS);
    rank = lowestRank - 1;
  }
  return totalNs;
};

/**
 * Starts event-loop delay (ELD) monitoring and returns a stop function.
 * The stop function disables the histogram and returns the longest delay and the total blocked
 * time in ms, or no values when monitoring is disabled.
 * It must be called exactly once — calling it disables the histogram as a side effect.
 */
export function startEventLoopMonitoring(
  eventLoopDelayConfig: EventLoopDelayConfig
): () => EventLoopBlockTiming {
  if (!eventLoopDelayConfig.monitor) {
    return () => ({});
  }
  const eldHistogram = monitorEventLoopDelay({ resolution: EVENT_LOOP_SAMPLE_INTERVAL_MS });
  eldHistogram.enable();
  return () => {
    eldHistogram.disable();
    return {
      eventLoopBlockMs: Math.round(eldHistogram.max / NS_PER_MS),
      eventLoopBlockedTotalMs: Math.round(sumBlockedNs(eldHistogram) / NS_PER_MS),
    };
  };
}

export interface TaskEvent<OkResult, ErrorResult, ID = string> {
  id?: ID;
  timing?: TaskTiming;
  type: TaskEventType;
  event: Result<OkResult, ErrorResult>;
}
export interface RanTask {
  task: ConcreteTaskInstance;
  persistence: TaskPersistence;
  result: TaskRunResult;
  isExpired: boolean;
  taskTypeGroup?: TaskTypeGroup;
}
export type ErroredTask = RanTask & {
  error: DecoratedError;
};

export type TaskMarkRunning = TaskEvent<ConcreteTaskInstance, Error>;
export type TaskRun = TaskEvent<RanTask, ErroredTask>;
export type TaskClaim = TaskEvent<ConcreteTaskInstance, Error>;
export type TaskRunRequest = TaskEvent<ConcreteTaskInstance, Error>;
export type TaskPollingCycle<T = string> = TaskEvent<ClaimAndFillPoolResult, PollingError<T>>;
export type TaskManagerMetric = TaskEvent<TaskManagerMetrics, Error>;

export type TaskManagerStats =
  | 'load'
  | 'pollingDelay'
  | 'claimDuration'
  | 'workerUtilization'
  | 'runDelay';
export type TaskManagerStat = TaskEvent<number, never, TaskManagerStats>;

/** Point-in-time snapshot of whether Task Manager is throttling because Elasticsearch is unhealthy, with the ES-pressure cause. */
export interface TaskManagerBackpressureStats {
  active: boolean;
  reason: BackpressureReason | null;
}
export type TaskManagerBackpressure = TaskEvent<TaskManagerBackpressureStats, never>;

export type OkResultOf<EventType> =
  EventType extends TaskEvent<infer OkResult, infer ErrorResult> ? OkResult : never;
export type ErrResultOf<EventType> =
  EventType extends TaskEvent<infer OkResult, infer ErrorResult> ? ErrorResult : never;

export function asTaskMarkRunningEvent(
  id: string,
  event: Result<ConcreteTaskInstance, Error>,
  timing?: TaskTiming
): TaskMarkRunning {
  return {
    id,
    type: TaskEventType.TASK_MARK_RUNNING,
    event,
    timing,
  };
}

export function asTaskRunEvent(
  id: string,
  event: Result<RanTask, ErroredTask>,
  timing?: TaskTiming
): TaskRun {
  return {
    id,
    type: TaskEventType.TASK_RUN,
    event,
    timing,
  };
}

export function asTaskClaimEvent(
  id: string,
  event: Result<ConcreteTaskInstance, Error>,
  timing?: TaskTiming
): TaskClaim {
  return {
    id,
    type: TaskEventType.TASK_CLAIM,
    event,
    timing,
  };
}

export function asTaskRunRequestEvent(
  id: string,
  // we only emit a TaskRunRequest event when it fails
  event: Err<Error>,
  timing?: TaskTiming
): TaskRunRequest {
  return {
    id,
    type: TaskEventType.TASK_RUN_REQUEST,
    event,
    timing,
  };
}

export function asTaskPollingCycleEvent<T = string>(
  event: Result<ClaimAndFillPoolResult, PollingError<T>>,
  timing?: TaskTiming
): TaskPollingCycle<T> {
  return {
    type: TaskEventType.TASK_POLLING_CYCLE,
    event,
    timing,
  };
}

export function asTaskManagerStatEvent(
  id: TaskManagerStats,
  event: Result<number, never>
): TaskManagerStat {
  return {
    id,
    type: TaskEventType.TASK_MANAGER_STAT,
    event,
  };
}

export function asTaskManagerMetricEvent(
  event: Result<TaskManagerMetrics, never>
): TaskManagerMetric {
  return {
    type: TaskEventType.TASK_MANAGER_METRIC,
    event,
  };
}

export function asTaskManagerBackpressureEvent(
  event: Result<TaskManagerBackpressureStats, never>
): TaskManagerBackpressure {
  return {
    type: TaskEventType.TASK_MANAGER_BACKPRESSURE,
    event,
  };
}

export function isTaskMarkRunningEvent(
  taskEvent: TaskEvent<unknown, unknown>
): taskEvent is TaskMarkRunning {
  return taskEvent.type === TaskEventType.TASK_MARK_RUNNING;
}
export function isTaskRunEvent(taskEvent: TaskEvent<unknown, unknown>): taskEvent is TaskRun {
  return taskEvent.type === TaskEventType.TASK_RUN;
}
export function isTaskClaimEvent(taskEvent: TaskEvent<unknown, unknown>): taskEvent is TaskClaim {
  return taskEvent.type === TaskEventType.TASK_CLAIM;
}
export function isTaskRunRequestEvent(
  taskEvent: TaskEvent<unknown, unknown>
): taskEvent is TaskRunRequest {
  return taskEvent.type === TaskEventType.TASK_RUN_REQUEST;
}
export function isTaskPollingCycleEvent<T = string>(
  taskEvent: TaskEvent<unknown, unknown>
): taskEvent is TaskPollingCycle<T> {
  return taskEvent.type === TaskEventType.TASK_POLLING_CYCLE;
}
export function isTaskManagerStatEvent(
  taskEvent: TaskEvent<unknown, unknown>
): taskEvent is TaskManagerStat {
  return taskEvent.type === TaskEventType.TASK_MANAGER_STAT;
}
export function isTaskManagerWorkerUtilizationStatEvent(
  taskEvent: TaskEvent<unknown, unknown>
): taskEvent is TaskManagerStat {
  return taskEvent.type === TaskEventType.TASK_MANAGER_STAT && taskEvent.id === 'workerUtilization';
}
export function isTaskManagerMetricEvent(
  taskEvent: TaskEvent<unknown, unknown>
): taskEvent is TaskManagerStat {
  return taskEvent.type === TaskEventType.TASK_MANAGER_METRIC;
}
export function isTaskManagerBackpressureEvent(
  taskEvent: TaskEvent<unknown, unknown>
): taskEvent is TaskManagerBackpressure {
  return taskEvent.type === TaskEventType.TASK_MANAGER_BACKPRESSURE;
}
