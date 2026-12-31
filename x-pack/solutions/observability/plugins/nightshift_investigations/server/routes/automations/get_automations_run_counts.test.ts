/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServerMock } from '@kbn/core-http-server-mocks';
import { getAutomationsRunCountsRoute } from './get_automations_run_counts';
import { ExecutionStatus } from '@kbn/workflows';
import { getBoundInvestigationWorkflowId } from '../../lib/service_account/constants';
import { TRIGGER_STEP_IDS } from './trigger_run_outcomes';

const { handler } =
  getAutomationsRunCountsRoute['POST /internal/nightshift/automations/run_counts'];

const mockRequest = httpServerMock.createKibanaRequest();
const mockBulkGet = jest.fn();
const mockGetStatusCounts = jest.fn();
const mockSearchSteps = jest.fn();
const mockGetExecutionStatuses = jest.fn();
const getAutomationsSoClient = jest.fn().mockReturnValue({ bulkGet: mockBulkGet });
const getWorkflowsManagement = jest.fn();

const mockContext = {
  core: Promise.resolve({
    savedObjects: { client: { getCurrentNamespace: jest.fn().mockReturnValue('default') } },
  }),
};

const call = (body: { ids: string[]; startedAfter?: string; startedBefore?: string }) =>
  handler({
    request: mockRequest,
    params: { body },
    getAutomationsSoClient,
    getWorkflowsManagement,
    context: mockContext,
  } as never);

beforeEach(() => {
  jest.clearAllMocks();
  mockSearchSteps.mockResolvedValue({ results: [], total: 0 });
  mockGetExecutionStatuses.mockResolvedValue([]);
  getWorkflowsManagement.mockReturnValue({
    management: {
      getWorkflowExecutionStatusCounts: mockGetStatusCounts,
      searchStepExecutions: mockSearchSteps,
      getWorkflowExecutionStatuses: mockGetExecutionStatuses,
    },
  });
});

