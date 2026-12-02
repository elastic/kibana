/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { coreMock } from '@kbn/core/public/mocks';
import { KibanaContextProvider } from '@kbn/kibana-react-plugin/public';
import { QueryClient, QueryClientProvider, useQuery } from '@kbn/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import React from 'react';
import { contextEngineQueryKeys } from './query_keys';
import { useAiIndexDreaming } from './use_ai_index_dreaming';
import { useSaveDreamingConfig } from './use_save_dreaming_config';

describe('useSaveDreamingConfig', () => {
  const dreaming = { enabled: true, facts: [{ type: 'preference' }] };

  it('caches the saved config and refetches the AI index, whose automations it changes', async () => {
    const core = coreMock.createStart();
    core.http.put.mockResolvedValue({ dreaming, workflow_ids: ['wf-1'] });
    const queryClient = new QueryClient();
    jest.spyOn(queryClient, 'invalidateQueries');
    const { result } = renderHook(() => useSaveDreamingConfig('support'), {
      wrapper: ({ children }) => (
        <QueryClientProvider client={queryClient}>
          <KibanaContextProvider services={core}>{children}</KibanaContextProvider>
        </QueryClientProvider>
      ),
    });

    let saved: boolean | undefined;
    await act(async () => {
      saved = await result.current.saveConfig(dreaming);
    });

    expect(saved).toBe(true);
    expect(queryClient.getQueryData(contextEngineQueryKeys.aiIndex.dreaming('support'))).toEqual({
      dreaming,
      workflow_ids: ['wf-1'],
    });

    core.http.put.mockResolvedValue({ dreaming, workflow_ids: ['wf-1', 'wf-traces'] });

    await act(async () => {
      await result.current.saveConfig(dreaming);
    });

    expect(queryClient.getQueryData(contextEngineQueryKeys.aiIndex.dreaming('support'))).toEqual({
      dreaming,
      workflow_ids: ['wf-1', 'wf-traces'],
    });
    expect(queryClient.invalidateQueries).toHaveBeenCalledWith({
      queryKey: contextEngineQueryKeys.aiIndex.detail('support'),
      exact: true,
    });
    expect(queryClient.invalidateQueries).toHaveBeenCalledWith({
      queryKey: contextEngineQueryKeys.aiIndex.list(),
    });
  });

  it('counts as saving in every hook of the AI index until the AI index has reloaded', async () => {
    const core = coreMock.createStart();
    core.http.put.mockResolvedValue({ dreaming, workflow_ids: [] });
    let finishReload: (aiIndex: { id: string }) => void = () => {};
    const getAiIndex = jest
      .fn()
      .mockResolvedValueOnce({ id: 'support' })
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finishReload = resolve;
          })
      );
    const queryClient = new QueryClient();
    const { result } = renderHook(
      () => ({
        saving: useSaveDreamingConfig('support'),
        // Another screen of the same AI index, e.g. after the user left the tab and came back.
        otherScreen: useSaveDreamingConfig('support'),
        otherAiIndex: useSaveDreamingConfig('sales'),
        aiIndex: useQuery({
          queryKey: contextEngineQueryKeys.aiIndex.detail('support'),
          queryFn: getAiIndex,
        }),
      }),
      {
        wrapper: ({ children }) => (
          <QueryClientProvider client={queryClient}>
            <KibanaContextProvider services={core}>{children}</KibanaContextProvider>
          </QueryClientProvider>
        ),
      }
    );
    await waitFor(() => expect(result.current.aiIndex.isSuccess).toBe(true));

    let save: Promise<boolean> = Promise.resolve(false);
    act(() => {
      save = result.current.saving.saveConfig(dreaming);
    });

    await waitFor(() => expect(result.current.otherScreen.isSaving).toBe(true));
    expect(result.current.otherAiIndex.isSaving).toBe(false);
    // The config is saved and the AI index reloads: still saving.
    await waitFor(() => expect(getAiIndex).toHaveBeenCalledTimes(2));
    expect(result.current.otherScreen.isSaving).toBe(true);

    await act(async () => {
      finishReload({ id: 'support' });
      await save;
    });

    await waitFor(() => expect(result.current.otherScreen.isSaving).toBe(false));
    expect(result.current.saving.isSaving).toBe(false);
  });

  it('keeps the saved config when an older load of it ends after the save', async () => {
    const savedDreaming = { ...dreaming, instructions: 'Saved.' };
    const core = coreMock.createStart();
    core.http.put.mockResolvedValue({ dreaming: savedDreaming, workflow_ids: [] });
    let finishOldLoad: () => void = () => {};
    // Started while the save runs, e.g. by a screen opened again; it still reads the old config.
    core.http.get.mockImplementation(
      () =>
        new Promise((resolve) => {
          finishOldLoad = () => resolve({ dreaming, workflow_ids: [] });
        })
    );
    const queryClient = new QueryClient();
    const { result } = renderHook(
      () => ({
        saving: useSaveDreamingConfig('support'),
        dreaming: useAiIndexDreaming('support', { enabled: true }),
      }),
      {
        wrapper: ({ children }) => (
          <QueryClientProvider client={queryClient}>
            <KibanaContextProvider services={core}>{children}</KibanaContextProvider>
          </QueryClientProvider>
        ),
      }
    );
    await waitFor(() => expect(core.http.get).toHaveBeenCalled());

    await act(async () => {
      await result.current.saving.saveConfig(savedDreaming);
    });
    await act(async () => {
      finishOldLoad();
    });

    await waitFor(() => expect(result.current.dreaming.dreaming).toEqual(savedDreaming));
  });
});
