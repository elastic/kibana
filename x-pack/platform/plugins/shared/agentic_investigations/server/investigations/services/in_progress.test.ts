/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServerMock } from '@kbn/core-http-server-mocks';
import { loggerMock } from '@kbn/logging-mocks';
import type { MetadataFieldValue } from '@kbn/agent-builder-common';
import { ExecutionStatus } from '@kbn/workflows';
import type { WorkflowsServerPluginSetup } from '@kbn/workflows-management-plugin/server';
import { InProgressResolver, type InProgressCandidate } from './in_progress';

const request = httpServerMock.createKibanaRequest();
const SPACE_ID = 'space-1';

const investigation = (
  id: string,
  metadata: Record<string, MetadataFieldValue> = {}
): InProgressCandidate => ({ id, metadata: { status: 'open', ...metadata } });

interface Descendant {
  id: string;
  status: ExecutionStatus;
  /** Every run above it, root first. */
  chain: string[];
  invocation?: 'sync' | 'async';
}

const setup = ({
  statuses = {},
  descendants = [],
  withWorkflowsManagement = true,
}: {
  /** Status of each readable workflow execution, by id. Any other id reads as not found. */
  statuses?: Record<string, ExecutionStatus>;
  /** Active runs below others in a sub-workflow chain. */
  descendants?: Descendant[];
  withWorkflowsManagement?: boolean;
} = {}) => {
  const getWorkflowExecutionStatuses = jest.fn(async (ids: string[]) =>
    ids
      .filter((id) => statuses[id] !== undefined)
      .map((id) => ({ id, workflowId: 'workflow-1', status: statuses[id] }))
  );
  const getActiveDescendantExecutions = jest.fn(async (ancestorIds: string[]) =>
    descendants
      .filter(({ chain }) => chain.some((id) => ancestorIds.includes(id)))
      .map(({ id, status, chain, invocation = 'sync' }) => ({
        id,
        workflowId: `workflow-of-${id}`,
        status,
        executionChain: chain.map((executionId) => ({
          executionId,
          workflowId: `workflow-of-${executionId}`,
          invocation,
        })),
      }))
  );
  const logger = loggerMock.create();
  const resolver = new InProgressResolver({
    getWorkflowsManagement: () =>
      withWorkflowsManagement
        ? ({
            getWorkflowExecutionStatuses,
            getActiveDescendantExecutions,
          } as unknown as WorkflowsServerPluginSetup['management'])
        : undefined,
    logger,
  });
  return { resolver, getWorkflowExecutionStatuses, getActiveDescendantExecutions, logger };
};

