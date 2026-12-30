/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ExecutionStatus } from '@kbn/workflows';
import { getWorkflowImmediateResumeTaskId } from '../../server/workflow_task_manager/workflow_task_manager';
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

/**
 * Who may write an execution once the node that was running it is gone or has lost its claim.
 *
 * Tests marked `it.failing` describe the behavior the engine should have and currently does not.
 * Each one passes while the gap exists and fails once it is closed, which is the signal to turn it
 * into a plain `it`.
 */
describe('ownership of a running execution across Kibana nodes', () => {
  let cluster: WorkflowCluster;

  beforeEach(() => {
    cluster = new WorkflowCluster({ nodeIds: ['node-a', 'node-b'] });
  });

  afterEach(() => {
    jest.restoreAllMocks();
    cluster.dispose();
  });

  const startRunOnNodeA = async (executionId: string) => {
    const hold = cluster.holdNextConnectorCall(FakeConnectors.slack1.id);
    const { runTaskId } = cluster.submit({ yaml: twoStepWorkflow, executionId });
    const run = cluster.runTask(runTaskId, cluster.node('node-a'));
    await hold.started;
    await cluster.waitFor(
      () => cluster.execution(executionId)?.status === ExecutionStatus.RUNNING,
      {
        description: 'the execution to be running',
      }
    );
    return { hold, run, runTaskId };
  };

  describe('when the owning node crashes', () => {
    it('fails the execution exactly once when another node reclaims the run task', async () => {
      const { runTaskId } = await startRunOnNodeA('exec-crash');
      cluster.node('node-a').crash();

      // Task Manager gives up on the dead node's claim and hands the task to the survivor.
      cluster.taskManager.expireClaimsOfNode('node-a');
      const retry = await cluster.runTask(runTaskId, cluster.node('node-b')).done;

      expect(retry.error).toBeUndefined();
      expect(cluster.execution('exec-crash')?.status).toBe(ExecutionStatus.FAILED);
      expect(cluster.writeLog.terminalTransitions('exec-crash')).toHaveLength(1);
      expect(cluster.writeLog.terminalTransitions('exec-crash')[0].nodeId).toBe('node-b');
      expect(cluster.finishedEventCount('exec-crash')).toBe(1);
    });

    it('honors a pending cancellation when another node reclaims the run task', async () => {
      const { runTaskId } = await startRunOnNodeA('exec-crash-cancel');
      cluster.node('node-a').crash();

      await cluster.cancel(cluster.node('node-b'), 'exec-crash-cancel');
      // The dead node still holds the claim, so the cancel can only be flagged.
      expect(cluster.execution('exec-crash-cancel')?.status).toBe(ExecutionStatus.RUNNING);

      cluster.taskManager.expireClaimsOfNode('node-a');
      const { reachedGoal } = await cluster.drain({
        nodes: [cluster.node('node-b')],
        until: () => cluster.isTerminal('exec-crash-cancel'),
        maxRuns: 10,
      });

      expect(reachedGoal).toBe(true);
      expect(cluster.execution('exec-crash-cancel')?.status).toBe(ExecutionStatus.CANCELLED);
      expect(cluster.finishedEventCount('exec-crash-cancel')).toBe(1);
      expect(cluster.taskManager.getTask(runTaskId)?.attempts ?? 0).toBeLessThanOrEqual(2);
      expect(cluster.writeLog.terminalTransitions('exec-crash-cancel')).toHaveLength(1);
      expect(cluster.writeLog.terminalStatusOverwrites('exec-crash-cancel')).toEqual([]);
    });

    it('cancels an inline-started run after its resume task crashes', async () => {
      const id = 'inline-resume';
      await cluster.env.runWorkflow({
        executionId: id,
        workflowYaml: `
steps:
  - name: approval
    type: waitForInput
    timeout: 1h
    with:
      message: Continue?
  - name: after
    type: ${FakeConnectors.slack1.actionTypeId}
    connector-id: ${FakeConnectors.slack1.name}
    with:
      message: resumed
`,
      });
      const parked = cluster.execution(id);
      expect(parked?.status).toBe(ExecutionStatus.WAITING_FOR_INPUT);
      await cluster.env.workflowExecutionRepositoryMock.updateWorkflowExecution({
        id,
        context: { ...parked?.context, inlineExecution: true, resumeInput: {} },
      });
      const taskId = getWorkflowImmediateResumeTaskId(id);
      await cluster.taskManager.contract.ensureScheduled({
        id: taskId,
        taskType: 'workflow:resume',
        params: { workflowRunId: id, spaceId: cluster.spaceId },
        state: {},
        scope: [`workflow:execution:${id}`],
      });
      const hold = cluster.holdNextConnectorCall(FakeConnectors.slack1.id);
      cluster.runTask(taskId, cluster.node('node-a'));
      await hold.started;
      await cluster.waitFor(() => cluster.execution(id)?.status === ExecutionStatus.RUNNING);
      expect(cluster.execution(id)?.context?.inlineExecution).toBe(false);
      cluster.node('node-a').crash();
      await cluster.cancel(cluster.node('node-b'), id);
      cluster.taskManager.expireClaimsOfNode('node-a');
      jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 60_000);

      const retry = await cluster.runTask(taskId, cluster.node('node-b')).done;
      expect(retry.error).toBeUndefined();
      expect(cluster.execution(id)?.status).toBe(ExecutionStatus.CANCELLED);
      expect(cluster.finishedEventCount(id)).toBe(1);
    });
  });

  describe('when a node is paused past the end of its claim and then continues', () => {
    it.failing(
      'does not let the stale node overwrite the terminal status another node wrote',
      async () => {
        const { hold, run, runTaskId } = await startRunOnNodeA('exec-zombie');

        // Node A stalls, so its claim expires and node B takes the run over as interrupted.
        cluster.node('node-a').freeze();
        cluster.taskManager.expireClaim(runTaskId);
        await cluster.runTask(runTaskId, cluster.node('node-b')).done;
        expect(cluster.execution('exec-zombie')?.status).toBe(ExecutionStatus.FAILED);

        // Node A wakes up still believing it owns the run and flushes what it had computed.
        cluster.node('node-a').thaw();
        hold.release();
        await run.done;

        expect(cluster.writeLog.terminalStatusOverwrites('exec-zombie')).toEqual([]);
        expect(cluster.execution('exec-zombie')?.status).toBe(ExecutionStatus.FAILED);
      }
    );
  });

  it('leaves cancellation to the owner even if the task search missed its claim', async () => {
    cluster.taskManager.freezeSearchView();
    const { hold, run } = await startRunOnNodeA('live');
    try {
      await cluster.cancel(cluster.node('node-b'), 'live');
      cluster.taskManager.unfreezeSearchView();
      jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 60_000);
      const taskId = getWorkflowImmediateResumeTaskId('live');
      const result = await cluster.runTask(taskId, cluster.node('node-b')).done;
      expect(result.error).toBeUndefined();
      expect(cluster.execution('live')?.status).toBe(ExecutionStatus.RUNNING);
      expect(cluster.finishedEventCount('live')).toBe(0);
    } finally {
      hold.release();
      await run.done;
    }
  });

  describe('when a running execution has no owner left', () => {
    it.each([false, true])(
      'lets a cancel finish it instead of retrying forever (interrupted: %s)',
      async (interrupted) => {
        const executionId = interrupted ? 'orphan-retry' : 'orphan';
        cluster.seedOrphanedRunningExecution({ yaml: twoStepWorkflow, executionId });
        const steps = cluster.env.stepExecutionRepositoryMock;
        await steps.bulkUpsert([
          { id: 'first', workflowRunId: executionId, status: ExecutionStatus.COMPLETED },
          { id: 'second', workflowRunId: executionId, status: ExecutionStatus.RUNNING },
        ]);

        await cluster.cancel(cluster.node('node-b'), executionId);
        const taskId = getWorkflowImmediateResumeTaskId(executionId);
        const first = await cluster.runTask(taskId, cluster.node('node-b')).done;
        expect(first.error).toBeUndefined();
        expect(cluster.execution(executionId)?.status).toBe(ExecutionStatus.RUNNING);
        if (interrupted) {
          cluster.taskManager.claim(taskId, 'node-a');
          cluster.taskManager.expireClaim(taskId);
        }
        jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 60_000);
        const { reachedGoal, runs } = await cluster.drain({
          until: () => cluster.isTerminal(executionId) && cluster.tasksOf(executionId).length === 0,
          maxRuns: 20,
        });

        expect(runs.length).toBeLessThan(20);
        expect(reachedGoal).toBe(true);
        expect(cluster.execution(executionId)?.status).toBe(ExecutionStatus.CANCELLED);
        expect(steps.stepExecutions.get('first')?.status).toBe(ExecutionStatus.COMPLETED);
        expect(steps.stepExecutions.get('second')?.status).toBe(ExecutionStatus.CANCELLED);
        expect(cluster.finishedEventCount(executionId)).toBe(1);
      }
    );
  });
});
