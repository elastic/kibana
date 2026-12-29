/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import type { PropsWithChildren } from 'react';
import { act, renderHook, waitFor } from '@testing-library/react';
import { MutationObserver, QueryClient, QueryClientProvider } from '@kbn/react-query';
import { mutationKeys } from '../mutation_keys';
import { useConversationId } from '../context/conversation/use_conversation_id';
import { useStreamingContext } from '../context/streaming/streaming_context';
import {
  useIsCurrentConversationRunSettling,
  useIsCurrentConversationStreaming,
} from './use_is_current_conversation_streaming';

jest.mock('../context/conversation/use_conversation_id', () => ({
  useConversationId: jest.fn(),
}));

jest.mock('../context/streaming/streaming_context', () => ({
  useStreamingContext: jest.fn(),
}));

const mockUseConversationId = jest.mocked(useConversationId);
const mockUseStreamingContext = jest.mocked(useStreamingContext);

const setStreamingConversationIds = (ids: string[]) => {
  mockUseStreamingContext.mockReturnValue({
    activeStreams: new Map(ids.map((id) => [id, { type: 'send' }])),
  } as unknown as ReturnType<typeof useStreamingContext>);
};

describe('useIsCurrentConversationStreaming', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('is streaming when the current conversation has a stream in flight', () => {
    mockUseConversationId.mockReturnValue('a');
    setStreamingConversationIds(['a']);

    const { result } = renderHook(() => useIsCurrentConversationStreaming());

    expect(result.current).toBe(true);
  });

  it('is not streaming when only another conversation has a stream in flight', () => {
    mockUseConversationId.mockReturnValue('a');
    setStreamingConversationIds(['b']);

    const { result } = renderHook(() => useIsCurrentConversationStreaming());

    expect(result.current).toBe(false);
  });

  it('is not streaming when there is no current conversation', () => {
    mockUseConversationId.mockReturnValue(undefined);
    setStreamingConversationIds([]);

    const { result } = renderHook(() => useIsCurrentConversationStreaming());

    expect(result.current).toBe(false);
  });
});

describe('useIsCurrentConversationRunSettling', () => {
  const setup = () => {
    const queryClient = new QueryClient();
    const wrapper = ({ children }: PropsWithChildren) =>
      React.createElement(QueryClientProvider, { client: queryClient }, children);
    let finishRun = () => {};

    const startRun = (mutationKey: readonly string[], conversationId: string) => {
      const observer = new MutationObserver<void, unknown, { conversationId: string }>(
        queryClient,
        {
          mutationKey,
          mutationFn: () =>
            new Promise<void>((resolve) => {
              finishRun = resolve;
            }),
        }
      );
      act(() => {
        observer.mutate({ conversationId });
      });
    };

    return { queryClient, wrapper, startRun, finishRun: () => act(() => finishRun()) };
  };

  beforeEach(() => {
    jest.clearAllMocks();
    mockUseConversationId.mockReturnValue('a');
  });

  it.each([
    ['a sent message', mutationKeys.sendMessage],
    ['a resumed round', mutationKeys.resumeRound],
    ['an attached execution', mutationKeys.attachExecution],
  ])('is settling until %s has finished its whole run', async (_name, mutationKey) => {
    const { wrapper, startRun, finishRun } = setup();
    const { result } = renderHook(() => useIsCurrentConversationRunSettling(), { wrapper });

    expect(result.current).toBe(false);

    startRun(mutationKey, 'a');
    await waitFor(() => expect(result.current).toBe(true));

    finishRun();
    await waitFor(() => expect(result.current).toBe(false));
  });

  it('is not settling for a run of another conversation', async () => {
    const { queryClient, wrapper, startRun } = setup();
    const { result } = renderHook(() => useIsCurrentConversationRunSettling(), { wrapper });

    startRun(mutationKeys.sendMessage, 'b');

    await waitFor(() => expect(queryClient.isMutating()).toBe(1));
    expect(result.current).toBe(false);
  });

  it('is not settling for a mutation that is not a run', async () => {
    const { queryClient, wrapper, startRun } = setup();
    const { result } = renderHook(() => useIsCurrentConversationRunSettling(), { wrapper });

    startRun(mutationKeys.createConversation, 'a');

    await waitFor(() => expect(queryClient.isMutating()).toBe(1));
    expect(result.current).toBe(false);
  });
});
