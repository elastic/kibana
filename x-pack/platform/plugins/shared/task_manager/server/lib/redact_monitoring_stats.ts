/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { mapValues, pick, pickBy } from 'lodash';
import type { JsonObject, JsonValue } from '@kbn/utility-types';
import { FillPoolResult } from './fill_pool';
import { TaskPersistence } from '../task_events';
import type { MonitoredHealth } from '../routes/health';
import type { NodeMetrics } from '../routes/metrics';
import type { RawMonitoredStat } from '../monitoring/monitoring_stats_stream';
import type { ConfigStat } from '../monitoring/configuration_statistics';
import type { SummarizedWorkloadStat } from '../monitoring/workload_statistics';
import type { SummarizedTaskRunStat } from '../monitoring/task_run_statistics';
import type { SummarizedEphemeralTaskStat } from '../monitoring/ephemeral_task_statistics';
import type { CapacityEstimationStat } from '../monitoring/capacity_estimation';
import type { AveragedStat } from '../monitoring/task_run_calculators';
import type { Metric } from '../metrics/metrics_stream';
import type { SerializedHistogram } from '../metrics/lib';
import type { TaskClaimMetric } from '../metrics/task_claim_metrics_aggregator';
import type { TaskRunMetric } from '../metrics/task_run_metrics_aggregator';
import type { TaskOverdueMetric } from '../metrics/task_overdue_metrics_aggregator';

const POLLING_TIMESTAMP_KEYS = ['last_successful_poll', 'last_polling_delay'] as const;

const AVERAGED_STAT_KEYS = ['p50', 'p90', 'p95', 'p99'] as const;

const POLLING_NESTED_STAT_KEYS: Readonly<Record<string, readonly string[]>> = {
  duration: AVERAGED_STAT_KEYS,
  claim_duration: AVERAGED_STAT_KEYS,
  claim_conflicts: AVERAGED_STAT_KEYS,
  claim_mismatches: AVERAGED_STAT_KEYS,
  claim_stale_tasks: AVERAGED_STAT_KEYS,
  result_frequency_percent_as_number: Object.values(FillPoolResult),
  persistence: Object.values(TaskPersistence),
};

const isJsonObject = (value: JsonValue): value is JsonObject =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const redactPolling = (
  polling: SummarizedTaskRunStat['polling']
): SummarizedTaskRunStat['polling'] => ({
  ...pick(polling, POLLING_TIMESTAMP_KEYS),
  ...mapValues(
    pickBy(pick(polling, Object.keys(POLLING_NESTED_STAT_KEYS)), isJsonObject),
    (stat, key) => pick(stat, POLLING_NESTED_STAT_KEYS[key])
  ),
});

const redactAveragedStat = ({ p50, p90, p95, p99 }: AveragedStat): AveragedStat => ({
  p50,
  p90,
  p95,
  p99,
});

const redactHistogram = ({ counts, values }: SerializedHistogram): SerializedHistogram => ({
  counts,
  values,
});

const redactMonitoredStat = <T extends JsonObject>(
  stat: RawMonitoredStat<T> | undefined,
  redactValue: (value: T) => T
): RawMonitoredStat<T> | undefined =>
  stat && {
    timestamp: stat.timestamp,
    status: stat.status,
    reason: stat.reason,
    value: redactValue(stat.value),
  };

const redactConfiguration = ({
  poll_interval,
  claim_strategy,
  request_capacity,
  monitored_aggregated_stats_refresh_rate,
  monitored_stats_running_average_window,
  monitored_task_execution_thresholds: {
    default: { error_threshold, warn_threshold },
  },
  capacity: { config, as_workers, as_cost },
}: ConfigStat): ConfigStat => ({
  poll_interval,
  claim_strategy,
  request_capacity,
  monitored_aggregated_stats_refresh_rate,
  monitored_stats_running_average_window,
  monitored_task_execution_thresholds: {
    default: { error_threshold, warn_threshold },
    custom: {},
  },
  capacity: { config, as_workers, as_cost },
});

const redactWorkload = ({
  count,
  cost,
  non_recurring,
  non_recurring_cost,
  overdue,
  overdue_cost,
  overdue_non_recurring,
  estimated_schedule_density,
  capacity_requirements: { per_minute, per_hour, per_day },
}: SummarizedWorkloadStat): SummarizedWorkloadStat => ({
  count,
  cost,
  task_types: {},
  schedule: [],
  non_recurring,
  non_recurring_cost,
  overdue,
  overdue_cost,
  overdue_non_recurring,
  estimated_schedule_density,
  capacity_requirements: { per_minute, per_hour, per_day },
});

