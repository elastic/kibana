/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EsWorkflowExecution, ExecutionStatus } from '@kbn/workflows';
import { isTerminalStatus } from '@kbn/workflows';
import type { WorkflowExecutionRepositoryMock } from '../mocks';

export interface ExecutionWrite {
  seq: number;
  /** The simulated node that issued the write. */
  nodeId: string;
  executionId: string;
  patch: Partial<EsWorkflowExecution>;
  statusBefore: ExecutionStatus | undefined;
  statusAfter: ExecutionStatus | undefined;
}

/**
 * Every write to the execution document, in the order Elasticsearch applied it, attributed to the
 * node that sent it. Tests assert protocol invariants over this log instead of over end state,
 * because a bad interleaving can leave a correct-looking final document.
 */
export class ExecutionWriteLog {
  public readonly writes: ExecutionWrite[] = [];

  public record(write: Omit<ExecutionWrite, 'seq'>): void {
    this.writes.push({ ...write, seq: this.writes.length + 1 });
  }

  public forExecution(executionId: string): ExecutionWrite[] {
    return this.writes.filter((write) => write.executionId === executionId);
  }

  /** Writes that moved the execution from a non-terminal status into a terminal one. */
  public terminalTransitions(executionId: string): ExecutionWrite[] {
    return this.forExecution(executionId).filter(
      ({ statusBefore, statusAfter }) =>
        statusAfter !== undefined &&
        isTerminalStatus(statusAfter) &&
        (statusBefore === undefined || !isTerminalStatus(statusBefore))
    );
  }

  /**
   * Writes that changed the status of an execution that was already terminal, e.g. a runner that
   * was paused past its takeover flushing `completed` over `failed`.
   */
  public terminalStatusOverwrites(executionId: string): ExecutionWrite[] {
    return this.forExecution(executionId).filter(
      ({ statusBefore, statusAfter }) =>
        statusBefore !== undefined &&
        isTerminalStatus(statusBefore) &&
        statusAfter !== undefined &&
        statusAfter !== statusBefore
    );
  }
}

export interface ExecutionRepositoryHooks {
  /** The node whose code is currently running, from async context. */
  currentNodeId: () => string | undefined;
  /** Resolves once the node is allowed to write; pending while the node is frozen. */
  waitUntilNodeMayWrite: (nodeId: string) => Promise<void>;
}

/**
 * Routes every execution write through the log and the node gate. Writes funnel through
 * `updateWorkflowExecution` on the repository mock (its versioned and bulk variants call it), so
 * patching that one method sees them all.
 */
export const instrumentExecutionRepository = (
  repository: WorkflowExecutionRepositoryMock,
  log: ExecutionWriteLog,
  { currentNodeId, waitUntilNodeMayWrite }: ExecutionRepositoryHooks
): void => {
  const applyUpdate = repository.updateWorkflowExecution.bind(repository);
  repository.updateWorkflowExecution = async (patch, options) => {
    const nodeId = currentNodeId() ?? 'unattributed';
    await waitUntilNodeMayWrite(nodeId);
    const executionId = patch.id as string;
    const statusBefore = repository.workflowExecutions.get(executionId)?.status;
    await applyUpdate(patch, options);
    log.record({
      nodeId,
      executionId,
      patch,
      statusBefore,
      statusAfter: repository.workflowExecutions.get(executionId)?.status,
    });
  };
};
