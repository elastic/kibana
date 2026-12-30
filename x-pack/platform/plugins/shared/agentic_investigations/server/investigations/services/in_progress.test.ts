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
const INVESTIGATION_WORKFLOW_ID = 'investigation-workflow';
/** A registered workflow that runs the investigation workflow as a step, like a space entry point. */
const ENTRY_WORKFLOW_ID = 'entry-workflow';

const investigation = (
  id: string,
  metadata: Record<string, MetadataFieldValue> = {}
): InProgressCandidate => ({ id, metadata: { status: 'open', ...metadata } });

interface Descendant {
  id: string;
  status: ExecutionStatus;
  /** Every run above it, root first. */
  chain: string[];
}

/** The ids among the given investigations that are in progress. */
const findInProgressIds = async (
  resolver: InProgressResolver,
  conversations: InProgressCandidate[]
): Promise<Set<string>> => {
  const states = await resolver.findRunStates(request, SPACE_ID, conversations);
  return new Set([...states].filter(([, { inProgress }]) => inProgress).map(([id]) => id));
};

const setup = ({
  statuses = {},
  descendants = [],
  withWorkflowsManagement = true,
  details = {},
  workflowIds = {},
}: {
  /** Status of each readable workflow execution, by id. Any other id reads as not found. */
  statuses?: Record<string, ExecutionStatus>;
  /** Readable runs below others in a sub-workflow chain. */
  descendants?: Descendant[];
  withWorkflowsManagement?: boolean;
  /** `error` and `title` input of readable executions, by id. */
  details?: Record<string, { error?: string; errorType?: string; title?: string } | Error>;
  /** Workflow of each execution, by id. Unlisted ones run the registered investigation workflow. */
  workflowIds?: Record<string, string>;
} = {}) => {
  const getWorkflowExecution = jest.fn(async (id: string) => {
    const detail = details[id];
    if (detail instanceof Error) {
      throw detail;
    }
    return {
      id,
      ...(detail?.error && { error: { type: detail.errorType ?? 'Error', message: detail.error } }),
      context: { inputs: { ...(detail?.title && { title: detail.title }) } },
    };
  });
  const getWorkflowExecutionStatuses = jest.fn(async (ids: string[]) =>
    ids
      .filter((id) => statuses[id] !== undefined)
      .map((id) => ({
        id,
        workflowId: workflowIds[id] ?? INVESTIGATION_WORKFLOW_ID,
        status: statuses[id],
      }))
  );
  const getDescendantExecutionStatusCounts = jest.fn(
    async ({ executionIds, statuses: wanted }: { executionIds: string[]; statuses?: string[] }) => {
      const counts: Record<string, Partial<Record<ExecutionStatus, number>>> = {};
      for (const { status, chain } of descendants) {
        if (wanted && !wanted.includes(status)) {
          continue;
        }
        for (const ancestor of chain.filter((id) => executionIds.includes(id))) {
          counts[ancestor] = {
            ...counts[ancestor],
            [status]: (counts[ancestor]?.[status] ?? 0) + 1,
          };
        }
      }
      return counts;
    }
  );
  const logger = loggerMock.create();
  const resolver = new InProgressResolver({
    getWorkflowsManagement: () =>
      withWorkflowsManagement
        ? ({
            getWorkflowExecutionStatuses,
            getWorkflowExecution,
            getDescendantExecutionStatusCounts,
          } as unknown as WorkflowsServerPluginSetup['management'])
        : undefined,
    isInvestigationRun: (workflowId, spaceId) =>
      [INVESTIGATION_WORKFLOW_ID, ENTRY_WORKFLOW_ID].includes(workflowId) && spaceId === SPACE_ID,
    logger,
  });
  return {
    resolver,
    getWorkflowExecutionStatuses,
    getWorkflowExecution,
    getDescendantExecutionStatusCounts,
    logger,
  };
};

