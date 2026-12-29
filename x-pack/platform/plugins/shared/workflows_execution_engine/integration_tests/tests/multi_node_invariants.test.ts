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

const NODE_IDS = ['node-a', 'node-b', 'node-c'];
const SEEDS = Array.from({ length: 40 }, (_, index) => index + 1);

/** Park-Miller generator, so a failing seed replays exactly. Seeds must be positive. */
const createRandom = (seed: number) => {
  const modulus = 2147483647;
  let state = seed;
  const next = (): number => {
    state = (state * 48271) % modulus;
    return state / modulus;
  };
  // Small seeds give tiny first draws, so skip past them.
  Array.from({ length: 5 }, next);
  return next;
};

type Operation =
  | { kind: 'cancel'; nodeId: string }
  | { kind: 'stale_task_search' }
  | { kind: 'owner_flushes' }
  | { kind: 'crash_owner' };

const pickOperations = (random: () => number): Operation[] => {
  const count = 2 + Math.floor(random() * 3);
  const operations: Operation[] = [];
  let ownerCrashed = false;
  for (let index = 0; index < count; index++) {
    const roll = random();
    if (roll < 0.4) {
      operations.push({
        kind: 'cancel',
        // The owner is node-a; cancels come from every node, including the owner.
        nodeId: NODE_IDS[Math.floor(random() * NODE_IDS.length)],
      });
    } else if (roll < 0.55) {
      operations.push({ kind: 'stale_task_search' });
    } else if (roll < 0.75) {
      operations.push({ kind: 'owner_flushes' });
    } else if (ownerCrashed) {
      operations.push({ kind: 'stale_task_search' });
    } else {
      operations.push({ kind: 'crash_owner' });
      ownerCrashed = true;
    }
  }
  return operations;
};

/**
 * Whatever order cancels, crashes and stale task searches arrive in around one run, the execution
 * must end up terminal, be finalized once, and stay finalized. Paused-then-resumed nodes are left
 * out on purpose: that fault is a known gap, pinned in `multi_node_ownership.test.ts`.
 */
describe('execution invariants under random multi-node interleavings', () => {
  it.each(SEEDS)('holds for seed %i', async (seed) => {
    const cluster = new WorkflowCluster({ nodeIds: NODE_IDS });
    const executionId = `exec-seed-${seed}`;
    const operations = pickOperations(createRandom(seed));
    const context = `seed ${seed}, operations ${JSON.stringify(operations)}`;

    try {
      const owner = cluster.node('node-a');
      const hold = cluster.holdNextConnectorCall(FakeConnectors.slack1.id);
      const { runTaskId } = cluster.submit({ yaml: twoStepWorkflow, executionId });
      const run = cluster.runTask(runTaskId, owner);
      await hold.started;
      await cluster.waitFor(
        () => cluster.execution(executionId)?.status === ExecutionStatus.RUNNING,
        {
          description: 'the execution to be running',
        }
      );

      // Set once the owner has flushed after a cancel, which is when it reads `cancelRequested`.
      let cancelPending = false;
      let ownerObservedCancel = false;
      for (const operation of operations) {
        if (operation.kind === 'cancel') {
          cancelPending = true;
          // A crashed node cannot serve an API request, so its cancel is sent to a survivor.
          const nodeId =
            owner.crashed && operation.nodeId === owner.id ? 'node-b' : operation.nodeId;
          await cluster.cancel(cluster.node(nodeId), executionId);
        } else if (operation.kind === 'stale_task_search') {
          cluster.taskManager.freezeSearchView();
        } else if (operation.kind === 'owner_flushes') {
          await new Promise<void>((resolve) => setTimeout(resolve, FLUSH_INTERVAL_MS * 2));
          ownerObservedCancel = ownerObservedCancel || (cancelPending && !owner.crashed);
        } else {
          owner.crash();
          cluster.taskManager.expireClaimsOfNode(owner.id);
        }
      }
      cluster.taskManager.unfreezeSearchView();

      if (!owner.crashed) {
        hold.release();
        await run.done;
      }
      await cluster.drain({
        nodes: NODE_IDS.map((nodeId) => cluster.node(nodeId)),
        until: () => cluster.isTerminal(executionId),
        maxRuns: 15,
      });

      expect(cluster.isTerminal(executionId)).toBe(true);
      expect(cluster.writeLog.terminalTransitions(executionId)).toHaveLength(1);
      expect(cluster.writeLog.terminalStatusOverwrites(executionId)).toEqual([]);
      expect(cluster.finishedEventCount(executionId)).toBe(1);
      if (ownerObservedCancel) {
        // A cancel the live owner had time to read must win over finishing the steps.
        expect(cluster.execution(executionId)?.status).toBe(ExecutionStatus.CANCELLED);
      }
    } catch (error) {
      throw new Error(`${context}: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      cluster.dispose();
    }
  });
});
