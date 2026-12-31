/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServerMock } from '@kbn/core-http-server-mocks';
import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import { ExecutionStatus } from '@kbn/workflows';
import { getBoundInvestigationWorkflowId } from '../../lib/service_account/constants';
import { listAutomationRunsRoute } from './list_automation_runs';

const { handler } = listAutomationRunsRoute['GET /internal/nightshift/automations/{id}/runs'];

const mockRequest = httpServerMock.createKibanaRequest();

const mockGet = jest.fn();
const mockBudgetGet = jest.fn();
const getAutomationsSoClient = jest.fn().mockReturnValue({
  get: (type: string, id: string) =>
    (type === 'nightshift-automation-budget' ? mockBudgetGet : mockGet)(type, id),
});

const mockGetWorkflowExecutions = jest.fn();
const mockSearchStepExecutions = jest.fn();
const mockGetWorkflowExecutionStatuses = jest.fn();
const mockGetWorkflowExecution = jest.fn();
const mockBulkGetUserProfiles = jest.fn();
const logger = loggingSystemMock.createLogger();
const getWorkflowsManagement = jest.fn().mockReturnValue({
  management: {
    getWorkflowExecutions: mockGetWorkflowExecutions,
    searchStepExecutions: mockSearchStepExecutions,
    getWorkflowExecutionStatuses: mockGetWorkflowExecutionStatuses,
    getWorkflowExecution: mockGetWorkflowExecution,
  },
});

const mockContext = {
  core: Promise.resolve({
    savedObjects: {
      client: { getCurrentNamespace: jest.fn().mockReturnValue('default') },
    },
  }),
  resolve: jest.fn(),
};

const call = (
  id: string,
  query: { page?: number; size?: number; startedAfter?: string; startedBefore?: string } = {}
) =>
  handler({
    request: mockRequest,
    params: {
      path: { id },
      query: {
        page: query.page ?? 1,
        size: query.size ?? 20,
        startedAfter: query.startedAfter,
        startedBefore: query.startedBefore,
      },
    },
    getAutomationsSoClient,
    getWorkflowsManagement,
    getUserProfileService: async () => ({ bulkGet: mockBulkGetUserProfiles }),
    logger,
    context: mockContext,
  } as never);

beforeEach(() => {
  jest.clearAllMocks();
  mockBulkGetUserProfiles.mockResolvedValue([]);
  mockBudgetGet.mockRejectedValue(
    SavedObjectsErrorHelpers.createGenericNotFoundError('nightshift-automation-budget', 'auto-1')
  );
  mockSearchStepExecutions.mockResolvedValue({ results: [] });
  mockGetWorkflowExecutionStatuses.mockResolvedValue([]);
  mockGetWorkflowExecution.mockResolvedValue(null);
});

it.each([{ message: 'Investigate the alert' }, { instructions: 'Investigate the alert' }])(
  'returns mapped runs with the recorded prompt: %j',
  async (prompt) => {
    mockGet.mockResolvedValue({ attributes: { workflowId: 'wf-1', runtime: {} } });
    mockGetWorkflowExecutions.mockResolvedValue({
      results: [
        {
          id: 'exec-1',
          status: 'completed',
          startedAt: '2026-09-01T00:00:00.000Z',
          finishedAt: '2026-09-01T00:01:00.000Z',
          duration: 60000,
          triggeredBy: 'schedule',
        },
      ],
      total: 1,
      page: 1,
      size: 20,
    });
    mockSearchStepExecutions.mockResolvedValue({
      results: [
        {
          workflowRunId: 'exec-1',
          input: { title: 'Alert triage', ...prompt },
          output: { investigation_id: 'investigation-1', execution_id: 'investigation-run-1' },
        },
      ],
    });

    const result = await call('auto-1');

    expect(mockGetWorkflowExecutions).toHaveBeenCalledWith(
      {
        workflowId: 'wf-1',
        omitStepRuns: true,
        page: 1,
        size: 20,
        startedAfter: undefined,
        startedBefore: undefined,
        request: mockRequest,
      },
      'default'
    );
    expect(mockSearchStepExecutions).toHaveBeenCalledWith(
      {
        workflowId: 'wf-1',
        stepId: 'trigger_investigation',
        workflowExecutionIds: ['exec-1'],
        includeInput: true,
        includeOutput: true,
        startedAfter: undefined,
        startedBefore: undefined,
        page: 1,
        size: 1,
        sourceIncludes: ['workflowRunId', 'input', 'output'],
        request: mockRequest,
      },
      'default'
    );
    expect(result).toEqual({
      runs: [
        {
          id: 'exec-1',
          status: 'succeeded',
          startedAt: '2026-09-01T00:00:00.000Z',
          finishedAt: '2026-09-01T00:01:00.000Z',
          duration: 60000,
          triggeredBy: 'schedule',
          title: 'Alert triage',
          message: 'Investigate the alert',
          investigationId: 'investigation-1',
          investigationExecutionId: 'investigation-run-1',
          skipReason: null,
          dailyLimit: undefined,
          runsAsServiceAccount: false,
        },
      ],
      total: 1,
      usedToday: 0,
      page: 1,
      size: 20,
    });
  }
);

