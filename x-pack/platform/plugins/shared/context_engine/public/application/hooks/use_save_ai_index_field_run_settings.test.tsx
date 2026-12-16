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
import type { GetAiIndexResponse } from '../../../common/http_api/ai_indices';
import { contextEngineQueryKeys } from './query_keys';
import { useSaveAiIndexAutomations } from './use_save_ai_index_automations';
import { useUpdateFeedbackAgent } from './use_update_feedback_agent';

const aiIndex: GetAiIndexResponse = {
  id: 'support',
  managed: false,
  dest: { type: 'data_stream', value: 'ai-index-ds-support' },
  automations: [{ type: 'workflow', value: 'wf-1' }],
  sources: [],
  traces: [],
  date_created: '2026-01-01T00:00:00.000Z',
  date_modified: '2026-01-01T00:00:00.000Z',
};

const setup = () => {
  const core = coreMock.createStart();
  core.http.put.mockResolvedValue({ status: 'updated', feedback_analysis: { enabled: false } });
  const queryClient = new QueryClient();
  queryClient.setQueryData(contextEngineQueryKeys.aiIndex.runSettings('support'), {
    workflows: [{ workflow_id: 'wf-1' }],
  });
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={queryClient}>
      <KibanaContextProvider services={core}>{children}</KibanaContextProvider>
    </QueryClientProvider>
  );
  return { queryClient, wrapper };
};

const isStale = (queryClient: QueryClient) =>
  queryClient.getQueryState(contextEngineQueryKeys.aiIndex.runSettings('support'))?.isInvalidated;

describe('run settings after a write that changes automations', () => {
  it('are refetched when an automation is deleted, so the table does not keep it', async () => {
    const { queryClient, wrapper } = setup();
    const { result } = renderHook(() => useSaveAiIndexAutomations(), { wrapper });

    await act(async () => {
      await result.current.saveAutomations(aiIndex, []);
    });

    expect(isStale(queryClient)).toBe(true);
  });

  it('are refetched when the feedback agent changes', async () => {
    const { queryClient, wrapper } = setup();
    const { result } = renderHook(() => useUpdateFeedbackAgent(aiIndex), { wrapper });

    await act(async () => {
      await result.current.mutateAsync('agent-1');
    });

    expect(isStale(queryClient)).toBe(true);
  });
});
