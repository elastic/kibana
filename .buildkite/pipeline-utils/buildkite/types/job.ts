/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { Agent } from './agent.ts';

export type JobState =
  | 'pending'
  | 'waiting'
  | 'waiting_failed'
  | 'blocked'
  | 'blocked_failed'
  | 'unblocked'
  | 'unblocked_failed'
  | 'limiting'
  | 'limited'
  | 'scheduled'
  | 'assigned'
  | 'accepted'
  | 'running'
  | 'passed'
  | 'failed'
  | 'canceling'
  | 'canceled'
  | 'timing_out'
  | 'timed_out'
  | 'skipped'
  | 'broken';

export interface Job {
  id: string;
  type: string;
  name: string;
  step_key: string | null;
  /**
   * A job is an execution of a step. When a step is run with `parallelism`,
   * multiple jobs will share the same `step.id`.
   *
   * This is present in the Buildkite Builds API response for jobs.
   */
  step?: {
    id: string;
    signature?: string | null;
  };
  state: JobState;
  logs_url: string;
  raw_log_url: string;
  command: string | null;
  /** Absent on trigger jobs. */
  exit_status?: null | number;
  artifact_paths: string;
  artifacts_url: string;
  created_at: string;
  scheduled_at: string;
  runnable_at: string;
  started_at: string;
  finished_at: string;
  agent: Agent;
  agent_query_rules: string[];
  web_url: string;
  /** Absent on trigger jobs. */
  retried?: boolean;
  retried_in_job_id: string;
  /** Absent on trigger jobs. */
  retries_count?: number;
  soft_failed: boolean;
  /** Set on trigger jobs once the downstream build exists. */
  triggered_build?: {
    id: string;
    number: number;
    web_url: string;
  };
  unblocked_by: {
    id: string;
    name: string;
    email: string;
    avatar_url: string;
    created_at: string;
  };
  unblockable: boolean;
  unblock_url: string;
  parallel_group_index?: null | number;
  parallel_group_total?: null | number;
}
