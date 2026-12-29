/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ExecutionStatus } from '@kbn/workflows';
import { FakeConnectors } from '../mocks/actions_plugin_mock';
import { WorkflowCluster } from '../multi_node/workflow_cluster';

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

describe('multi-node workflow cluster harness', () => {
  let cluster: WorkflowCluster;

  beforeEach(() => {
    cluster = new WorkflowCluster({ nodeIds: ['node-a', 'node-b'] });
  });

  afterEach(() => {
    cluster.dispose();
  });

  it('runs a workflow through the real workflow:run task on the node that claims it', async () => {
    const { runTaskId } = cluster.submit({ yaml: twoStepWorkflow, executionId: 'exec-1' });

    const run = cluster.runTask(runTaskId, cluster.node('node-b'));
    await run.done;

    expect(cluster.execution('exec-1')?.status).toBe(ExecutionStatus.COMPLETED);
    // Every write to the execution came from the node that held the claim.
    expect(new Set(cluster.writeLog.forExecution('exec-1').map(({ nodeId }) => nodeId))).toEqual(
      new Set(['node-b'])
    );
    expect(cluster.writeLog.terminalTransitions('exec-1')).toHaveLength(1);
    expect(cluster.finishedEventCount('exec-1')).toBe(1);
  });

  it('refuses a second claim on a task that is already running', async () => {
    const hold = cluster.holdNextConnectorCall(FakeConnectors.slack1.id);
    const { runTaskId } = cluster.submit({ yaml: twoStepWorkflow, executionId: 'exec-2' });

    const run = cluster.runTask(runTaskId, cluster.node('node-a'));
    await hold.started;

    expect(() => cluster.runTask(runTaskId, cluster.node('node-b'))).toThrow(/cannot be claimed/);
    await expect(cluster.taskManager.contract.runSoon(runTaskId)).rejects.toThrow(
      /currently running/
    );

    hold.release();
    await run.done;
    expect(cluster.execution('exec-2')?.status).toBe(ExecutionStatus.COMPLETED);
  });
});
