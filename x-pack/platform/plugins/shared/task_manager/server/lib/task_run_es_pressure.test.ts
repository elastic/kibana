/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Subscription } from 'rxjs';
import { Subject } from 'rxjs';
import { ADJUST_THROUGHPUT_INTERVAL } from './create_managed_configuration';
import type { TaskRunOutcome } from './task_run_es_pressure';
import { TASK_RUN_ES_PRESSURE_WINDOW_MS, createTaskRunEsPressure$ } from './task_run_es_pressure';

describe('createTaskRunEsPressure$()', () => {
  let outcomes$: Subject<TaskRunOutcome>;
  let emitted: boolean[];
  let subscription: Subscription;

  const esFailure = (taskId: string) => outcomes$.next({ taskId, outcome: 'es_failure' });
  const failure = (taskId: string) => outcomes$.next({ taskId, outcome: 'failure' });
  const success = (taskId: string) => outcomes$.next({ taskId, outcome: 'success' });
  const latest = () => emitted[emitted.length - 1];

  beforeAll(() => {
    jest.useFakeTimers();
  });

  beforeEach(() => {
    outcomes$ = new Subject<TaskRunOutcome>();
    emitted = [];
    subscription = createTaskRunEsPressure$(outcomes$).subscribe((value) => emitted.push(value));
  });

  afterEach(() => subscription.unsubscribe());

  afterAll(() => jest.useRealTimers());

  test('starts inactive', () => {
    expect(emitted).toEqual([false]);
  });

  test('becomes active once three distinct tasks fail with an Elasticsearch-pressure error', () => {
    esFailure('task-1');
    esFailure('task-2');
    expect(latest()).toBe(false);

    esFailure('task-3');
    expect(emitted).toEqual([false, true]);
  });

  test('stays inactive when a single task fails repeatedly', () => {
    for (let i = 0; i < 10; i++) {
      esFailure('task-1');
      jest.advanceTimersByTime(ADJUST_THROUGHPUT_INTERVAL);
    }
    expect(emitted).toEqual([false]);
  });

  test('does not count failures without an Elasticsearch-pressure error', () => {
    failure('task-1');
    failure('task-2');
    failure('task-3');
    expect(emitted).toEqual([false]);
  });

  test('stays inactive while the failing tasks are under 10% of the tasks that ran', () => {
    for (let i = 0; i < 28; i++) {
      success(`healthy-${i}`);
    }
    esFailure('task-1');
    esFailure('task-2');
    esFailure('task-3');
    expect(latest()).toBe(false);
  });

  test('becomes active when the failing tasks reach 10% of the tasks that ran', () => {
    for (let i = 0; i < 27; i++) {
      success(`healthy-${i}`);
    }
    esFailure('task-1');
    esFailure('task-2');
    esFailure('task-3');
    expect(latest()).toBe(true);
  });

  test('clears once the failures fall out of the window', () => {
    esFailure('task-1');
    esFailure('task-2');
    esFailure('task-3');
    expect(latest()).toBe(true);

    jest.advanceTimersByTime(TASK_RUN_ES_PRESSURE_WINDOW_MS - ADJUST_THROUGHPUT_INTERVAL);
    expect(latest()).toBe(true);

    jest.advanceTimersByTime(ADJUST_THROUGHPUT_INTERVAL);
    expect(emitted).toEqual([false, true, false]);
  });

  test('stops counting a task once it succeeds', () => {
    esFailure('task-1');
    esFailure('task-2');
    esFailure('task-3');
    expect(latest()).toBe(true);

    success('task-1');
    expect(emitted).toEqual([false, true, false]);
  });

  test('keeps counting a task whose later runs fail without an Elasticsearch error', () => {
    esFailure('task-1');
    esFailure('task-2');
    esFailure('task-3');

    failure('task-1');
    failure('task-2');
    failure('task-3');
    expect(emitted).toEqual([false, true]);
  });

  test('stops counting a task whose last Elasticsearch failure left the window, even if it keeps failing', () => {
    esFailure('task-1');
    esFailure('task-2');
    esFailure('task-3');
    expect(latest()).toBe(true);

    for (let elapsed = 0; elapsed < TASK_RUN_ES_PRESSURE_WINDOW_MS;) {
      jest.advanceTimersByTime(ADJUST_THROUGHPUT_INTERVAL);
      elapsed += ADJUST_THROUGHPUT_INTERVAL;
      failure('task-1');
      failure('task-2');
      failure('task-3');
    }
    expect(latest()).toBe(false);
  });

  test('keeps counting tasks that time out on Elasticsearch at the default rule timeout', () => {
    const defaultRuleTimeoutMs = 5 * 60 * 1000;
    const schedulingDelayMs = 30 * 1000;
    for (let run = 0; run < 4; run++) {
      esFailure('task-1');
      esFailure('task-2');
      esFailure('task-3');
      jest.advanceTimersByTime(defaultRuleTimeoutMs + schedulingDelayMs);
    }
    expect(emitted).toEqual([false, true]);
  });

  test('keeps a task whose Elasticsearch failure is renewed when older failures expire', () => {
    esFailure('task-1');
    jest.advanceTimersByTime(TASK_RUN_ES_PRESSURE_WINDOW_MS / 2);
    esFailure('task-2');
    esFailure('task-3');
    esFailure('task-1');
    expect(latest()).toBe(true);

    jest.advanceTimersByTime(TASK_RUN_ES_PRESSURE_WINDOW_MS / 2 + ADJUST_THROUGHPUT_INTERVAL);
    expect(latest()).toBe(true);
  });

  test('keeps separate state for each subscription', () => {
    esFailure('task-1');
    esFailure('task-2');

    const lateEmitted: boolean[] = [];
    const lateSubscription = createTaskRunEsPressure$(outcomes$).subscribe((value) =>
      lateEmitted.push(value)
    );
    esFailure('task-3');

    expect(latest()).toBe(true);
    expect(lateEmitted).toEqual([false]);
    lateSubscription.unsubscribe();
  });
});
