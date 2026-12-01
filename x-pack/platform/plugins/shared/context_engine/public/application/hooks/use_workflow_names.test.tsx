/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { QueryClient, QueryClientProvider } from '@kbn/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import React from 'react';
import { useWorkflowNames } from './use_workflow_names';

const mockMgetWorkflows = jest.fn();
jest.mock('@kbn/workflows-ui', () => ({
  useWorkflowsApi: () => ({ mgetWorkflows: mockMgetWorkflows }),
}));

const wrapper = ({ children }: { children: React.ReactNode }) => (
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    {children}
  </QueryClientProvider>
);

describe('useWorkflowNames', () => {
  beforeEach(() => {
    mockMgetWorkflows.mockReset();
  });

  it('returns the names from one lookup', async () => {
    mockMgetWorkflows.mockResolvedValue([
      { id: 'a', name: 'Alpha' },
      { id: 'b', name: 'Beta' },
    ]);

    const { result } = renderHook(() => useWorkflowNames(['b', 'a']), { wrapper });

    await waitFor(() => expect(result.current.get('a')).toBe('Alpha'));
    expect(result.current.get('b')).toBe('Beta');
    expect(mockMgetWorkflows).toHaveBeenCalledTimes(1);
  });

  it('keeps the names of readable workflows when the lookup for all of them fails', async () => {
    mockMgetWorkflows.mockImplementation(async ({ ids }: { ids: string[] }) => {
      if (ids.length > 1 || ids[0] === 'managed') {
        throw new Error('403');
      }
      return [{ id: ids[0], name: 'Alpha' }];
    });

    const { result } = renderHook(() => useWorkflowNames(['a', 'managed']), { wrapper });

    await waitFor(() => expect(result.current.get('a')).toBe('Alpha'));
    expect(result.current.has('managed')).toBe(false);
  });
});
