/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { type PropsWithChildren } from 'react';
import { act, renderHook, waitFor } from '@testing-library/react';
import { MutationObserver, QueryClient, QueryClientProvider } from '@kbn/react-query';
import { agentBuilderDefaultAgentId } from '@kbn/agent-builder-common';
import { useAgentId } from '../../../hooks/use_conversation';
import { mutationKeys } from '../../../mutation_keys';
import { useConversationContext } from '../../../context/conversation/conversation_context';
import { DEFAULT_CONVERSATION_STARTERS } from './default_conversation_starters';
import { getSolutionConversationStarters } from './solution_conversation_starters';
import { useConversationStarters } from './use_conversation_starters';

jest.mock('../../../hooks/use_conversation');
jest.mock('../../../context/conversation/conversation_context');
jest.mock('./solution_conversation_starters');

const mockUseAgentId = jest.mocked(useAgentId);
const mockUseConversationContext = jest.mocked(useConversationContext);
const mockGetSolutionConversationStarters = jest.mocked(getSolutionConversationStarters);

const appStarters = [{ label: 'Top errors' }];
const solutionStarters = [{ label: 'Open alerts' }];

const renderStarters = (options: Parameters<typeof useConversationStarters>[0] = {}) => {
  const queryClient = new QueryClient();
  const wrapper = ({ children }: PropsWithChildren) =>
    React.createElement(QueryClientProvider, { client: queryClient }, children);
  return {
    queryClient,
    ...renderHook(() => useConversationStarters({ solution: 'classic', ...options }), { wrapper }),
  };
};

describe('useConversationStarters', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockUseAgentId.mockReturnValue(agentBuilderDefaultAgentId);
    mockUseConversationContext.mockReturnValue({} as never);
    mockGetSolutionConversationStarters.mockReturnValue([]);
  });

  it('returns the default starters for the default agent', () => {
    const { result } = renderStarters();

    expect(result.current.starters).toEqual(DEFAULT_CONVERSATION_STARTERS);
    expect(result.current.source).toBe('default');
  });

  it('returns the starters of the solution instead of the default ones', () => {
    mockGetSolutionConversationStarters.mockReturnValue(solutionStarters);

    const { result } = renderStarters({ solution: 'security' });

    expect(mockGetSolutionConversationStarters).toHaveBeenCalledWith('security');
    expect(result.current.starters).toEqual(solutionStarters);
    expect(result.current.source).toBe('solution');
  });

  it('returns the starters of the app instead of those of the solution', () => {
    mockGetSolutionConversationStarters.mockReturnValue(solutionStarters);
    mockUseConversationContext.mockReturnValue({ conversationStarters: appStarters } as never);

    const { result } = renderStarters({ solution: 'security' });

    expect(result.current.starters).toEqual(appStarters);
    expect(result.current.source).toBe('application');
  });

  it('returns no default or solution starters while the solution is loading', () => {
    mockGetSolutionConversationStarters.mockReturnValue(solutionStarters);

    const { result } = renderStarters({ solution: undefined });

    expect(result.current.starters).toEqual([]);
  });

  it('returns no starters for any other agent, not even those of the app', () => {
    mockUseAgentId.mockReturnValue('agent-1');
    mockGetSolutionConversationStarters.mockReturnValue(solutionStarters);
    mockUseConversationContext.mockReturnValue({ conversationStarters: appStarters } as never);

    const { result } = renderStarters({ solution: 'security' });

    expect(result.current.starters).toEqual([]);
  });

  it('is enabled when no conversation is being created', () => {
    const { result } = renderStarters();

    expect(result.current.isDisabled).toBe(false);
  });

  it('is disabled while a conversation is being created, wherever the request was sent from', async () => {
    const { result, queryClient } = renderStarters();
    let finish = () => {};
    const observer = new MutationObserver(queryClient, {
      mutationKey: mutationKeys.createConversation,
      mutationFn: () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    });

    act(() => {
      observer.mutate();
    });
    await waitFor(() => expect(result.current.isDisabled).toBe(true));

    await act(async () => finish());
    await waitFor(() => expect(result.current.isDisabled).toBe(false));
  });
});
