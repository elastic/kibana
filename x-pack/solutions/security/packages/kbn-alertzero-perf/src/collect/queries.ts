/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export interface RunWindow {
  from: string;
  to: string;
}

export interface MetricQuery {
  /** Stored as `metric` on every result row. */
  name: string;
  description: string;
  esql: string;
}

/**
 * The columns that identify a row of each metric, its `STATS ... BY` columns. The other columns are
 * measurements, which grow while a run is still going.
 */
export const METRIC_ROW_KEYS: ReadonlyMap<string, readonly string[]> = new Map([
  ['task_runs_by_type', ['task_type']],
  ['task_delay_workflow', ['task_type']],
  ['workflow_runs', ['workflowId']],
  ['alerts_per_hour', ['hour']],
  ['triage_verdicts', ['verdict']],
  ['proposals', ['worker', 'actionWorkflowId', 'status']],
  ['token_usage_by_feature', ['feature_id', 'parent_feature_id', 'model_id']],
  ['estimated_cost_summary', []],
]);

const ISO_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;

const assertWindow = ({ from, to }: RunWindow): void => {
  for (const value of [from, to]) {
    if (!ISO_TIMESTAMP.test(value)) {
      throw new Error(`Window bounds must be UTC ISO timestamps, got "${value}"`);
    }
  }
};

/**
 * The run's metrics, as ES|QL over the stack under test. Most come from the AlertZero 9.6 BC2/BC3
 * load test write-up; the token usage query is new.
 */
export const buildMetricQueries = (window: RunWindow): MetricQuery[] => {
  assertWindow(window);
  const { from, to } = window;
  const inWindow = (field: string) => `${field} >= "${from}" AND ${field} <= "${to}"`;

  return [
    {
      name: 'task_runs_by_type',
      description: 'Task Manager runs and outcomes per task type',
      esql: `FROM .kibana-event-log-*
| WHERE event.provider == "taskManager" AND event.action == "task-run" AND ${inWindow('@timestamp')}
| STATS runs = COUNT(*), succeeded = COUNT(*) WHERE event.outcome == "success", failed = COUNT(*) WHERE event.outcome == "failure" BY task_type = kibana.task.type
| SORT runs DESC
| LIMIT 200`,
    },
    {
      name: 'task_delay_workflow',
      description: 'Task Manager schedule delay for workflow tasks, in seconds',
      esql: `FROM .kibana-event-log-*
| WHERE event.provider == "taskManager" AND event.action == "task-run" AND kibana.task.type LIKE "workflow:*" AND ${inWindow('@timestamp')}
| EVAL delay_s = TO_DOUBLE(kibana.task.schedule_delay) / 1000000000.0
| STATS runs = COUNT(*), p50 = PERCENTILE(delay_s, 50), p95 = PERCENTILE(delay_s, 95), p99 = PERCENTILE(delay_s, 99), max_s = MAX(delay_s) BY task_type = kibana.task.type
| SORT runs DESC`,
    },
    {
      name: 'workflow_runs',
      description:
        'Workflow executions per workflow: status counts (including cancelled and running), start delay and duration',
      // Newer Kibana writes executions to the .workflows-executions-data-stream data stream.
      esql: `FROM .workflows-executions*
| WHERE ${inWindow('createdAt')}
| EVAL delay_s = DATE_DIFF("milliseconds", createdAt, startedAt) / 1000.0, exec_s = duration / 1000.0
| STATS runs = COUNT(*), completed = COUNT(*) WHERE status == "completed", failed = COUNT(*) WHERE status == "failed", skipped = COUNT(*) WHERE status == "skipped", cancelled = COUNT(*) WHERE status == "cancelled", running = COUNT(*) WHERE status == "running", delay_p50 = PERCENTILE(delay_s, 50), delay_p95 = PERCENTILE(delay_s, 95), exec_p50 = PERCENTILE(exec_s, 50), exec_p95 = PERCENTILE(exec_s, 95), exec_max = MAX(exec_s) BY workflowId
| SORT runs DESC
| LIMIT 200`,
    },
    {
      name: 'alerts_per_hour',
      description: 'Detection alerts created per hour',
      esql: `FROM .alerts-security.alerts-default
| WHERE ${inWindow('@timestamp')}
| STATS alerts = COUNT(*) BY hour = DATE_TRUNC(1 hour, @timestamp)
| SORT hour`,
    },
    {
      name: 'triage_verdicts',
      description: 'Alert Triage verdicts by tag',
      esql: `FROM .alerts-security.alerts-default
| WHERE ${inWindow('@timestamp')}
| MV_EXPAND kibana.alert.workflow_tags
| WHERE kibana.alert.workflow_tags IN ("az:true_positive", "az:false_positive", "az:inconclusive")
| STATS alerts = COUNT(*) BY verdict = kibana.alert.workflow_tags`,
    },
    {
      name: 'proposals',
      description: 'Proposals by author, action workflow and status',
      esql: `FROM .kibana-proposals
| WHERE ${inWindow('createdAt')}
| STATS proposals = COUNT(*) BY worker = createdBy.username, actionWorkflowId, status
| SORT proposals DESC
| LIMIT 200`,
    },
    {
      name: 'token_usage_by_feature',
      description: 'LLM calls and tokens per feature, parent feature and model',
      esql: `FROM .kibana-inference-token-usage
| WHERE ${inWindow('@timestamp')}
| STATS calls = COUNT(*), prompt_tokens = SUM(token_usage.prompt_tokens), completion_tokens = SUM(token_usage.completion_tokens), thinking_tokens = SUM(token_usage.thinking_tokens), cached_tokens = SUM(token_usage.cached_tokens), cache_write_tokens = SUM(token_usage.cache_write_tokens), total_tokens = SUM(token_usage.total_tokens) BY feature_id = inference.feature_id, parent_feature_id = inference.parent_feature_id, model_id = model.model_id
| SORT total_tokens DESC
| LIMIT 200`,
    },
  ];
};