describe('InProgressResolver', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('returns the open investigations with at least one workflow execution not finished', async () => {
    const { resolver } = setup({
      statuses: {
        'exec-running': ExecutionStatus.RUNNING,
        'exec-done': ExecutionStatus.COMPLETED,
        'exec-failed': ExecutionStatus.FAILED,
        'exec-waiting': ExecutionStatus.WAITING_FOR_INPUT,
      },
    });

    const ids = await resolver.findInProgressIds(request, SPACE_ID, [
      investigation('running', { workflow_execution_ids: ['exec-running'] }),
      investigation('done', { workflow_execution_ids: ['exec-done', 'exec-failed'] }),
      investigation('handed-over', { workflow_execution_ids: ['exec-done', 'exec-waiting'] }),
    ]);

    expect(ids).toEqual(new Set(['running', 'handed-over']));
  });

  it('is not in progress when closed or without workflow executions', async () => {
    const { resolver, getWorkflowExecutionStatuses } = setup({
      statuses: { 'exec-1': ExecutionStatus.RUNNING },
    });

    const ids = await resolver.findInProgressIds(request, SPACE_ID, [
      investigation('closed', { status: 'closed', workflow_execution_ids: ['exec-1'] }),
      investigation('no-executions'),
      investigation('empty-executions', { workflow_execution_ids: [] }),
    ]);

    expect(ids).toEqual(new Set());
    expect(getWorkflowExecutionStatuses).not.toHaveBeenCalled();
  });

  it('is not in progress while a run below its execution waits for input, at any depth', async () => {
    const { resolver } = setup({
      statuses: {
        'worker-parked': ExecutionStatus.WAITING_FOR_CHILD,
        'worker-async': ExecutionStatus.RUNNING,
      },
      descendants: [
        { id: 'bridge', status: ExecutionStatus.WAITING_FOR_CHILD, chain: ['worker-parked'] },
        {
          id: 'gate',
          status: ExecutionStatus.WAITING_FOR_INPUT,
          chain: ['worker-parked', 'bridge'],
        },
        {
          id: 'async-gate',
          status: ExecutionStatus.WAITING_FOR_INPUT,
          chain: ['worker-async'],
          invocation: 'async',
        },
      ],
    });

    const ids = await resolver.findInProgressIds(request, SPACE_ID, [
      investigation('parked', { workflow_execution_ids: ['worker-parked'] }),
      investigation('parked-async', { workflow_execution_ids: ['worker-async'] }),
    ]);

    expect(ids).toEqual(new Set());
  });

  it('stays in progress while runs below its execution are working', async () => {
    const { resolver } = setup({
      statuses: { worker: ExecutionStatus.WAITING_FOR_CHILD },
      descendants: [{ id: 'child', status: ExecutionStatus.RUNNING, chain: ['worker'] }],
    });

    const ids = await resolver.findInProgressIds(request, SPACE_ID, [
      investigation('working', { workflow_execution_ids: ['worker'] }),
    ]);

    expect(ids).toEqual(new Set(['working']));
  });

  it('is not parked by a run waiting for input below another execution', async () => {
    // A proposal gate an agent started on its own, or one left by an earlier run, is not part of
    // the running execution's chain.
    const { resolver } = setup({
      statuses: { 'follow-up': ExecutionStatus.RUNNING, other: ExecutionStatus.WAITING_FOR_CHILD },
      descendants: [{ id: 'gate', status: ExecutionStatus.WAITING_FOR_INPUT, chain: ['other'] }],
    });

    const ids = await resolver.findInProgressIds(request, SPACE_ID, [
      investigation('follow-up', { workflow_execution_ids: ['follow-up'] }),
    ]);

    expect(ids).toEqual(new Set(['follow-up']));
  });

  it('counts a run waiting only on children that predate the execution chain as parked', async () => {
    const { resolver } = setup({
      statuses: { legacy: ExecutionStatus.WAITING_FOR_CHILD, running: ExecutionStatus.RUNNING },
    });

    const ids = await resolver.findInProgressIds(request, SPACE_ID, [
      investigation('legacy', { workflow_execution_ids: ['legacy'] }),
      investigation('no-children', { workflow_execution_ids: ['running'] }),
    ]);

    expect(ids).toEqual(new Set(['no-children']));
  });

  it('searches below the running executions only, in one search', async () => {
    const { resolver, getActiveDescendantExecutions } = setup({
      statuses: {
        a: ExecutionStatus.RUNNING,
        b: ExecutionStatus.WAITING_FOR_CHILD,
        done: ExecutionStatus.COMPLETED,
      },
      descendants: [{ id: 'child', status: ExecutionStatus.RUNNING, chain: ['b'] }],
    });

    await resolver.findInProgressIds(request, SPACE_ID, [
      investigation('one', { workflow_execution_ids: ['a', 'done'] }),
      investigation('two', { workflow_execution_ids: ['b'] }),
    ]);

    expect(getActiveDescendantExecutions).toHaveBeenCalledTimes(1);
    expect(getActiveDescendantExecutions).toHaveBeenCalledWith(['a', 'b'], SPACE_ID, { request });
  });

  it('does not search for descendants when nothing is running', async () => {
    const { resolver, getActiveDescendantExecutions } = setup({
      statuses: { done: ExecutionStatus.COMPLETED },
    });

    const ids = await resolver.findInProgressIds(request, SPACE_ID, [
      investigation('a', { workflow_execution_ids: ['done'] }),
    ]);

    expect(ids).toEqual(new Set());
    expect(getActiveDescendantExecutions).not.toHaveBeenCalled();
  });

  it('reads each workflow execution once, in a single bulk read', async () => {
    const { resolver, getWorkflowExecutionStatuses } = setup({
      statuses: { shared: ExecutionStatus.COMPLETED, own: ExecutionStatus.RUNNING },
    });

    const ids = await resolver.findInProgressIds(request, SPACE_ID, [
      investigation('a', { workflow_execution_ids: ['shared'] }),
      investigation('b', { workflow_execution_ids: ['shared', 'own'] }),
    ]);

    expect(ids).toEqual(new Set(['b']));
    expect(getWorkflowExecutionStatuses).toHaveBeenCalledTimes(1);
    expect(getWorkflowExecutionStatuses).toHaveBeenCalledWith(['shared', 'own'], SPACE_ID, {
      request,
    });
  });

  it('counts a workflow execution that cannot be read as finished', async () => {
    const { resolver } = setup({ statuses: { readable: ExecutionStatus.RUNNING } });

    const ids = await resolver.findInProgressIds(request, SPACE_ID, [
      investigation('missing', { workflow_execution_ids: ['deleted'] }),
      investigation('running', { workflow_execution_ids: ['deleted', 'readable'] }),
    ]);

    expect(ids).toEqual(new Set(['running']));
  });

  it('counts every workflow execution as finished when the bulk read fails', async () => {
    const { resolver, getWorkflowExecutionStatuses, logger } = setup();
    getWorkflowExecutionStatuses.mockRejectedValue(new Error('index unavailable'));

    const ids = await resolver.findInProgressIds(request, SPACE_ID, [
      investigation('a', { workflow_execution_ids: ['exec-1'] }),
    ]);

    expect(ids).toEqual(new Set());
    expect(logger.debug).toHaveBeenCalledWith(expect.stringContaining('index unavailable'));
  });

  it('reads as not in progress when the descendants cannot be searched', async () => {
    const { resolver, getActiveDescendantExecutions, logger } = setup({
      statuses: { 'exec-1': ExecutionStatus.RUNNING },
    });
    getActiveDescendantExecutions.mockRejectedValue(new Error('executions index unavailable'));

    const ids = await resolver.findInProgressIds(request, SPACE_ID, [
      investigation('a', { workflow_execution_ids: ['exec-1'] }),
    ]);

    expect(ids).toEqual(new Set());
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('Could not resolve investigations in progress')
    );
  });

  it('is never in progress without the workflows management plugin', async () => {
    const { resolver, getWorkflowExecutionStatuses } = setup({
      withWorkflowsManagement: false,
    });

    const ids = await resolver.findInProgressIds(request, SPACE_ID, [
      investigation('a', { workflow_execution_ids: ['exec-1'] }),
    ]);

    expect(ids).toEqual(new Set());
    expect(getWorkflowExecutionStatuses).not.toHaveBeenCalled();
  });

  it('checks one investigation', async () => {
    const { resolver } = setup({
      statuses: { running: ExecutionStatus.RUNNING, done: ExecutionStatus.COMPLETED },
    });

    await expect(
      resolver.isInProgress(
        request,
        SPACE_ID,
        investigation('a', { workflow_execution_ids: ['running'] })
      )
    ).resolves.toBe(true);
    await expect(
      resolver.isInProgress(
        request,
        SPACE_ID,
        investigation('b', { workflow_execution_ids: ['done'] })
      )
    ).resolves.toBe(false);
  });
});
