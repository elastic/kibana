/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { ExecutionStatus } from '@kbn/workflows';
import { resolveExecutionState } from './resolve_node_colors';

type Outcome = 'running' | 'success' | 'failed' | 'neutral';

const toOutcome = (status: ExecutionStatus | undefined): Outcome => {
  const { isRunning, isSuccess, isFailed } = resolveExecutionState(status);
  if (isRunning) return 'running';
  if (isSuccess) return 'success';
  if (isFailed) return 'failed';
  return 'neutral';
};

describe('resolveExecutionState', () => {
  // Mirrors the node card's mapping: colour only reflects effective execution, so cancelled,
  // queued and skipped steps stay neutral and a foreach waiting on its children is running.
  const expected: ReadonlyArray<readonly [ExecutionStatus | undefined, Outcome]> = [
    [ExecutionStatus.PENDING, 'running'],
    [ExecutionStatus.WAITING, 'running'],
    [ExecutionStatus.WAITING_FOR_INPUT, 'running'],
    [ExecutionStatus.WAITING_FOR_CHILD, 'running'],
    [ExecutionStatus.RUNNING, 'running'],
    [ExecutionStatus.COMPLETED, 'success'],
    [ExecutionStatus.FAILED, 'failed'],
    [ExecutionStatus.TIMED_OUT, 'failed'],
    [ExecutionStatus.CANCELLED, 'neutral'],
    [ExecutionStatus.QUEUED, 'neutral'],
    [ExecutionStatus.SKIPPED, 'neutral'],
    [undefined, 'neutral'],
  ];

  it.each(expected)('maps %s to %s', (status, outcome) => {
    expect(toOutcome(status)).toBe(outcome);
  });

  it('covers every execution status', () => {
    const covered = expected.map(([status]) => status).filter((status) => status !== undefined);
    expect([...covered].sort()).toEqual(Object.values(ExecutionStatus).sort());
  });
});
