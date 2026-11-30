/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** True while a trail node is waiting on something: running, or not created yet. */
export const isPendingStatus = (status: string): boolean =>
  status === 'in_progress' || status === 'pending_creation';

export type ExecutionStatusKind = 'completed' | 'in_progress' | 'failed' | 'other';

const IN_PROGRESS_STATUSES: readonly string[] = [
  'running',
  'queued',
  'pending',
  'waiting',
  'waiting_for_input',
  'waiting_for_child',
];
const FAILED_STATUSES: readonly string[] = ['failed', 'cancelled', 'timed_out'];

/** Groups a workflow execution status string; a status this UI does not know is `other`. */
export const getExecutionStatusKind = (status: string): ExecutionStatusKind => {
  if (status === 'completed') return 'completed';
  if (IN_PROGRESS_STATUSES.includes(status)) return 'in_progress';
  if (FAILED_STATUSES.includes(status)) return 'failed';
  return 'other';
};
