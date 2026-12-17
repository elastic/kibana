/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { LockAcquisitionError } from '@kbn/lock-manager';
import type { EsWorkflowExecution } from '@kbn/workflows';
import { ExecutionStatus } from '@kbn/workflows';
import {
  type ConcurrencyGroupLock,
  setConcurrencyGroupLock,
} from '../../server/concurrency/concurrency_group_lock';
import { drainQueuedConcurrencyGroups } from '../../server/concurrency/concurrency_queue_drainer';
import type { WorkflowExecutionRepository } from '../../server/repositories/workflow_execution_repository';
import { getWorkflowRunTaskId } from '../../server/workflow_task_manager/get_workflow_run_task_id';
import { WorkflowTaskManager } from '../../server/workflow_task_manager/workflow_task_manager';
import { WorkflowRunFixture } from '../workflow_run_fixture';

const RUN_EXECUTION_ID = 'fake_workflow_execution_id';
const QUEUED_EXECUTION_ID = 'queued_execution_id';
const QUEUED_TRIGGERED_BY = 'rule_saved';
const CONCURRENCY_GROUP_KEY = 'sync';

const WORKFLOW_YAML = `
settings:
  concurrency:
    key: "${CONCURRENCY_GROUP_KEY}"
    strategy: queue
    max: 1
    queue-size: 1
steps:
  - name: sync
    type: console
    with:
      message: synced
`;

/** Stands in for a burst of event admissions that keep the group lock until `release`. */
class BusyGroupLock implements ConcurrencyGroupLock {
  public attempts = 0;
  private busy = true;
  private readonly attemptWaiters: Array<{ count: number; resolve: () => void }> = [];

  async withLock<T>(_lockId: string, callback: () => Promise<T>): Promise<T> {
    this.attempts += 1;
    this.attemptWaiters
      .filter(({ count }) => count <= this.attempts)
      .forEach(({ resolve }) => resolve());
    if (this.busy) {
      throw new LockAcquisitionError('Lock held by an event admission');
    }
    return callback();
  }

  release(): void {
    this.busy = false;
  }

  attemptsReached(count: number): Promise<void> {
    if (this.attempts >= count) {
      return Promise.resolve();
    }
    return new Promise((resolve) => this.attemptWaiters.push({ count, resolve }));
  }
}

const waitUntil = async (condition: () => boolean, timeoutMs = 5_000): Promise<void> => {
  const deadline = Date.now() + timeoutMs;
  while (!condition()) {
    if (Date.now() > deadline) {
      throw new Error(`Condition not met within ${timeoutMs}ms`);
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
};

describe('Queue handoff after a run finishes', () => {
  let fixture: WorkflowRunFixture;
  let lock: BusyGroupLock;
  let run: Promise<unknown> | undefined;

  const getExecution = (id: string): EsWorkflowExecution | undefined =>
    fixture.workflowExecutionRepositoryMock.workflowExecutions.get(id);

  const seedExecution = (id: string, status: ExecutionStatus, createdAt: string): void => {
    fixture.workflowExecutionRepositoryMock.workflowExecutions.set(id, {
      id,
      spaceId: fixture.spaceId,
      workflowId: 'fake_foreach_id',
      status,
      concurrencyGroupKey: CONCURRENCY_GROUP_KEY,
      createdAt,
      triggeredBy: QUEUED_TRIGGERED_BY,
      workflowDefinition: {
        settings: { concurrency: { key: CONCURRENCY_GROUP_KEY, strategy: 'queue', max: 1 } },
      },
      context: {},
    } as EsWorkflowExecution);
  };

  beforeEach(() => {
    fixture = new WorkflowRunFixture();
    fixture.taskManagerMock.runSoon = jest.fn().mockResolvedValue({ id: 'promoted' });
    fixture.taskManagerMock.fetch = jest
      .fn()
      .mockResolvedValue({ docs: [], versionMap: new Map() });
    lock = new BusyGroupLock();
    setConcurrencyGroupLock(lock);
    run = undefined;
  });

  afterEach(async () => {
    lock.release();
    await run;
    setConcurrencyGroupLock(undefined);
  });

  it('returns while event admissions hold the group lock and starts the queued run once they release it', async () => {
    run = fixture.runWorkflow({
      workflowYaml: WORKFLOW_YAML,
      concurrencyGroupKey: CONCURRENCY_GROUP_KEY,
    });
    // `runWorkflow` empties the repository synchronously, so the queued run is seeded after it.
    seedExecution(QUEUED_EXECUTION_ID, ExecutionStatus.QUEUED, new Date().toISOString());

    const outcome = await Promise.race([
      run.then(() => 'returned' as const),
      lock.attemptsReached(3).then(() => 'waiting for the group lock' as const),
    ]);

    expect(getExecution(RUN_EXECUTION_ID)?.status).toBe(ExecutionStatus.COMPLETED);
    expect(outcome).toBe('returned');

    lock.release();
    await waitUntil(() => getExecution(QUEUED_EXECUTION_ID)?.status === ExecutionStatus.PENDING);

    expect(fixture.taskManagerMock.runSoon).toHaveBeenCalledWith(
      getWorkflowRunTaskId(QUEUED_EXECUTION_ID, QUEUED_TRIGGERED_BY)
    );
  });

  it('starts the oldest queued run on Kibana start when a restart lost the handoff', async () => {
    lock.release();
    seedExecution(RUN_EXECUTION_ID, ExecutionStatus.COMPLETED, '2026-01-01T00:00:00.000Z');
    const queuedIds = ['queued_1', 'queued_2', 'queued_3'];
    queuedIds.forEach((id, index) =>
      seedExecution(id, ExecutionStatus.QUEUED, `2026-01-01T00:00:0${index + 1}.000Z`)
    );

    await drainQueuedConcurrencyGroups({
      workflowExecutionRepository:
        fixture.workflowExecutionRepositoryMock as unknown as WorkflowExecutionRepository,
      workflowTaskManager: new WorkflowTaskManager(fixture.taskManagerMock),
      logger: fixture.loggerMock,
    });

    expect(queuedIds.map((id) => getExecution(id)?.status)).toEqual([
      ExecutionStatus.PENDING,
      ExecutionStatus.QUEUED,
      ExecutionStatus.QUEUED,
    ]);
    expect(fixture.taskManagerMock.runSoon).toHaveBeenCalledWith(
      getWorkflowRunTaskId('queued_1', QUEUED_TRIGGERED_BY)
    );
  });
});
