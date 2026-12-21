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
import { useRunSettingsActions } from './use_run_settings_actions';

describe('useRunSettingsActions', () => {
  const setup = () => {
    const core = coreMock.createStart();
    const queryClient = new QueryClient();
    jest.spyOn(queryClient, 'invalidateQueries');
    const { result } = renderHook(() => useRunSettingsActions('support'), {
      wrapper: ({ children }) => (
        <QueryClientProvider client={queryClient}>
          <KibanaContextProvider services={core}>{children}</KibanaContextProvider>
        </QueryClientProvider>
      ),
    });
    return { core, queryClient, result };
  };

  it('caches the settings a save returns and refreshes what depends on the automations', async () => {
    const { core, queryClient, result } = setup();
    core.http.put.mockResolvedValue({ budget: 'heavy', warnings: [] });

    let saved: unknown;
    await act(async () => {
      saved = await result.current.save({ budget: 'heavy' });
    });

    expect(saved).toEqual({ budget: 'heavy', warnings: [] });
    expect(queryClient.getQueryData(contextEngineQueryKeys.aiIndex.runSettings('support'))).toEqual(
      {
        budget: 'heavy',
        warnings: [],
      }
    );
    expect(queryClient.invalidateQueries).toHaveBeenCalledWith({
      queryKey: contextEngineQueryKeys.aiIndex.detail('support'),
    });
  });

  it('does not cache a dry run', async () => {
    const { core, queryClient, result } = setup();
    core.http.put.mockResolvedValue({ overwrites: [] });

    await act(async () => {
      await result.current.dryRun({ budget: 'light' });
    });

    expect(queryClient.getQueryData(contextEngineQueryKeys.aiIndex.runSettings('support'))).toBe(
      undefined
    );
  });

  it('shows a toast and resolves undefined when a call fails', async () => {
    const { core, result } = setup();
    core.http.post.mockRejectedValue(new Error('forbidden'));

    let paused: unknown = 'unset';
    await act(async () => {
      paused = await result.current.pause();
    });

    expect(paused).toBeUndefined();
    expect(core.notifications.toasts.addError).toHaveBeenCalledWith(
      expect.any(Error),
      expect.objectContaining({ toastMessage: 'forbidden' })
    );
  });

  it('warns when the server could not update some workflows', async () => {
    const { core, result } = setup();
    core.http.post.mockResolvedValue({ budget: 'normal', warnings: ['Could not enable x'] });

    await act(async () => {
      await result.current.resume();
    });

    expect(core.notifications.toasts.addWarning).toHaveBeenCalledWith(
      expect.objectContaining({ text: 'Could not enable x' })
    );
  });
});
