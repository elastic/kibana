/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { QueryClient, QueryClientProvider } from '@kbn/react-query';
import { ExecutionStatus } from '@kbn/workflows';
import { renderHook, waitFor } from '@testing-library/react';
import React from 'react';
import { MAX_COUNTED_FAILURES_PER_WORKFLOW, useFailedRunsCount } from './use_failed_runs_count';

const mockGetWorkflowExecutions = jest.fn();
jest.mock('@kbn/workflows-ui', () => ({
  useWorkflowsApi: () => ({ getWorkflowExecutions: mockGetWorkflowExecutions }),
}));

const hoursAgo = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();

const renderCount = (ids: string[]) =>
  renderHook(() => useFailedRunsCount(ids), {
    wrapper: ({ children }) => (
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        {children}
      </QueryClientProvider>
    ),
  });

describe('useFailedRunsCount', () => {
  beforeEach(() => jest.clearAllMocks());

  it('counts every failed run of the last 24 hours, not only the latest of each workflow', async () => {
    mockGetWorkflowExecutions.mockImplementation(async (workflowId: string) => ({
      results:
        workflowId === 'wf-1'
          ? [
              { id: 'a', startedAt: hoursAgo(1) },
              { id: 'b', startedAt: hoursAgo(5) },
              { id: 'c', startedAt: hoursAgo(30) },
            ]
          : [{ id: 'd', startedAt: hoursAgo(2) }],
    }));

    const { result } = renderCount(['wf-1', 'wf-2']);

    await waitFor(() => expect(result.current.count).toBe(3));
    expect(result.current.isIncomplete).toBe(false);
    expect(result.current.isCapped).toBe(false);
  });

  it('asks only for failed and timed out production runs of each workflow once', async () => {
    mockGetWorkflowExecutions.mockResolvedValue({ results: [] });

    const { result } = renderCount(['wf-1', 'wf-1']);

    await waitFor(() => expect(mockGetWorkflowExecutions).toHaveBeenCalledTimes(1));
    expect(mockGetWorkflowExecutions).toHaveBeenCalledWith(
      'wf-1',
      expect.objectContaining({
        statuses: [ExecutionStatus.FAILED, ExecutionStatus.TIMED_OUT],
        omitStepRuns: true,
      })
    );
    expect(result.current.count).toBe(0);
  });

  it('marks the count as a lower bound when a workflow has more failures than are counted', async () => {
    mockGetWorkflowExecutions.mockResolvedValue({
      results: Array.from({ length: MAX_COUNTED_FAILURES_PER_WORKFLOW }, (_, id) => ({
        id: String(id),
        startedAt: hoursAgo(1),
      })),
    });

    const { result } = renderCount(['wf-1']);

    await waitFor(() => expect(result.current.count).toBe(MAX_COUNTED_FAILURES_PER_WORKFLOW));
    expect(result.current.isCapped).toBe(true);
  });

  it('does not mark a full page as capped when older failures end the day', async () => {
    mockGetWorkflowExecutions.mockResolvedValue({
      results: [
        ...Array.from({ length: MAX_COUNTED_FAILURES_PER_WORKFLOW - 1 }, (_, id) => ({
          id: String(id),
          startedAt: hoursAgo(1),
        })),
        { id: 'old', startedAt: hoursAgo(40) },
      ],
    });

    const { result } = renderCount(['wf-1']);

    await waitFor(() => expect(result.current.count).toBe(MAX_COUNTED_FAILURES_PER_WORKFLOW - 1));
    expect(result.current.isCapped).toBe(false);
  });

  it('says the count may be short when a lookup failed', async () => {
    mockGetWorkflowExecutions.mockRejectedValue(new Error('down'));

    const { result } = renderCount(['wf-1']);

    await waitFor(() => expect(result.current.isIncomplete).toBe(true));
    expect(result.current.count).toBe(0);
  });
});