const redactRuntime = ({
  drift,
  load,
  polling,
  execution: {
    duration_by_persistence: { recurring, non_recurring, ephemeral },
    persistence,
  },
}: SummarizedTaskRunStat): SummarizedTaskRunStat => ({
  drift: redactAveragedStat(drift),
  drift_by_type: {},
  load: redactAveragedStat(load),
  execution: {
    duration: {},
    duration_by_persistence: {
      ...(recurring ? { recurring: redactAveragedStat(recurring) } : {}),
      ...(non_recurring ? { non_recurring: redactAveragedStat(non_recurring) } : {}),
      ...(ephemeral ? { ephemeral: redactAveragedStat(ephemeral) } : {}),
    },
    result_frequency_percent_as_number: {},
    persistence: {
      recurring: persistence.recurring,
      non_recurring: persistence.non_recurring,
      ephemeral: persistence.ephemeral,
    },
  },
  polling: redactPolling(polling),
});

const redactCapacityEstimation = ({
  observed: {
    observed_kibana_instances,
    max_throughput_per_minute,
    max_throughput_per_minute_per_kibana,
    minutes_to_drain_overdue,
    avg_required_throughput_per_minute,
    avg_required_throughput_per_minute_per_kibana,
    avg_recurring_required_throughput_per_minute,
    avg_recurring_required_throughput_per_minute_per_kibana,
  },
  proposed,
}: CapacityEstimationStat): CapacityEstimationStat => ({
  observed: {
    observed_kibana_instances,
    max_throughput_per_minute,
    max_throughput_per_minute_per_kibana,
    minutes_to_drain_overdue,
    avg_required_throughput_per_minute,
    avg_required_throughput_per_minute_per_kibana,
    avg_recurring_required_throughput_per_minute,
    avg_recurring_required_throughput_per_minute_per_kibana,
  },
  proposed: {
    provisioned_kibana: proposed.provisioned_kibana,
    min_required_kibana: proposed.min_required_kibana,
    avg_recurring_required_throughput_per_minute_per_kibana:
      proposed.avg_recurring_required_throughput_per_minute_per_kibana,
    avg_required_throughput_per_minute_per_kibana:
      proposed.avg_required_throughput_per_minute_per_kibana,
  },
});

const redactEphemeral = ({
  queuedTasks,
  executionsPerCycle,
  load,
}: SummarizedEphemeralTaskStat): SummarizedEphemeralTaskStat => ({
  queuedTasks: redactAveragedStat(queuedTasks),
  executionsPerCycle: redactAveragedStat(executionsPerCycle),
  load: redactAveragedStat(load),
});

/**
 * Keeps only the `_health` fields that don't identify task types, emptying the rest so the response shape stays stable.
 */
export const redactHealth = ({
  id,
  timestamp,
  status,
  reason,
  last_update,
  stats,
}: MonitoredHealth): MonitoredHealth => ({
  id,
  timestamp,
  status,
  reason,
  last_update,
  stats: {
    configuration: redactMonitoredStat(stats.configuration, redactConfiguration),
    workload: redactMonitoredStat(stats.workload, redactWorkload),
    runtime: redactMonitoredStat(stats.runtime, redactRuntime),
    ephemeral: redactMonitoredStat(stats.ephemeral, redactEphemeral),
    capacity_estimation: redactMonitoredStat(stats.capacity_estimation, redactCapacityEstimation),
  },
});

const redactMetric = <T extends JsonObject>(
  metric: Metric<T> | undefined,
  redactValue: (value: T) => T
): Metric<T> | undefined =>
  metric && { timestamp: metric.timestamp, value: redactValue(metric.value) };

const redactTaskClaim = ({
  success,
  total,
  total_errors,
  duration,
  duration_values,
}: TaskClaimMetric): TaskClaimMetric => ({
  success,
  total,
  total_errors,
  duration: redactHistogram(duration),
  duration_values,
});

const redactTaskRun = ({
  overall: {
    success,
    not_timed_out,
    total,
    total_errors,
    user_errors,
    framework_errors,
    delay,
    delay_values,
  },
}: TaskRunMetric): TaskRunMetric => ({
  overall: {
    success,
    not_timed_out,
    total,
    total_errors,
    user_errors,
    framework_errors,
    delay: redactHistogram(delay),
    delay_values,
  },
  by_type: {},
});

const redactTaskOverdue = ({
  overall: { overdue_by, overdue_by_values },
}: TaskOverdueMetric): TaskOverdueMetric => ({
  overall: { overdue_by: redactHistogram(overdue_by), overdue_by_values },
  by_type: {},
});

/**
 * Keeps only the `metrics` fields that don't identify task types, emptying the rest so the response shape stays stable.
 */
export const redactMetrics = ({
  process_uuid,
  timestamp,
  last_update,
  metrics,
}: NodeMetrics): NodeMetrics => ({
  process_uuid,
  timestamp,
  last_update,
  metrics: metrics && {
    task_claim: redactMetric(metrics.task_claim, redactTaskClaim),
    task_run: redactMetric(metrics.task_run, redactTaskRun),
    task_overdue: redactMetric(metrics.task_overdue, redactTaskOverdue),
  },
});
