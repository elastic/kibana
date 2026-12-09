/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { coreMock } from '@kbn/core/public/mocks';
import { KibanaContextProvider } from '@kbn/kibana-react-plugin/public';
import { QueryClient, QueryClientProvider } from '@kbn/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import React from 'react';
import { useSessionMemoryExists } from './use_session_memory_exists';

const renderSessionMemoryExists = (
  aiIndexId: string | undefined,
  { enabled = true, response }: { enabled?: boolean; response?: Promise<unknown> } = {}
) => {
  const core = coreMock.createStart();
  core.http.get.mockReturnValue(response ?? Promise.resolve({ exists: true }));
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });

  const view = renderHook(() => useSessionMemoryExists(aiIndexId, { enabled }), {
    wrapper: ({ children }) => (
      <QueryClientProvider client={queryClient}>
        <KibanaContextProvider services={core}>{children}</KibanaContextProvider>
      </QueryClientProvider>
    ),
  });

  return { ...view, core };
};

describe('useSessionMemoryExists', () => {
  it('asks the exists route for the AI index', async () => {
    const { result, core } = renderSessionMemoryExists('my-ai-index');

    await waitFor(() => expect(result.current.exists).toBe(true));
    expect(result.current).toMatchObject({ isLoading: false, isError: false });
    expect(core.http.get).toHaveBeenCalledWith(
      '/internal/context_engine/ai_index/my-ai-index/session_memory/_exists',
      expect.objectContaining({ version: '1' })
    );
  });

  it('is loading, not existing, until the answer arrives', () => {
    const { result } = renderSessionMemoryExists('my-ai-index', {
      response: new Promise(() => {}),
    });

    expect(result.current).toMatchObject({ exists: false, isLoading: true });
  });

  it('is an error, not "no memory", when the request fails', async () => {
    const { result } = renderSessionMemoryExists('my-ai-index', {
      response: Promise.reject(new Error('boom')),
    });

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.exists).toBe(false);
  });

  it.each([
    ['it is disabled', 'my-ai-index', false],
    ['the AI index id is missing', undefined, true],
  ])('asks nothing when %s', (_label, aiIndexId, enabled) => {
    const { result, core } = renderSessionMemoryExists(aiIndexId, { enabled });

    expect(core.http.get).not.toHaveBeenCalled();
    expect(result.current).toMatchObject({ exists: false, isLoading: false });
  });
});
