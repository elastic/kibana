/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderHook, waitFor } from '@testing-library/react';
import type { QueryClient } from '@kbn/react-query';
import type { WorkflowExecutionListDto } from '@kbn/workflows';
import { ExecutionStatus, ExecutionType } from '@kbn/workflows/types/v1';
import { useWorkflowsApi } from '@kbn/workflows-ui';
import { createMockWorkflowApi, type MockWorkflowApi } from '@kbn/workflows-ui/mocks';
import { useWorkflowExecutions } from './use_workflow_executions';
import { createQueryClientWrapper, createTestQueryClient } from '../../../shared/test_utils';

jest.mock('@kbn/workflows-ui', () => ({
  useWorkflowsApi: jest.fn(),
}));

const mockUseWorkflowsApi = useWorkflowsApi as jest.MockedFunction<typeof useWorkflowsApi>;

describe('useWorkflowExecutions', () => {
  let mockWorkflowApi: MockWorkflowApi;
  let mockGetWorkflowExecutions: jest.MockedFunction<MockWorkflowApi['getWorkflowExecutions']>;
  let queryClient: QueryClient;

  const executionsPage1: WorkflowExecutionListDto = {
    results: [
      {
        id: 'exec-1',
        spaceId: 'default',
        status: ExecutionStatus.COMPLETED,
        isTestRun: false,
        startedAt: '2024-01-01T10:00:00Z',
        finishedAt: '2024-01-01T10:01:00Z',
        error: null,
        duration: 60_000,
        workflowId: 'wf-1',
        workflowName: 'Test Workflow',
      },
      {
        id: 'exec-2',
        spaceId: 'default',
        status: ExecutionStatus.RUNNING,
        isTestRun: false,
        startedAt: '2024-01-01T11:00:00Z',
        finishedAt: '2024-01-01T11:00:00Z',
        error: null,
        duration: 1_000,
        workflowId: 'wf-1',
        workflowName: 'Test Workflow',
      },
    ],
    page: 1,
    size: 50,
    total: 2,
  };

  const renderExecutionsHook = (
    params: Parameters<typeof useWorkflowExecutions>[0],
    options?: Parameters<typeof useWorkflowExecutions>[1]
  ) =>
    renderHook(() => useWorkflowExecutions(params, { retry: false, ...options }), {
      wrapper: createQueryClientWrapper(queryClient),
    });

  const waitForExecutionsFetch = async () => {
    await waitFor(() => expect(mockGetWorkflowExecutions).toHaveBeenCalled());
  };

  beforeEach(() => {
    jest.clearAllMocks();
    mockWorkflowApi = createMockWorkflowApi();
    mockGetWorkflowExecutions = mockWorkflowApi.getWorkflowExecutions;
    mockGetWorkflowExecutions.mockResolvedValue(executionsPage1);
    mockUseWorkflowsApi.mockReturnValue(mockWorkflowApi);
    queryClient = createTestQueryClient();
  });

  afterEach(() => {
    queryClient.clear();
  });

  it('should fetch executions for a workflow', async () => {
    renderExecutionsHook({ workflowId: 'wf-1' });

    await waitForExecutionsFetch();

    expect(mockGetWorkflowExecutions).toHaveBeenCalledWith(
      'wf-1',
      expect.objectContaining({
        page: 1,
        size: 50,
      })
    );
  });

  it('refetches when only the identity mode changes', async () => {
    const { rerender } = renderHook(
      ({ mode }: { mode: 'owner' | 'initiator' }) =>
        useWorkflowExecutions({
          workflowId: 'wf-1',
          ranAsProfileUid: 'u_alice',
          runAsMode: mode,
        }),
      { wrapper: createQueryClientWrapper(queryClient), initialProps: { mode: 'owner' } }
    );
    await waitForExecutionsFetch();
    rerender({ mode: 'initiator' });
    await waitFor(() => expect(mockGetWorkflowExecutions).toHaveBeenCalledTimes(2));
    expect(mockGetWorkflowExecutions).toHaveBeenLastCalledWith(
      'wf-1',
      expect.objectContaining({ ranAsProfileUid: 'u_alice', runAsMode: 'initiator' })
    );
  });

  it('should not fetch when workflowId is null', () => {
    renderExecutionsHook({ workflowId: null });

    expect(mockGetWorkflowExecutions).not.toHaveBeenCalled();
  });

  it('should flatten pages into allExecutions data', async () => {
    const { result } = renderExecutionsHook({ workflowId: 'wf-1' });

    await waitFor(() => expect(result.current.data).not.toBeNull());

    expect(result.current.data).toEqual(executionsPage1);
  });

  it('should pass statuses filter to query params', async () => {
    const statuses: ExecutionStatus[] = [ExecutionStatus.COMPLETED, ExecutionStatus.FAILED];

    renderExecutionsHook({ workflowId: 'wf-1', statuses });

    await waitForExecutionsFetch();

    expect(mockGetWorkflowExecutions).toHaveBeenCalledWith(
      'wf-1',
      expect.objectContaining({
        statuses,
      })
    );
  });

  it('should pass executionTypes filter to query params', async () => {
    const executionTypes: ExecutionType[] = [ExecutionType.TEST];

    renderExecutionsHook({ workflowId: 'wf-1', executionTypes });

    await waitForExecutionsFetch();

    expect(mockGetWorkflowExecutions).toHaveBeenCalledWith(
      'wf-1',
      expect.objectContaining({
        executionTypes,
      })
    );
  });

  it('should pass executedBy filter when it has entries', async () => {
    const executedBy = ['user-1'];

    renderExecutionsHook({ workflowId: 'wf-1', executedBy });

    await waitForExecutionsFetch();

    expect(mockGetWorkflowExecutions).toHaveBeenCalledWith(
      'wf-1',
      expect.objectContaining({
        executedBy: ['user-1'],
      })
    );
  });

  it('should not include executedBy when the array is empty', async () => {
    const executedBy: string[] = [];

    renderExecutionsHook({ workflowId: 'wf-1', executedBy });

    await waitForExecutionsFetch();

    const callParams = mockGetWorkflowExecutions.mock.calls[0][1];
    expect(callParams).not.toHaveProperty('executedBy');
  });

  it('starts a new result set when the execution name filter changes', async () => {
    mockGetWorkflowExecutions.mockResolvedValueOnce({
      ...executionsPage1,
      results: [executionsPage1.results[0]],
      searchAfter: ['2024-01-01T10:00:00Z', 'exec-1'],
    });
    const { result, rerender } = renderHook(
      ({ runName }) => useWorkflowExecutions({ workflowId: 'wf-1', runName }, { retry: false }),
      {
        initialProps: { runName: ' production ' },
        wrapper: createQueryClientWrapper(queryClient),
      }
    );
    await waitFor(() => expect(result.current.hasNextPage).toBe(true));
    mockGetWorkflowExecutions.mockResolvedValue({
      ...executionsPage1,
      results: [executionsPage1.results[1]],
      total: 1,
    });

    rerender({ runName: 'staging' });

    await waitFor(() => expect(result.current.data?.results).toEqual([executionsPage1.results[1]]));
    expect(mockGetWorkflowExecutions).toHaveBeenNthCalledWith(
      1,
      'wf-1',
      expect.objectContaining({ runName: 'production', page: 1 })
    );
    expect(mockGetWorkflowExecutions).toHaveBeenLastCalledWith(
      'wf-1',
      expect.objectContaining({ runName: 'staging', page: 1 })
    );
    expect(mockGetWorkflowExecutions.mock.lastCall?.[1]).not.toHaveProperty('searchAfter');
    expect(result.current.hasNextPage).toBe(false);
  });

  it('keeps the same result set when only surrounding spaces change', async () => {
    const { rerender } = renderHook(
      ({ runName }) => useWorkflowExecutions({ workflowId: 'wf-1', runName }, { retry: false }),
      {
        initialProps: { runName: 'staging' },
        wrapper: createQueryClientWrapper(queryClient),
      }
    );
    await waitForExecutionsFetch();

    rerender({ runName: ' staging ' });

    expect(queryClient.getQueryCache().findAll(['workflows', 'wf-1', 'executions'])).toHaveLength(
      1
    );
    expect(mockGetWorkflowExecutions).toHaveBeenCalledTimes(1);
  });

  it('omits a blank execution name filter', async () => {
    renderExecutionsHook({ workflowId: 'wf-1', runName: '   ' });
    await waitForExecutionsFetch();

    expect(mockGetWorkflowExecutions.mock.calls[0][1]).not.toHaveProperty('runName');
  });

  it('should pass omitStepRuns when provided', async () => {
    renderExecutionsHook({ workflowId: 'wf-1', omitStepRuns: true });

    await waitForExecutionsFetch();

    expect(mockGetWorkflowExecutions).toHaveBeenCalledWith(
      'wf-1',
      expect.objectContaining({
        omitStepRuns: true,
      })
    );
  });

  it('should pass time range and sort params when provided', async () => {
    renderExecutionsHook({
      workflowId: 'wf-1',
      startedAfter: 'now-1w',
      startedBefore: 'now',
      finishedAfter: '2026-05-01T00:00:00.000Z',
      finishedBefore: '2026-05-14T00:00:00.000Z',
      sortField: 'finishedAt',
      sortOrder: 'desc',
    });

    await waitForExecutionsFetch();

    expect(mockGetWorkflowExecutions).toHaveBeenCalledWith(
      'wf-1',
      expect.objectContaining({
        startedAfter: 'now-1w',
        startedBefore: 'now',
        finishedAfter: '2026-05-01T00:00:00.000Z',
        finishedBefore: '2026-05-14T00:00:00.000Z',
        sortField: 'finishedAt',
        sortOrder: 'desc',
      })
    );
  });

  it('should use custom page size when provided', async () => {
    renderExecutionsHook({ workflowId: 'wf-1', size: 25 });

    await waitForExecutionsFetch();

    expect(mockGetWorkflowExecutions).toHaveBeenCalledWith(
      'wf-1',
      expect.objectContaining({
        size: 25,
      })
    );
  });

  it('should return null data when there are no pages', () => {
    const { result } = renderExecutionsHook({ workflowId: null });

    expect(result.current.data).toBeNull();
  });

  it('should handle HTTP errors', async () => {
    mockGetWorkflowExecutions.mockRejectedValue(new Error('Server error'));

    const { result } = renderExecutionsHook({ workflowId: 'wf-1' }, { retry: false });

    await waitFor(() => expect(result.current.error).toBeTruthy());
  });

  it('keeps hasNamedExecution when the loaded page has no names', async () => {
    mockGetWorkflowExecutions.mockResolvedValue({
      ...executionsPage1,
      hasNamedExecution: true,
    });

    const { result } = renderExecutionsHook({ workflowId: 'wf-1' });

    await waitFor(() => expect(result.current.data?.hasNamedExecution).toBe(true));
    expect(result.current.data?.results.every((execution) => !execution.runName)).toBe(true);
  });

  it('should expose hasNextPage as false when all results fit in one page', async () => {
    const { result } = renderExecutionsHook({ workflowId: 'wf-1' });

    await waitFor(() => expect(result.current.data).not.toBeNull());

    expect(result.current.hasNextPage).toBe(false);
  });

  it('should expose hasNextPage as true when the page returns a searchAfter cursor', async () => {
    mockGetWorkflowExecutions.mockResolvedValue({
      results: [executionsPage1.results[0]],
      page: 1,
      size: 1,
      total: 3,
      searchAfter: ['2024-01-01T10:00:00Z', 'exec-1'],
    });

    const { result } = renderExecutionsHook({ workflowId: 'wf-1', size: 1 });

    await waitFor(() => expect(result.current.data).not.toBeNull());

    expect(result.current.hasNextPage).toBe(true);
  });

  it('should not set isLoadingMore during background refetch', async () => {
    const { result } = renderExecutionsHook({ workflowId: 'wf-1' });

    await waitFor(() => expect(result.current.data).not.toBeNull());
    expect(result.current.isLoadingMore).toBe(false);

    let resolveRefetch: (value: WorkflowExecutionListDto) => void = () => {};
    mockGetWorkflowExecutions.mockImplementation(
      () =>
        new Promise<WorkflowExecutionListDto>((resolve) => {
          resolveRefetch = resolve;
        })
    );

    const refetchPromise = result.current.refetch();
    await waitFor(() => expect(mockGetWorkflowExecutions).toHaveBeenCalledTimes(2));

    expect(result.current.isLoadingMore).toBe(false);

    resolveRefetch(executionsPage1);
    await refetchPromise;
    await waitFor(() => expect(result.current.isLoadingMore).toBe(false));
  });
});