it.each([
  ['completed', 'succeeded'],
  ['running', 'running'],
  ['waiting_for_input', 'running'],
  ['queued', 'running'],
  ['failed', 'failed'],
  ['cancelled', 'failed'],
  ['timed_out', 'failed'],
  ['skipped', 'skipped'],
] as const)('maps workflow status %s to %s', async (status, expectedStatus) => {
  mockGet.mockResolvedValue({ attributes: { workflowId: 'wf-1', runtime: {} } });
  mockGetWorkflowExecutions.mockResolvedValue({
    results: [{ id: 'exec-1', status, startedAt: '2026-09-01T00:00:00.000Z' }],
    total: 1,
    page: 1,
    size: 20,
  });

  const result = await call('auto-1');

  expect(result.runs[0].status).toBe(expectedStatus);
});

it('returns an empty list when the automation has no workflowId yet', async () => {
  mockGet.mockResolvedValue({ attributes: {} });

  const result = await call('auto-1');

  expect(mockGetWorkflowExecutions).not.toHaveBeenCalled();
  expect(result).toEqual({ runs: [], total: 0, usedToday: 0, page: 1, size: 20 });
});

it('passes custom pagination to getWorkflowExecutions', async () => {
  mockGet.mockResolvedValue({ attributes: { workflowId: 'wf-1' } });
  mockGetWorkflowExecutions.mockResolvedValue({ results: [], total: 0, page: 2, size: 10 });

  await call('auto-1', { page: 2, size: 10 });

  expect(mockGetWorkflowExecutions).toHaveBeenCalledWith(
    expect.objectContaining({ page: 2, size: 10 }),
    'default'
  );
});

it('passes the selected time range to the workflow execution query', async () => {
  mockGet.mockResolvedValue({ attributes: { workflowId: 'wf-1' } });
  mockGetWorkflowExecutions.mockResolvedValue({ results: [], total: 0, page: 1, size: 100 });

  await call('auto-1', {
    startedAfter: '2026-09-01T00:00:00.000Z',
    startedBefore: '2026-09-03T00:00:00.000Z',
  });

  expect(mockGetWorkflowExecutions).toHaveBeenCalledWith(
    expect.objectContaining({
      startedAfter: '2026-09-01T00:00:00.000Z',
      startedBefore: '2026-09-03T00:00:00.000Z',
    }),
    'default'
  );
});

it('throws 503 when workflows management is not available', async () => {
  getWorkflowsManagement.mockReturnValueOnce(undefined);

  await expect(call('auto-1')).rejects.toMatchObject({ output: { statusCode: 503 } });
});

it('propagates saved-object 404 when the automation does not exist', async () => {
  const notFoundError = Object.assign(new Error('Not Found'), {
    output: { statusCode: 404 },
    isBoom: true,
  });
  mockGet.mockRejectedValue(notFoundError);

  await expect(call('missing-id')).rejects.toMatchObject({ output: { statusCode: 404 } });
});

it('links the executed alert branch of a mixed workflow', async () => {
  mockGet.mockResolvedValue({ attributes: { workflowId: 'wf-1', runtime: {} } });
  mockGetWorkflowExecutions.mockResolvedValue({
    results: [{ id: 'exec-1', status: 'completed', triggeredBy: 'alerting.v1.alertStatusChanged' }],
    total: 1,
  });
  mockSearchStepExecutions
    .mockResolvedValueOnce({ results: [{ workflowRunId: 'exec-1' }] })
    .mockResolvedValueOnce({
      results: [
        {
          workflowRunId: 'exec-1',
          input: { title: 'Alert' },
          output: { investigation_id: 'inv-alert' },
        },
      ],
    });
  const result = await call('auto-1');
  expect(result.runs[0]).toMatchObject({ title: 'Alert', investigationId: 'inv-alert' });
});