describe('InProgressResolver', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('returns the open investigations with at least one workflow execution working', async () => {
    const { resolver } = setup({
      statuses: {
        'exec-running': ExecutionStatus.RUNNING,
        'exec-done': ExecutionStatus.COMPLETED,
        'exec-failed': ExecutionStatus.FAILED,
        'exec-waiting': ExecutionStatus.WAITING_FOR_INPUT,
      },
    });

    const ids = await findInProgressIds(resolver, [
      investigation('running', { workflow_execution_ids: ['exec-running'] }),
      investigation('done', { workflow_execution_ids: ['exec-done', 'exec-failed'] }),
      investigation('handed-over', { workflow_execution_ids: ['exec-done', 'exec-waiting'] }),
    ]);

    expect(ids).toEqual(new Set(['running']));
  });

  it('is not in progress while its execution itself waits for input', async () => {
    const { resolver, getDescendantExecutionStatusCounts } = setup({
      statuses: { 'exec-approval': ExecutionStatus.WAITING_FOR_INPUT },
    });

    const ids = await findInProgressIds(resolver, [
      investigation('approval', { workflow_execution_ids: ['exec-approval'] }),
    ]);

    expect(ids).toEqual(new Set());
    expect(getDescendantExecutionStatusCounts).not.toHaveBeenCalled();
  });

  it('is not in progress when closed or without workflow executions', async () => {
    const { resolver, getWorkflowExecutionStatuses } = setup({
      statuses: { 'exec-1': ExecutionStatus.RUNNING },
    });

    const ids = await findInProgressIds(resolver, [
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
        },
      ],
    });

    const ids = await findInProgressIds(resolver, [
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

    const ids = await findInProgressIds(resolver, [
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

    const ids = await findInProgressIds(resolver, [
      investigation('follow-up', { workflow_execution_ids: ['follow-up'] }),
    ]);

    expect(ids).toEqual(new Set(['follow-up']));
  });

  it('stays in progress while waiting for the parent to resume after its child finished', async () => {
    const { resolver } = setup({
      statuses: { worker: ExecutionStatus.WAITING_FOR_CHILD },
      descendants: [{ id: 'child', status: ExecutionStatus.COMPLETED, chain: ['worker'] }],
    });

    const ids = await findInProgressIds(resolver, [
      investigation('resuming', { workflow_execution_ids: ['worker'] }),
    ]);

    expect(ids).toEqual(new Set(['resuming']));
  });

  it('stays in progress while waiting for a child that is not found yet', async () => {
    // A child created without a refresh, or one that predates the execution chain.
    const { resolver } = setup({ statuses: { worker: ExecutionStatus.WAITING_FOR_CHILD } });

    const ids = await findInProgressIds(resolver, [
      investigation('starting', { workflow_execution_ids: ['worker'] }),
    ]);

    expect(ids).toEqual(new Set(['starting']));
  });

  it('counts below the running executions only, in one aggregation', async () => {
    const { resolver, getDescendantExecutionStatusCounts } = setup({
      statuses: {
        a: ExecutionStatus.RUNNING,
        b: ExecutionStatus.WAITING_FOR_CHILD,
        done: ExecutionStatus.COMPLETED,
      },
      descendants: [{ id: 'child', status: ExecutionStatus.RUNNING, chain: ['b'] }],
    });

    await findInProgressIds(resolver, [
      investigation('one', { workflow_execution_ids: ['a', 'done'] }),
      investigation('two', { workflow_execution_ids: ['b'] }),
    ]);

    expect(getDescendantExecutionStatusCounts).toHaveBeenCalledTimes(1);
    expect(getDescendantExecutionStatusCounts).toHaveBeenCalledWith(
      { executionIds: ['a', 'b'], statuses: [ExecutionStatus.WAITING_FOR_INPUT], request },
      SPACE_ID
    );
  });

  it('does not count descendants when nothing is running', async () => {
    const { resolver, getDescendantExecutionStatusCounts } = setup({
      statuses: { done: ExecutionStatus.COMPLETED },
    });

    const ids = await findInProgressIds(resolver, [
      investigation('a', { workflow_execution_ids: ['done'] }),
    ]);

    expect(ids).toEqual(new Set());
    expect(getDescendantExecutionStatusCounts).not.toHaveBeenCalled();
  });

  it('reads each workflow execution once, in a single bulk read', async () => {
    const { resolver, getWorkflowExecutionStatuses } = setup({
      statuses: { shared: ExecutionStatus.COMPLETED, own: ExecutionStatus.RUNNING },
    });

    const ids = await findInProgressIds(resolver, [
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

    const ids = await findInProgressIds(resolver, [
      investigation('missing', { workflow_execution_ids: ['deleted'] }),
      investigation('running', { workflow_execution_ids: ['deleted', 'readable'] }),
    ]);

    expect(ids).toEqual(new Set(['running']));
  });

  it('counts every workflow execution as finished when the bulk read fails', async () => {
    const { resolver, getWorkflowExecutionStatuses, logger } = setup();
    getWorkflowExecutionStatuses.mockRejectedValue(new Error('index unavailable'));

    const ids = await findInProgressIds(resolver, [
      investigation('a', { workflow_execution_ids: ['exec-1'] }),
    ]);

    expect(ids).toEqual(new Set());
    expect(logger.debug).toHaveBeenCalledWith(expect.stringContaining('index unavailable'));
  });

  it('reads as not in progress when the descendants cannot be counted', async () => {
    const { resolver, getDescendantExecutionStatusCounts, logger } = setup({
      statuses: { 'exec-1': ExecutionStatus.RUNNING },
    });
    getDescendantExecutionStatusCounts.mockRejectedValue(new Error('executions index unavailable'));

    const ids = await findInProgressIds(resolver, [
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

    const ids = await findInProgressIds(resolver, [
      investigation('a', { workflow_execution_ids: ['exec-1'] }),
    ]);

    expect(ids).toEqual(new Set());
    expect(getWorkflowExecutionStatuses).not.toHaveBeenCalled();
  });

  describe('findRunStates', () => {
    it('reports the latest run when it failed, timed out, or was cancelled', async () => {
      const { resolver } = setup({
        statuses: {
          failed: ExecutionStatus.FAILED,
          'timed-out': ExecutionStatus.TIMED_OUT,
          cancelled: ExecutionStatus.CANCELLED,
        },
        details: { failed: { error: ' Sandbox allocate failed ', title: ' Checkout errors ' } },
      });

      const states = await resolver.findRunStates(request, SPACE_ID, [
        investigation('a', { workflow_execution_ids: ['failed'] }),
        investigation('b', { workflow_execution_ids: ['timed-out'] }),
        investigation('c', { workflow_execution_ids: ['cancelled'] }),
      ]);

      expect(states.get('a')).toEqual({
        inProgress: false,
        lastUnsuccessfulRun: {
          status: 'failed',
          executionId: 'failed',
          reason: 'Sandbox allocate failed',
          title: 'Checkout errors',
        },
      });
      expect(states.get('b')).toEqual({
        inProgress: false,
        lastUnsuccessfulRun: { status: 'timed_out', executionId: 'timed-out' },
      });
      expect(states.get('c')).toEqual({
        inProgress: false,
        lastUnsuccessfulRun: { status: 'cancelled', executionId: 'cancelled' },
      });
    });

    it('reports no failure when a later run succeeded or is still running', async () => {
      const { resolver } = setup({
        statuses: {
          failed: ExecutionStatus.FAILED,
          completed: ExecutionStatus.COMPLETED,
          running: ExecutionStatus.RUNNING,
        },
      });

      const states = await resolver.findRunStates(request, SPACE_ID, [
        investigation('recovered', { workflow_execution_ids: ['failed', 'completed'] }),
        investigation('retrying', { workflow_execution_ids: ['failed', 'running'] }),
      ]);

      expect(states.get('recovered')).toEqual({ inProgress: false });
      expect(states.get('retrying')).toEqual({ inProgress: true });
    });

    it('reports only runs of registered workflows as unsuccessful, and still counts the others as in progress', async () => {
      const { resolver } = setup({
        statuses: {
          'batch-failed': ExecutionStatus.FAILED,
          'batch-running': ExecutionStatus.RUNNING,
          'investigation-failed': ExecutionStatus.FAILED,
          'batch-completed': ExecutionStatus.COMPLETED,
        },
        workflowIds: {
          'batch-failed': 'batch-workflow',
          'batch-running': 'batch-workflow',
          'batch-completed': 'batch-workflow',
        },
      });

      const states = await resolver.findRunStates(request, SPACE_ID, [
        investigation('triaged', { workflow_execution_ids: ['batch-failed'] }),
        investigation('triaging', { workflow_execution_ids: ['batch-running'] }),
        investigation('failed', {
          workflow_execution_ids: ['investigation-failed', 'batch-completed'],
        }),
      ]);

      expect(states.get('triaged')).toEqual({ inProgress: false });
      expect(states.get('triaging')).toEqual({ inProgress: true });
      expect(states.get('failed')?.lastUnsuccessfulRun?.executionId).toBe('investigation-failed');
    });

    it('reads a run cancelled by the step timeout of the run that started it as timed out', async () => {
      const { resolver } = setup({
        statuses: {
          'entry-timed-out': ExecutionStatus.FAILED,
          'child-of-timed-out': ExecutionStatus.CANCELLED,
          'entry-failed': ExecutionStatus.FAILED,
          'child-of-failed': ExecutionStatus.CANCELLED,
          'entry-cancelled': ExecutionStatus.CANCELLED,
          'child-of-cancelled': ExecutionStatus.CANCELLED,
        },
        workflowIds: {
          'entry-timed-out': ENTRY_WORKFLOW_ID,
          'entry-failed': ENTRY_WORKFLOW_ID,
          'entry-cancelled': ENTRY_WORKFLOW_ID,
        },
        details: {
          'entry-timed-out': {
            error: 'Step execution exceeded the configured timeout of 20s.',
            errorType: 'TimeoutError',
          },
          'entry-failed': { error: 'Sub-workflow execution cancelled: Cancelled by user' },
        },
      });

      const states = await resolver.findRunStates(request, SPACE_ID, [
        investigation('timed-out', {
          workflow_execution_ids: ['entry-timed-out', 'child-of-timed-out'],
        }),
        investigation('child-cancelled', {
          workflow_execution_ids: ['entry-failed', 'child-of-failed'],
        }),
        investigation('cancelled', {
          workflow_execution_ids: ['entry-cancelled', 'child-of-cancelled'],
        }),
      ]);

      expect(states.get('timed-out')?.lastUnsuccessfulRun).toMatchObject({
        status: 'timed_out',
        reason: 'Step execution exceeded the configured timeout of 20s.',
      });
      expect(states.get('child-cancelled')?.lastUnsuccessfulRun?.status).toBe('cancelled');
      expect(states.get('cancelled')?.lastUnsuccessfulRun?.status).toBe('cancelled');
    });

    it('skips executions that cannot be read when finding the latest run', async () => {
      const { resolver } = setup({ statuses: { failed: ExecutionStatus.FAILED } });

      const states = await resolver.findRunStates(request, SPACE_ID, [
        investigation('a', { workflow_execution_ids: ['failed', 'unreadable'] }),
      ]);

      expect(states.get('a')?.lastUnsuccessfulRun?.status).toBe('failed');
    });

    it('does not report a failure for closed investigations', async () => {
      const { resolver } = setup({ statuses: { failed: ExecutionStatus.FAILED } });

      const states = await resolver.findRunStates(request, SPACE_ID, [
        investigation('closed', { status: 'closed', workflow_execution_ids: ['failed'] }),
      ]);

      expect(states.size).toBe(0);
    });

    it('still reports the failure when the run details cannot be read', async () => {
      const { resolver } = setup({
        statuses: { failed: ExecutionStatus.FAILED },
        details: { failed: new Error('boom') },
      });

      const states = await resolver.findRunStates(request, SPACE_ID, [
        investigation('a', { workflow_execution_ids: ['failed'] }),
      ]);

      expect(states.get('a')).toEqual({
        inProgress: false,
        lastUnsuccessfulRun: { status: 'failed', executionId: 'failed' },
      });
    });

    it('reads no run details with includeDetails: false, and adds them for the states given', async () => {
      const { resolver, getWorkflowExecution } = setup({
        statuses: { failed: ExecutionStatus.FAILED, other: ExecutionStatus.TIMED_OUT },
        details: { failed: { error: 'boom', title: 'Checkout errors' } },
      });
      const candidates = [
        investigation('a', { workflow_execution_ids: ['failed'] }),
        investigation('b', { workflow_execution_ids: ['other'] }),
      ];

      const states = await resolver.findRunStates(request, SPACE_ID, candidates, {
        includeDetails: false,
      });

      expect(getWorkflowExecution).not.toHaveBeenCalled();
      expect(states.get('a')?.lastUnsuccessfulRun).toEqual({
        status: 'failed',
        executionId: 'failed',
      });

      const withDetails = await resolver.addRunDetails(
        request,
        SPACE_ID,
        new Map(states.has('a') ? [['a', { ...states.get('a'), inProgress: false }]] : [])
      );

      expect(getWorkflowExecution).toHaveBeenCalledTimes(1);
      expect(withDetails.get('a')?.lastUnsuccessfulRun).toEqual({
        status: 'failed',
        executionId: 'failed',
        reason: 'boom',
        title: 'Checkout errors',
      });
      // The states it was given are left as they were.
      expect(states.get('a')?.lastUnsuccessfulRun?.reason).toBeUndefined();
    });

    it('reads run details only for investigations whose latest run did not succeed', async () => {
      const { resolver, getWorkflowExecution } = setup({
        statuses: { failed: ExecutionStatus.FAILED, completed: ExecutionStatus.COMPLETED },
      });

      await resolver.findRunStates(request, SPACE_ID, [
        investigation('a', { workflow_execution_ids: ['failed'] }),
        investigation('b', { workflow_execution_ids: ['completed'] }),
      ]);

      expect(getWorkflowExecution).toHaveBeenCalledTimes(1);
      expect(getWorkflowExecution).toHaveBeenCalledWith('failed', SPACE_ID, {
        omitStepExecutions: true,
        request,
      });
    });
  });
});
