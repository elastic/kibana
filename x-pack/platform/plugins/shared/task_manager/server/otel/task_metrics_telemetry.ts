/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  type Attributes,
  type Counter,
  type Histogram,
  type ObservableGauge,
  metrics,
  ValueType,
} from '@opentelemetry/api';
import { BACKPRESSURE_REASONS, type BackpressureReason } from '../lib/backpressure_reason';
import { getTaskTypeGroup } from '../metrics/lib';
import type { TaskManagerMetrics } from '../metrics/task_metrics_collector';
import { EVENT_LOOP_BLOCK_THRESHOLD_MS } from '../task_events';

const ATTR_TASK_TYPE = 'kibana.task.type';
const ATTR_TASK_TYPE_GROUP = 'kibana.task.type_group';
const ATTR_TASK_STATUS = 'kibana.task.status';
const ATTR_ERROR_TYPE = 'error.type';
const ATTR_CLAIM_STATUS = 'kibana.task_manager.claim.status';
const ATTR_BACKPRESSURE_REASON = 'kibana.task_manager.backpressure.reason';

// 1.8s is the threshold of the existing claim-delayed SLO
const CLAIM_DURATION_BUCKETS_SECONDS = [0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 1.8, 2.5, 5, 10, 30];
const DELAY_BUCKETS_SECONDS = [1, 5, 10, 30, 60, 120, 300, 600, 1800, 3600, 5400];
const EVENT_LOOP_BLOCKED_BUCKETS_SECONDS = [0.1, 0.5, 1, 2, 5, 10, 30, 60, 120, 300, 600];

export type TaskStatus = 'success' | 'error';
export type TaskErrorType = 'user' | 'framework';
export type TaskClaimStatus = 'success' | 'error';

export interface TaskRunRecord {
  taskType: string;
  taskTypeGroup?: string;
  success: boolean;
  /** Only meaningful when `success` is false. */
  errorType?: TaskErrorType;
  timedOut: boolean;
  rescheduledFailure: boolean;
  /** Omitted when event-loop monitoring is disabled. */
  eventLoopBlockedTotalMs?: number;
}

export interface TaskClaimRecord {
  success: boolean;
  durationMs?: number;
}

export interface TaskBackpressureRecord {
  active: boolean;
  reason: BackpressureReason | null;
}

/** Only the `actions` and `alerting` groups are reported, matching the existing `by_type` rollups. */
const getTaskTypeAttributes = (taskType: string, taskTypeGroup?: string): Attributes => {
  const group = getTaskTypeGroup(taskTypeGroup);
  return {
    [ATTR_TASK_TYPE]: taskType,
    ...(group ? { [ATTR_TASK_TYPE_GROUP]: group } : {}),
  };
};

class TaskManagerMetricsTelemetry {
  private readonly meter = metrics.getMeter('kibana.task_manager');

  private readonly taskExecutionCounter: Counter<Attributes>;
  private readonly taskExecutionTimeoutCounter: Counter<Attributes>;
  private readonly taskExecutionRescheduledFailureCounter: Counter<Attributes>;
  private readonly taskExecutionDelayHistogram: Histogram<Attributes>;
  private readonly taskExecutionEventLoopBlockedHistogram: Histogram<Attributes>;
  private readonly taskClaimCounter: Counter<Attributes>;
  private readonly taskClaimDurationHistogram: Histogram<Attributes>;
  private readonly taskClaimAgeGauge: ObservableGauge<Attributes>;
  private readonly taskOverdueCountGauge: ObservableGauge<Attributes>;
  private readonly taskOverdueMaxDelayGauge: ObservableGauge<Attributes>;
  private readonly backpressureActiveGauge: ObservableGauge<Attributes>;
  private readonly backpressureReasonGauge: ObservableGauge<Attributes>;

  private lastClaimTimeSeconds?: number;
  private overdueCount?: number;
  private overdueMaxDelaySeconds?: number;
  private backpressure: TaskBackpressureRecord = { active: false, reason: null };