it.each([
  ['alerting.v1.alertStatusChanged', 'trigger_investigation_alert'],
  ['alerting.alertStatusChanged', 'trigger_investigation_alert_v2'],
  ['slack2.message', 'trigger_investigation_slack'],
  ['scheduled', 'trigger_investigation'],
])('links the %s branch of a workflow with all trigger kinds', async (triggeredBy, stepId) => {
  mockGet.mockResolvedValue({ attributes: { workflowId: 'wf-1', runtime: {} } });
  mockGetWorkflowExecutions.mockResolvedValue({
    results: [{ id: 'exec-1', status: 'completed', triggeredBy }],
    total: 1,
  });
  mockSearchStepExecutions.mockImplementation(async ({ stepId: requestedStepId }) => ({
    results: [
      {
        workflowRunId: 'exec-1',
        ...(requestedStepId === stepId
          ? {
              input: { title: triggeredBy },
              output: { investigation_id: `inv-${stepId}` },
            }
          : {}),
      },
    ],
  }));
  const result = await call('auto-1');
  expect(result.runs[0]).toMatchObject({ title: triggeredBy, investigationId: `inv-${stepId}` });
});

it.each([
  [
    { investigation_id: 'inv-1' },
    { status: 'succeeded', investigationId: 'inv-1', skipReason: null },
  ],
  [
    { skip_reason: 'no_open_investigation' },
    { status: 'skipped', investigationId: undefined, skipReason: 'no_open_investigation' },
  ],
])('reports a recovery follow-up with output %j', async (output, expected) => {
  mockGet.mockResolvedValue({ attributes: { workflowId: 'wf-1', runtime: {} } });
  mockGetWorkflowExecutions.mockResolvedValue({
    results: [{ id: 'exec-1', status: 'completed', triggeredBy: 'alerting.v1.alertStatusChanged' }],
    total: 1,
  });
  mockSearchStepExecutions.mockImplementation(async ({ stepId }) => ({
    results: stepId === 'follow_up_recovered_alert' ? [{ workflowRunId: 'exec-1', output }] : [],
  }));

  const result = await call('auto-1');
  expect(result.runs[0]).toMatchObject(expected);
});

it('links activation and recovery runs of an alert-only workflow to their own steps', async () => {
  mockGet.mockResolvedValue({ attributes: { workflowId: 'wf-1', runtime: {} } });
  mockGetWorkflowExecutions.mockResolvedValue({
    results: [
      { id: 'exec-active', status: 'completed', triggeredBy: 'alerting.v1.alertStatusChanged' },
      { id: 'exec-recovered', status: 'completed', triggeredBy: 'alerting.v1.alertStatusChanged' },
    ],
    total: 2,
  });
  mockSearchStepExecutions.mockImplementation(async ({ stepId }) => ({
    results:
      stepId === 'trigger_investigation'
        ? [
            {
              workflowRunId: 'exec-active',
              input: { title: 'Latency is too high' },
              output: { investigation_id: 'inv-1' },
            },
          ]
        : stepId === 'follow_up_recovered_alert'
          ? [
              {
                workflowRunId: 'exec-recovered',
                output: { investigation_id: 'inv-1', execution_id: 'exec-round' },
              },
            ]
          : [],
  }));

  const result = await call('auto-1');
  expect(result.runs).toEqual([
    expect.objectContaining({
      id: 'exec-active',
      status: 'succeeded',
      title: 'Latency is too high',
      investigationId: 'inv-1',
    }),
    expect.objectContaining({
      id: 'exec-recovered',
      status: 'succeeded',
      title: undefined,
      investigationId: 'inv-1',
      skipReason: null,
    }),
  ]);
});

it('titles a webhook recovery run after its alert, marked as recovered', async () => {
  mockGet.mockResolvedValue({ attributes: { workflowId: 'wf-1', runtime: {} } });
  mockGetWorkflowExecutions.mockResolvedValue({
    results: [
      { id: 'exec-active', status: 'completed', triggeredBy: 'inboundWebhook.received' },
      { id: 'exec-recovered', status: 'completed', triggeredBy: 'inboundWebhook.received' },
    ],
    total: 2,
  });
  mockSearchStepExecutions.mockImplementation(async ({ stepId }) => ({
    results:
      stepId === 'trigger_investigation'
        ? [
            {
              workflowRunId: 'exec-active',
              input: { title: 'Disk almost full on web-1' },
              output: { investigation_id: 'inv-1' },
            },
          ]
        : stepId === 'follow_up_recovered_alert'
          ? [
              {
                workflowRunId: 'exec-recovered',
                input: { rule_name: 'Disk almost full on web-1' },
                output: { investigation_id: 'inv-1' },
              },
            ]
          : [],
  }));

  const result = await call('auto-1');
  expect(result.runs.map(({ title }) => title)).toEqual([
    'Disk almost full on web-1',
    'Recovered: Disk almost full on web-1',
  ]);
});

