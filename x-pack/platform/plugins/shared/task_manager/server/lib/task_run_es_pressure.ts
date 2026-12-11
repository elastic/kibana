/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Observable } from 'rxjs';
import { defer, distinctUntilChanged, interval, map, merge, startWith } from 'rxjs';
import { ADJUST_THROUGHPUT_INTERVAL } from './create_managed_configuration';

// Long enough to keep counting a task between failures: Task Manager only re-runs a timed-out task once its
// retryAt has passed, up to 5m after the timeout, so a rule stuck at the default 5m timeout reports about every 9m.
export const TASK_RUN_ES_PRESSURE_WINDOW_MS = 10 * 60 * 1000;
export const TASK_RUN_ES_PRESSURE_MIN_TASKS = 3;
export const TASK_RUN_ES_PRESSURE_MIN_SHARE = 0.1;

export interface TaskRunOutcome {
  taskId: string;
  outcome: 'success' | 'es_failure' | 'failure';
}

const touch = (timestamps: Map<string, number>, taskId: string, now: number) => {
  timestamps.delete(taskId);
  timestamps.set(taskId, now);
};

const forgetExpired = (timestamps: Map<string, number>, now: number) => {
  for (const [taskId, at] of timestamps) {
    if (now - at < TASK_RUN_ES_PRESSURE_WINDOW_MS) {
      return;
    }
    timestamps.delete(taskId);
  }
};

/**
 * Emits whether task runs are failing on Elasticsearch: of the distinct tasks that finished a run in the
 * trailing window, at least `TASK_RUN_ES_PRESSURE_MIN_TASKS` and `TASK_RUN_ES_PRESSURE_MIN_SHARE` of them
 * failed with an Elasticsearch-pressure error in that window and have not succeeded since.
 */
export function createTaskRunEsPressure$(
  taskRunOutcomes$: Observable<TaskRunOutcome>
): Observable<boolean> {
  return defer(() => {
    // Re-inserted on every update, so both maps stay ordered oldest first and expired entries are at the front.
    const lastRunAt = new Map<string, number>();
    // A failure without an Elasticsearch error keeps the entry: a run cancelled at its timeout often races
    // the Elasticsearch request timeout and says nothing about Elasticsearch having recovered.
    const lastEsFailureAt = new Map<string, number>();

    return merge(taskRunOutcomes$, interval(ADJUST_THROUGHPUT_INTERVAL).pipe(map(() => null))).pipe(
      map((next) => {
        const now = Date.now();
        if (next !== null) {
          touch(lastRunAt, next.taskId, now);
          if (next.outcome === 'es_failure') {
            touch(lastEsFailureAt, next.taskId, now);
          } else if (next.outcome === 'success') {
            lastEsFailureAt.delete(next.taskId);
          }
        }
        forgetExpired(lastRunAt, now);
        forgetExpired(lastEsFailureAt, now);
        return (
          lastEsFailureAt.size >= TASK_RUN_ES_PRESSURE_MIN_TASKS &&
          lastEsFailureAt.size / lastRunAt.size >= TASK_RUN_ES_PRESSURE_MIN_SHARE
        );
      }),
      startWith(false),
      distinctUntilChanged()
    );
  });
}
