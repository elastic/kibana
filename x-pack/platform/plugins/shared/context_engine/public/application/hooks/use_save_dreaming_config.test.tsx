/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { coreMock } from '@kbn/core/public/mocks';
import { KibanaContextProvider } from '@kbn/kibana-react-plugin/public';
import { QueryClient, QueryClientProvider } from '@kbn/react-query';
import { act, renderHook } from '@testing-library/react';
import React from 'react';
import { contextEngineQueryKeys } from './query_keys';
import { useSaveDreamingConfig } from './use_save_dreaming_config';

describe('useSaveDreamingConfig', () => {
  const dreaming = { enabled: true, facts: [{ type: 'preference' }] };

  it('caches the saved config and refetches the AI index, whose automations it changes', async () => {
    const core = coreMock.createStart();
    core.http.put.mockResolvedValue({ dreaming, workflow_ids: ['wf-1'] });
    const queryClient = new QueryClient();
    jest.spyOn(queryClient, 'invalidateQueries');
    const { result } = renderHook(() => useSaveDreamingConfig(), {
      wrapper: ({ children }) => (
        <QueryClientProvider client={queryClient}>
          <KibanaContextProvider services={core}>{children}</KibanaContextProvider>
        </QueryClientProvider>
      ),
    });

    let saved: boolean | undefined;
    await act(async () => {
      saved = await result.current.saveConfig({ aiIndexId: 'support', config: dreaming });
    });

    expect(saved).toBe(true);
    expect(queryClient.getQueryData(contextEngineQueryKeys.aiIndex.dreaming('support'))).toEqual({
      dreaming,
      workflow_ids: ['wf-1'],
    });

    core.http.put.mockResolvedValue({ dreaming, workflow_ids: ['wf-1', 'wf-traces'] });

    await act(async () => {
      await result.current.saveConfig({ aiIndexId: 'support', config: dreaming });
    });

    expect(queryClient.getQueryData(contextEngineQueryKeys.aiIndex.dreaming('support'))).toEqual({
      dreaming,
      workflow_ids: ['wf-1', 'wf-traces'],
    });
    expect(queryClient.invalidateQueries).toHaveBeenCalledWith({
      queryKey: contextEngineQueryKeys.aiIndex.detail('support'),
    });
    expect(queryClient.invalidateQueries).toHaveBeenCalledWith({
      queryKey: contextEngineQueryKeys.aiIndex.list(),
    });
  });

  it('sends the budget next to the config only when one is given', async () => {
    const core = coreMock.createStart();
    core.http.put.mockResolvedValue({ dreaming, budget: 'light', workflow_ids: [] });
    const { result } = renderHook(() => useSaveDreamingConfig(), {
      wrapper: ({ children }) => (
        <QueryClientProvider client={new QueryClient()}>
          <KibanaContextProvider services={core}>{children}</KibanaContextProvider>
        </QueryClientProvider>
      ),
    });

    await act(async () => {
      await result.current.saveConfig({ aiIndexId: 'support', config: dreaming });
      await result.current.saveConfig({ aiIndexId: 'support', config: dreaming, budget: 'light' });
    });

    const bodies = core.http.put.mock.calls.map((call) => {
      const [, { body }] = call as unknown as [string, { body: string }];
      return JSON.parse(body) as unknown;
    });
    expect(bodies[0]).toEqual(dreaming);
    expect(bodies[1]).toEqual({ ...dreaming, budget: 'light' });
  });
});