  constructor() {
    this.taskExecutionCounter = this.meter.createCounter('kibana.task.execution.count', {
      description: 'Number of task executions, by task type and outcome.',
      unit: '{execution}',
      valueType: ValueType.INT,
    });
    this.taskExecutionTimeoutCounter = this.meter.createCounter(
      'kibana.task.execution.timeout.count',
      {
        description: 'Number of task executions that exceeded their timeout.',
        unit: '{execution}',
        valueType: ValueType.INT,
      }
    );
    this.taskExecutionRescheduledFailureCounter = this.meter.createCounter(
      'kibana.task.execution.rescheduled_failure.count',
      {
        description: 'Number of failed task executions that were rescheduled for retry.',
        unit: '{execution}',
        valueType: ValueType.INT,
      }
    );
    this.taskExecutionDelayHistogram = this.meter.createHistogram('kibana.task.execution.delay', {
      description: 'Delay between when a task was scheduled to run and when it started running.',
      unit: 's',
      valueType: ValueType.DOUBLE,
      advice: { explicitBucketBoundaries: DELAY_BUCKETS_SECONDS },
    });
    this.taskExecutionEventLoopBlockedHistogram = this.meter.createHistogram(
      'kibana.task.execution.event_loop.blocked_duration',
      {
        description: `Total time the event loop was blocked by delays longer than ${EVENT_LOOP_BLOCK_THRESHOLD_MS} ms while a task execution was running. Measured process-wide, so concurrent executions share it.`,
        unit: 's',
        valueType: ValueType.DOUBLE,
        advice: { explicitBucketBoundaries: EVENT_LOOP_BLOCKED_BUCKETS_SECONDS },
      }
    );
    this.taskClaimCounter = this.meter.createCounter('kibana.task_manager.claim.count', {
      description: 'Number of task claim cycles, by outcome.',
      unit: '{claim}',
      valueType: ValueType.INT,
    });
    this.taskClaimDurationHistogram = this.meter.createHistogram(
      'kibana.task_manager.claim.duration',
      {
        description: 'Duration of task claim cycles.',
        unit: 's',
        valueType: ValueType.DOUBLE,
        advice: { explicitBucketBoundaries: CLAIM_DURATION_BUCKETS_SECONDS },
      }
    );
    this.taskClaimAgeGauge = this.meter.createObservableGauge('kibana.task_manager.claim.age', {
      description: 'Time since the most recent task claim cycle, successful or not.',
      unit: 's',
      valueType: ValueType.DOUBLE,
    });
    this.taskOverdueCountGauge = this.meter.createObservableGauge('kibana.task.overdue.count', {
      description: 'Number of tasks currently overdue.',
      unit: '{task}',
      valueType: ValueType.INT,
    });
    this.taskOverdueMaxDelayGauge = this.meter.createObservableGauge(
      'kibana.task.overdue.max_delay',
      {
        description:
          'How long the most overdue task has been overdue, in 10 second resolution; 0 when no tasks are overdue.',
        unit: 's',
        valueType: ValueType.INT,
      }
    );
    this.backpressureActiveGauge = this.meter.createObservableGauge(
      'kibana.task_manager.backpressure.active',
      {
        description: 'Whether task claiming is currently under backpressure (1) or not (0).',
        unit: '1',
        valueType: ValueType.INT,
      }
    );
    this.backpressureReasonGauge = this.meter.createObservableGauge(
      'kibana.task_manager.backpressure.reason',
      {
        description:
          'Whether each backpressure reason is the current one (1) or not (0); every reason is reported.',
        unit: '1',
        valueType: ValueType.INT,
      }
    );

    this.taskClaimAgeGauge.addCallback((result) => {
      // nothing is reported until the first claim cycle completes
      if (this.lastClaimTimeSeconds != null) {
        result.observe(Date.now() / 1000 - this.lastClaimTimeSeconds);
      }
    });
    this.taskOverdueCountGauge.addCallback((result) => {
      // nothing is reported for the overdue gauges until overdue tasks are first counted
      if (this.overdueCount != null) {
        result.observe(this.overdueCount);
      }
    });
    this.taskOverdueMaxDelayGauge.addCallback((result) => {
      if (this.overdueMaxDelaySeconds != null) {
        result.observe(this.overdueMaxDelaySeconds);
      }
    });
    // Observable gauges keep exporting the last value of every attribute set they have
    // observed under cumulative temporality, so every reason is always observed.
    this.backpressureActiveGauge.addCallback((result) => {
      result.observe(this.backpressure.active ? 1 : 0);
    });
    this.backpressureReasonGauge.addCallback((result) => {
      const { active, reason } = this.backpressure;
      for (const candidate of BACKPRESSURE_REASONS) {
        result.observe(active && reason === candidate ? 1 : 0, {
          [ATTR_BACKPRESSURE_REASON]: candidate,
        });
      }
    });
  }

  /** Records the outcome of a single task execution. */
  recordTaskRun({
    taskType,
    taskTypeGroup,
    success,
    errorType,
    timedOut,
    rescheduledFailure,
    eventLoopBlockedTotalMs,
  }: TaskRunRecord) {
    const typeAttributes = getTaskTypeAttributes(taskType, taskTypeGroup);
    const status: TaskStatus = success ? 'success' : 'error';
    this.taskExecutionCounter.add(1, {
      ...typeAttributes,
      [ATTR_TASK_STATUS]: status,
      ...(!success && errorType ? { [ATTR_ERROR_TYPE]: errorType } : {}),
    });

    if (timedOut) {
      this.taskExecutionTimeoutCounter.add(1, typeAttributes);
    }
    if (!success && rescheduledFailure) {
      this.taskExecutionRescheduledFailureCounter.add(1, typeAttributes);
    }
    if (eventLoopBlockedTotalMs != null) {
      this.taskExecutionEventLoopBlockedHistogram.record(
        eventLoopBlockedTotalMs / 1000,
        typeAttributes
      );
    }
  }

  /** Records how long a task waited past its scheduled time before it started running. */
  recordTaskRunDelay(delaySeconds: number) {
    this.taskExecutionDelayHistogram.record(delaySeconds);
  }

  /** Records the outcome and duration of a single task claim cycle. */
  recordTaskClaim({ success, durationMs }: TaskClaimRecord) {
    this.lastClaimTimeSeconds = Date.now() / 1000;
    const status: TaskClaimStatus = success ? 'success' : 'error';
    this.taskClaimCounter.add(1, { [ATTR_CLAIM_STATUS]: status });
    if (durationMs != null) {
      this.taskClaimDurationHistogram.record(durationMs / 1000);
    }
  }

  /** Replaces the overdue task snapshot with the latest Elasticsearch aggregation result. */
  recordTaskOverdue({ total }: TaskManagerMetrics['numOverdueTasks']) {
    let count = 0;
    let maxDelaySeconds = 0;
    for (const { key, doc_count: docCount } of total ?? []) {
      if (docCount > 0) {
        count += docCount;
        maxDelaySeconds = Math.max(maxDelaySeconds, parseInt(`${key}`, 10));
      }
    }
    this.overdueCount = count;
    this.overdueMaxDelaySeconds = maxDelaySeconds;
  }

  /** Updates the current backpressure state reported by the backpressure gauges. */
  recordTaskBackpressure(backpressure: TaskBackpressureRecord) {
    this.backpressure = backpressure;
  }
}

export const taskManagerMetricsTelemetry = new TaskManagerMetricsTelemetry();