it('titles a v2 alert recovery run after its rule, marked as recovered', async () => {
  mockGet.mockResolvedValue({ attributes: { workflowId: 'wf-1', runtime: {} } });
  mockGetWorkflowExecutions.mockResolvedValue({
    results: [{ id: 'exec-1', status: 'completed', triggeredBy: 'alerting.alertStatusChanged' }],
    total: 1,
  });
  mockSearchStepExecutions.mockImplementation(async ({ stepId }) => ({
    results:
      stepId === 'follow_up_recovered_alert_v2'
        ? [
            {
              workflowRunId: 'exec-1',
              input: { rule_name: 'High CPU on api-3' },
              output: { investigation_id: 'inv-1' },
            },
          ]
        : [],
  }));

  const result = await call('auto-1');
  expect(result.runs[0]).toMatchObject({
    title: 'Recovered: High CPU on api-3',
    investigationId: 'inv-1',
  });
});

it('reports a recovery follow-up that failed as failed, not skipped', async () => {
  mockGet.mockResolvedValue({ attributes: { workflowId: 'wf-1', runtime: {} } });
  mockGetWorkflowExecutions.mockResolvedValue({
    results: [{ id: 'exec-1', status: 'failed', triggeredBy: 'alerting.v1.alertStatusChanged' }],
    total: 1,
  });
  mockSearchStepExecutions.mockImplementation(async ({ stepId }) => ({
    results: stepId === 'follow_up_recovered_alert' ? [{ workflowRunId: 'exec-1' }] : [],
  }));

  const result = await call('auto-1');
  expect(result.runs[0]).toMatchObject({
    status: 'failed',
    investigationId: undefined,
    skipReason: null,
  });
});

it('reports budget denials as skipped, preserving the limit at dispatch and excluding them from usage', async () => {
  mockGet.mockResolvedValueOnce({
    attributes: { workflowId: 'wf-1', runtime: { dailyDispatchLimit: 10 } },
  });
  mockBudgetGet.mockResolvedValueOnce({
    attributes: { date: new Date().toISOString().slice(0, 10), used: 2 },
  });
  mockGetWorkflowExecutions.mockResolvedValue({
    results: [{ id: 'exec-1', status: 'completed', triggeredBy: 'scheduled' }],
    total: 3,
    page: 1,
    size: 20,
  });
  mockSearchStepExecutions.mockResolvedValue({
    results: [{ workflowRunId: 'exec-1', output: { skip_reason: 'daily_limit', daily_limit: 2 } }],
  });

  const result = await call('auto-1');
  expect(result).toMatchObject({
    total: 3,
    usedToday: 2,
    runs: [{ status: 'skipped', skipReason: 'daily_limit', dailyLimit: 2 }],
  });
  expect(result.runs[0].investigationId).toBeUndefined();
});

it('reports global investigation-limit denials as skipped with their own reason', async () => {
  mockGet.mockResolvedValueOnce({
    attributes: { workflowId: 'wf-1', runtime: { dailyDispatchLimit: 10 } },
  });
  mockGetWorkflowExecutions.mockResolvedValue({
    results: [{ id: 'exec-1', status: 'completed', triggeredBy: 'scheduled' }],
    total: 1,
    page: 1,
    size: 20,
  });
  mockSearchStepExecutions.mockResolvedValue({
    results: [{ workflowRunId: 'exec-1', output: { skip_reason: 'investigation_limit' } }],
  });

  const result = await call('auto-1');
  expect(result.runs[0]).toMatchObject({ status: 'skipped', skipReason: 'investigation_limit' });
  expect(result.runs[0].dailyLimit).toBeUndefined();
});

