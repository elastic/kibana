/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ExecutionStatus } from '@kbn/workflows';
import { FLUSH_INTERVAL_MS } from '../../server/workflow_execution_loop/persistence_loop';
import { FakeConnectors } from '../mocks/actions_plugin_mock';
import { WorkflowCluster } from '../multi_node/workflow_cluster';

// A running execution reads `cancelRequested` when it flushes, so a cancel from another node is
// only seen after the owner's next flush. A run that finishes before then completes normally.
const letOwnerObserveCancel = () =>
  new Promise<void>((resolve) => setTimeout(resolve, FLUSH_INTERVAL_MS * 2));

const twoStepWorkflow = `
steps:
  - name: first
    type: ${FakeConnectors.slack1.actionTypeId}
    connector-id: ${FakeConnectors.slack1.name}
    with:
      message: first
  - name: second
    type: ${FakeConnectors.slack2.actionTypeId}
    connector-id: ${FakeConnectors.slack2.name}
    with:
      message: second
`;

describe('cancelling a workflow across Kibana nodes', () => {
  let cluster: WorkflowCluster;

  beforeEach(() => {
    cluster = new WorkflowCluster({ nodeIds: ['node-a', 'node-b'] });
  });

  afterEach(() => {
    cluster.dispose();
  });

  it('leaves the finishing of a run to the node that owns it', async () => {
    const hold = cluster.holdNextConnectorCall(FakeConnectors.slack1.id);
    const { runTaskId } = cluster.submit({ yaml: twoStepWorkflow, executionId: 'exec-cancel' });
    const run = cluster.runTask(runTaskId, cluster.node('node-a'));
    await hold.started;
    await cluster.waitFor(
      () => cluster.execution('exec-cancel')?.status === ExecutionStatus.RUNNING,
      {
        description: 'the execution to be running',
      }
    );

    await cluster.cancel(cluster.node('node-b'), 'exec-cancel');

    // A running execution is only flagged: it is not finalized by the node that cancelled it,
    // and no second task is started that could load the owner's checkpoint.
    expect(cluster.execution('exec-cancel')).toEqual(
      expect.objectContaining({ status: ExecutionStatus.RUNNING, cancelRequested: true })
    );
    expect(cluster.tasksOf('exec-cancel').map(({ id }) => id)).toEqual([runTaskId]);

    await letOwnerObserveCancel();
    hold.release();
    await run.done;

    expect(cluster.execution('exec-cancel')?.status).toBe(ExecutionStatus.CANCELLED);
    const terminalTransitions = cluster.writeLog.terminalTransitions('exec-cancel');
    expect(terminalTransitions).toHaveLength(1);
    expect(terminalTransitions[0].nodeId).toBe('node-a');
    expect(cluster.writeLog.terminalStatusOverwrites('exec-cancel')).toEqual([]);
    expect(cluster.finishedEventCount('exec-cancel')).toBe(1);
  });

  it('does not start a second runner when the task search still shows the claimed task as idle', async () => {
    const hold = cluster.holdNextConnectorCall(FakeConnectors.slack1.id);
    const { runTaskId } = cluster.submit({ yaml: twoStepWorkflow, executionId: 'exec-stale' });
    // The search index has not refreshed since the task was scheduled.
    cluster.taskManager.freezeSearchView();
    const run = cluster.runTask(runTaskId, cluster.node('node-a'));
    await hold.started;
    await cluster.waitFor(
      () => cluster.execution('exec-stale')?.status === ExecutionStatus.RUNNING,
      {
        description: 'the execution to be running',
      }
    );

    await cluster.cancel(cluster.node('node-b'), 'exec-stale');

    expect(cluster.tasksOf('exec-stale').map(({ id }) => id)).toEqual([runTaskId]);
    await letOwnerObserveCancel();
    hold.release();
    await run.done;
    expect(cluster.execution('exec-stale')?.status).toBe(ExecutionStatus.CANCELLED);
    expect(cluster.writeLog.terminalTransitions('exec-stale')).toHaveLength(1);
  });

  it('cancels a pending execution once, without any node having started it', async () => {
    const { runTaskId } = cluster.submit({ yaml: twoStepWorkflow, executionId: 'exec-pending' });

    await Promise.all([
      cluster.cancel(cluster.node('node-a'), 'exec-pending'),
      cluster.cancel(cluster.node('node-b'), 'exec-pending'),
    ]);
    await cluster.drain({
      until: () => cluster.taskManager.getTask(runTaskId) === undefined,
      maxRuns: 5,
    });

    expect(cluster.execution('exec-pending')?.status).toBe(ExecutionStatus.CANCELLED);
    expect(cluster.writeLog.terminalStatusOverwrites('exec-pending')).toEqual([]);
    // Nothing ran the steps, whichever node claimed the leftover run task.
    expect(
      cluster.writeLog
        .forExecution('exec-pending')
        .every(
          (write) =>
            write.statusAfter === ExecutionStatus.CANCELLED ||
            write.statusAfter === ExecutionStatus.PENDING
        )
    ).toBe(true);
  });
});