describe('POST /internal/nightshift/automations/run_counts', () => {
  it('folds execution statuses into run statuses and passes the time range through', async () => {
    mockBulkGet.mockResolvedValue({
      saved_objects: [{ id: 'a1', attributes: { workflowId: 'wf-1' } }],
    });
    mockGetStatusCounts.mockResolvedValue({
      'wf-1': {
        completed: 120,
        skipped: 2,
        pending: 1,
        waiting_for_input: 2,
        queued: 3,
        running: 4,
        failed: 5,
        cancelled: 6,
        timed_out: 7,
      },
    });

    const result = await call({ ids: ['a1'], startedAfter: 'now-7d', startedBefore: 'now' });

    expect(result).toEqual({
      counts: { a1: { succeeded: 120, skipped: 2, running: 10, failed: 18 } },
    });
    expect(mockGetStatusCounts).toHaveBeenCalledWith(
      { workflowIds: ['wf-1'], startedAfter: 'now-7d', startedBefore: 'now', request: mockRequest },
      'default'
    );
  });

  it('moves skip_reason runs whose parent completed in range from succeeded to skipped', async () => {
    mockBulkGet.mockResolvedValue({
      saved_objects: [{ id: 'a1', attributes: { workflowId: 'wf-1' } }],
    });
    const completedParents = new Set(['r0', 'r1', 'r100']);
    mockGetStatusCounts.mockImplementation(async ({ executionIds }) => ({
      'wf-1': executionIds
        ? { completed: executionIds.filter((id: string) => completedParents.has(id)).length }
        : { completed: 150, skipped: 1 },
    }));
    const skipped = (workflowRunId: string) => ({
      workflowRunId,
      output: { skip_reason: 'daily_limit' },
    });
    mockSearchSteps.mockImplementation(async ({ page }) => ({
      results:
        page === 1
          ? Array.from({ length: 100 }, (_, i) => skipped(`r${i}`))
          : [
              skipped('r1'),
              skipped('r100'),
              skipped('r101'),
              skipped('r100'),
              { workflowRunId: 'ok', output: { investigation_id: 'x' } },
            ],
      total: 105,
    }));

    const result = await call({ ids: ['a1'], startedAfter: 'now-7d' });

    expect(result).toEqual({
      counts: { a1: { succeeded: 147, skipped: 4, running: 0, failed: 0 } },
    });
    expect(mockSearchSteps).toHaveBeenCalledTimes(2);
    expect(mockSearchSteps.mock.calls[0][0].stepId).toEqual(TRIGGER_STEP_IDS);
    expect(mockGetStatusCounts).toHaveBeenLastCalledWith(
      expect.objectContaining({ startedAfter: 'now-7d', executionIds: expect.any(Array) }),
      'default'
    );
  });

  it('moves runs whose investigation did not finish from succeeded to failed', async () => {
    mockBulkGet.mockResolvedValue({
      saved_objects: [{ id: 'a1', attributes: { workflowId: 'wf-1' } }],
    });
    const completedParents = new Set(['r1', 'r2']);
    mockGetStatusCounts.mockImplementation(async ({ executionIds }) => ({
      'wf-1': executionIds
        ? { completed: executionIds.filter((id: string) => completedParents.has(id)).length }
        : { completed: 10, failed: 1 },
    }));
    mockSearchSteps.mockResolvedValue({
      results: [
        { workflowRunId: 'r1', output: { execution_id: 'investigation-1' } },
        { workflowRunId: 'r2', output: { execution_id: 'investigation-2' } },
        { workflowRunId: 'r3', output: { execution_id: 'investigation-3' } },
        { workflowRunId: 'r4', output: { skip_reason: 'daily_limit' } },
      ],
      total: 4,
    });
    const workflowId = getBoundInvestigationWorkflowId('default');
    mockGetExecutionStatuses.mockResolvedValue([
      { id: 'investigation-1', workflowId, status: ExecutionStatus.FAILED },
      { id: 'investigation-2', workflowId, status: ExecutionStatus.TIMED_OUT },
      { id: 'investigation-3', workflowId, status: ExecutionStatus.COMPLETED },
    ]);

    const result = await call({ ids: ['a1'], startedAfter: 'now-7d', startedBefore: 'now' });

    expect(result).toEqual({
      counts: { a1: { succeeded: 8, skipped: 0, running: 0, failed: 3 } },
    });
    expect(mockGetStatusCounts).toHaveBeenLastCalledWith(
      {
        workflowIds: ['wf-1'],
        executionIds: ['r1', 'r2'],
        startedAfter: 'now-7d',
        startedBefore: 'now',
        request: mockRequest,
      },
      'default'
    );
  });

  it('does not count a failed investigation whose dispatch run is outside the range', async () => {
    mockBulkGet.mockResolvedValue({
      saved_objects: [{ id: 'a1', attributes: { workflowId: 'wf-1' } }],
    });
    mockGetStatusCounts.mockImplementation(async ({ executionIds }) => ({
      'wf-1': executionIds ? {} : { completed: 5 },
    }));
    mockSearchSteps.mockResolvedValue({
      results: [{ workflowRunId: 'old', output: { execution_id: 'investigation-1' } }],
      total: 1,
    });
    mockGetExecutionStatuses.mockResolvedValue([
      {
        id: 'investigation-1',
        workflowId: getBoundInvestigationWorkflowId('default'),
        status: ExecutionStatus.FAILED,
      },
    ]);

    const result = await call({ ids: ['a1'], startedAfter: 'now-1d' });

    expect(result).toEqual({ counts: { a1: { succeeded: 5, skipped: 0, running: 0, failed: 0 } } });
  });

  it('does not subtract skipped steps whose parent execution is outside the range', async () => {
    mockBulkGet.mockResolvedValue({
      saved_objects: [{ id: 'a1', attributes: { workflowId: 'wf-1' } }],
    });
    mockGetStatusCounts.mockImplementation(async ({ executionIds }) => ({
      'wf-1': executionIds ? {} : { completed: 5 },
    }));
    mockSearchSteps.mockResolvedValue({
      results: [{ workflowRunId: 'old', output: { skip_reason: 'daily_limit' } }],
      total: 1,
    });

    const result = await call({ ids: ['a1'], startedAfter: 'now-1d' });

    expect(result).toEqual({ counts: { a1: { succeeded: 5, skipped: 0, running: 0, failed: 0 } } });
  });

  it('returns zeros for automations without a workflow or without runs', async () => {
    mockBulkGet.mockResolvedValue({
      saved_objects: [
        { id: 'no-wf', attributes: {} },
        { id: 'no-runs', attributes: { workflowId: 'wf-2' } },
        { id: 'missing', error: { statusCode: 404 } },
      ],
    });
    mockGetStatusCounts.mockResolvedValue({});

    const result = await call({ ids: ['no-wf', 'no-runs', 'missing'] });

    const zeros = { succeeded: 0, running: 0, failed: 0, skipped: 0 };
    expect(result).toEqual({ counts: { 'no-wf': zeros, 'no-runs': zeros, missing: zeros } });
    expect(mockGetStatusCounts).toHaveBeenCalledWith(
      expect.objectContaining({ workflowIds: ['wf-2'] }),
      'default'
    );
  });

  it('does not scan skipped runs for a workflow missing from the access-filtered counts', async () => {
    mockBulkGet.mockResolvedValue({
      saved_objects: [
        { id: 'readable', attributes: { workflowId: 'wf-ok' } },
        { id: 'private', attributes: { workflowId: 'wf-private' } },
      ],
    });
    mockGetStatusCounts.mockResolvedValue({ 'wf-ok': { completed: 3 } });
    mockSearchSteps.mockImplementation(async ({ workflowId }) => {
      if (workflowId === 'wf-private') throw new Error('forbidden');
      return { results: [], total: 0 };
    });

    const result = await call({ ids: ['readable', 'private'] });

    expect(result).toEqual({
      counts: {
        readable: { succeeded: 3, skipped: 0, running: 0, failed: 0 },
        private: { succeeded: 0, skipped: 0, running: 0, failed: 0 },
      },
    });
    expect(mockSearchSteps).not.toHaveBeenCalledWith(
      expect.objectContaining({ workflowId: 'wf-private' }),
      expect.anything()
    );
  });

  it('throws 503 when workflows management is unavailable', async () => {
    getWorkflowsManagement.mockReturnValue(undefined);

    await expect(call({ ids: ['a1'] })).rejects.toMatchObject({
      output: { statusCode: 503 },
    });
  });
});