it('returns a truncated failure reason for failed runs only', async () => {
  mockGet.mockResolvedValue({ attributes: { workflowId: 'wf-1', runtime: {} } });
  mockGetWorkflowExecutions.mockResolvedValue({
    results: [
      { id: 'exec-failed', status: 'failed', error: { type: 'Error', message: 'x'.repeat(300) } },
      { id: 'exec-done', status: 'completed', error: { type: 'Error', message: 'ignored' } },
    ],
    total: 2,
  });

  const result = await call('auto-1');

  expect(result.runs[0].error).toBe('x'.repeat(200));
  expect(result.runs[1].error).toBeUndefined();
});

it('resolves readable manual executors while retaining their stable identities and investigation links', async () => {
  mockGet.mockResolvedValue({ attributes: { workflowId: 'wf-1', runtime: {} } });
  mockGetWorkflowExecutions.mockResolvedValue({
    results: [
      { id: 'full-name', triggeredBy: 'nightshift-automation-manual', executedBy: 'u_alice' },
      { id: 'same-user', triggeredBy: 'manual', executedBy: 'u_alice' },
      { id: 'username', triggeredBy: 'manual', executedBy: 'u_bob' },
      { id: 'legacy', triggeredBy: 'manual', executedBy: 'carol' },
      { id: 'automatic', triggeredBy: 'scheduled', executedBy: 'u_owner' },
    ].map((execution) => ({ ...execution, status: 'completed' })),
    total: 5,
    page: 1,
    size: 20,
  });
  mockBulkGetUserProfiles.mockResolvedValue([
    {
      uid: 'u_alice',
      user: { full_name: 'Alice Smith', email: 'alice@example.com', username: 'alice' },
    },
    { uid: 'u_bob', user: { username: 'bob' } },
  ]);
  mockSearchStepExecutions.mockResolvedValue({
    results: [{ workflowRunId: 'full-name', output: { investigation_id: 'investigation-1' } }],
  });

  const result = await call('auto-1');

  expect(result.runs).toMatchObject([
    {
      triggeredBy: 'manual',
      executedBy: 'u_alice',
      executedByDisplayName: 'Alice Smith',
      investigationId: 'investigation-1',
    },
    { executedBy: 'u_alice', executedByDisplayName: 'Alice Smith' },
    { executedBy: 'u_bob', executedByDisplayName: 'bob' },
    { executedBy: 'carol', executedByDisplayName: 'carol' },
    { executedBy: 'u_owner', executedByDisplayName: undefined },
  ]);
  expect(mockBulkGetUserProfiles).toHaveBeenCalledTimes(1);
  expect(mockBulkGetUserProfiles).toHaveBeenCalledWith({ uids: new Set(['u_alice', 'u_bob']) });
});

it('reports whether each run executed as a service account', async () => {
  mockGet.mockResolvedValue({ attributes: { workflowId: 'wf-1', runtime: {} } });
  mockGetWorkflowExecutions.mockResolvedValue({
    results: [
      {
        id: 'sa',
        status: 'completed',
        triggeredBy: 'scheduled',
        effectiveIdentity: { type: 'service_account', id: 'sa-1' },
      },
      { id: 'legacy', status: 'completed', triggeredBy: 'scheduled' },
    ],
    total: 2,
    page: 1,
    size: 20,
  });
  mockSearchStepExecutions.mockResolvedValue({ results: [] });

  const result = await call('auto-1');

  expect(result.runs.map(({ runsAsServiceAccount }) => runsAsServiceAccount)).toEqual([
    true,
    false,
  ]);
});

it.each(['missing', 'failed'])(
  'keeps history available without exposing a profile UID as a name when lookup is %s',
  async (lookup) => {
    mockGet.mockResolvedValue({ attributes: { workflowId: 'wf-1', runtime: {} } });
    mockGetWorkflowExecutions.mockResolvedValue({
      results: [
        { id: 'exec-1', status: 'completed', triggeredBy: 'manual', executedBy: 'u_missing' },
      ],
      total: 1,
      page: 1,
      size: 20,
    });
    if (lookup === 'failed') mockBulkGetUserProfiles.mockRejectedValue(new Error('Unavailable'));

    const result = await call('auto-1');

    expect(result.runs[0]).toMatchObject({
      id: 'exec-1',
      status: 'succeeded',
      executedBy: 'u_missing',
      executedByDisplayName: undefined,
    });
    expect(result.total).toBe(1);
  }
);

describe('investigation outcome', () => {
  const investigationWorkflowId = getBoundInvestigationWorkflowId('default');

  const seedRuns = (investigationStatus: ExecutionStatus | undefined) => {
    mockGet.mockResolvedValue({ attributes: { workflowId: 'wf-1', runtime: {} } });
    mockGetWorkflowExecutions.mockResolvedValue({
      results: [
        { id: 'dispatch-1', status: 'completed' },
        { id: 'dispatch-2', status: 'completed' },
      ],
      total: 2,
      page: 1,
      size: 20,
    });
    mockSearchStepExecutions.mockResolvedValue({
      results: [
        { workflowRunId: 'dispatch-1', output: { execution_id: 'investigation-1' } },
        { workflowRunId: 'dispatch-2', output: { execution_id: 'investigation-2' } },
      ],
    });
    mockGetWorkflowExecutionStatuses.mockResolvedValue([
      { id: 'investigation-1', workflowId: investigationWorkflowId, status: investigationStatus },
      {
        id: 'investigation-2',
        workflowId: investigationWorkflowId,
        status: ExecutionStatus.COMPLETED,
      },
    ]);
  };

  it('reports a run as failed, with the reason, when the investigation it started failed', async () => {
    seedRuns(ExecutionStatus.FAILED);
    mockGetWorkflowExecution.mockResolvedValue({
      error: { type: 'Error', message: 'Sandbox allocate failed' },
    });

    const { runs } = await call('auto-1');

    expect(runs.map(({ id, status, error }) => ({ id, status, error }))).toEqual([
      { id: 'dispatch-1', status: 'failed', error: 'Sandbox allocate failed' },
      { id: 'dispatch-2', status: 'succeeded', error: undefined },
    ]);
    expect(mockGetWorkflowExecution).toHaveBeenCalledTimes(1);
    expect(mockGetWorkflowExecution).toHaveBeenCalledWith('investigation-1', 'default', {
      omitStepExecutions: true,
      request: mockRequest,
    });
  });

  it.each([
    [ExecutionStatus.TIMED_OUT, 'The investigation timed out.'],
    [ExecutionStatus.CANCELLED, 'The investigation was cancelled.'],
  ])('reports a %s investigation as failed with a reason for the status', async (status, error) => {
    seedRuns(status);

    const { runs } = await call('auto-1');

    expect(runs[0]).toMatchObject({ status: 'failed', error });
  });

  it('truncates the investigation failure reason like other run errors', async () => {
    seedRuns(ExecutionStatus.FAILED);
    mockGetWorkflowExecution.mockResolvedValue({
      error: { type: 'Error', message: 'x'.repeat(300) },
    });

    expect((await call('auto-1')).runs[0].error).toBe('x'.repeat(200));
  });

  it('keeps the run succeeded while the investigation runs or when its outcome is unreadable', async () => {
    seedRuns(ExecutionStatus.RUNNING);
    expect((await call('auto-1')).runs[0].status).toBe('succeeded');

    mockGetWorkflowExecutionStatuses.mockRejectedValue(new Error('unavailable'));
    expect((await call('auto-1')).runs[0].status).toBe('succeeded');
  });

  it('ignores executions that are not investigation runs', async () => {
    seedRuns(ExecutionStatus.FAILED);
    mockGetWorkflowExecutionStatuses.mockResolvedValue([
      { id: 'investigation-1', workflowId: 'another-workflow', status: ExecutionStatus.FAILED },
    ]);

    expect((await call('auto-1')).runs[0].status).toBe('succeeded');
  });

  it('keeps a failed reason when the failed investigation has no readable error', async () => {
    seedRuns(ExecutionStatus.FAILED);
    mockGetWorkflowExecution.mockRejectedValue(new Error('boom'));

    expect((await call('auto-1')).runs[0]).toMatchObject({ status: 'failed', error: undefined });
  });

  it('does not look up investigations of runs that already failed or were skipped', async () => {
    mockGet.mockResolvedValue({ attributes: { workflowId: 'wf-1', runtime: {} } });
    mockGetWorkflowExecutions.mockResolvedValue({
      results: [
        { id: 'dispatch-failed', status: 'failed' },
        { id: 'dispatch-skipped', status: 'completed' },
      ],
      total: 2,
      page: 1,
      size: 20,
    });
    mockSearchStepExecutions.mockResolvedValue({
      results: [
        { workflowRunId: 'dispatch-failed', output: { execution_id: 'investigation-1' } },
        { workflowRunId: 'dispatch-skipped', output: { skip_reason: 'daily_limit' } },
      ],
    });

    await call('auto-1');

    expect(mockGetWorkflowExecutionStatuses).not.toHaveBeenCalled();
  });
});
