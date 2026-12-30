/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import type { PropsWithChildren } from 'react';
import { act, renderHook } from '@testing-library/react';
import { createExecutionTerminatedEvent } from '../../components/conversations/timeline/items/execution_terminated_event.factory';
import { createUserMessageEvent } from '../../components/conversations/timeline/items/user_message_event.factory';
import { useCreateThread } from '../../hooks/threads/use_create_thread';
import {
  useConversation,
  useConversationReadOnly,
  useHasPersistedConversation,
} from '../../hooks/use_conversation';
import { useIsThread } from '../../hooks/threads/use_thread';
import { useIsThreadsEnabled } from '../../hooks/threads/use_is_threads_enabled';
import { useToasts } from '../../hooks/use_toasts';
import { OpenThreadProvider, useOpenThread } from './open_thread_context';

jest.mock('../../hooks/threads/use_create_thread', () => ({ useCreateThread: jest.fn() }));
jest.mock('../../hooks/use_conversation', () => ({
  useConversation: jest.fn(),
  useConversationReadOnly: jest.fn(),
  useHasPersistedConversation: jest.fn(),
}));
jest.mock('../../hooks/threads/use_thread', () => ({ useIsThread: jest.fn() }));
jest.mock('../../hooks/threads/use_is_threads_enabled', () => ({ useIsThreadsEnabled: jest.fn() }));
jest.mock('../../hooks/use_toasts', () => ({ useToasts: jest.fn() }));

type CreateThreadMutation = ReturnType<typeof useCreateThread>;

const mutate: CreateThreadMutation['mutate'] = jest.fn();
const addErrorToast = jest.fn();
const userMessage = createUserMessageEvent({ id: 'user-1' });
const runEnd = createExecutionTerminatedEvent({ id: 'end-1', trigger_event_id: 'user-1' });

const setState = ({
  isThreadsEnabled = true,
  isPersisted = true,
  isThread = false,
  isReadOnly = false,
  isLoading = false,
  variables,
}: {
  isThreadsEnabled?: boolean;
  isPersisted?: boolean;
  isThread?: boolean;
  isReadOnly?: boolean;
  isLoading?: boolean;
  variables?: { cutEventId?: string };
} = {}) => {
  jest.mocked(useIsThreadsEnabled).mockReturnValue(isThreadsEnabled);
  jest.mocked(useHasPersistedConversation).mockReturnValue(isPersisted);
  jest.mocked(useIsThread).mockReturnValue(isThread);
  jest.mocked(useConversationReadOnly).mockReturnValue({ isReadOnly, isLoading: false });
  jest.mocked(useConversation).mockReturnValue({
    conversation: { events: [userMessage, runEnd] },
  } as ReturnType<typeof useConversation>);
  jest
    .mocked(useCreateThread)
    .mockReturnValue({ mutate, isLoading, variables } as CreateThreadMutation);
};

const wrapper = ({ children }: PropsWithChildren) => (
  <OpenThreadProvider>{children}</OpenThreadProvider>
);

describe('OpenThreadProvider', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(mutate).mockReset();
    jest.mocked(useToasts).mockReturnValue({ addErrorToast, addSuccessToast: jest.fn() });
  });

  it('lets a saved conversation start threads when threads are on', () => {
    setState();
    const { result } = renderHook(() => useOpenThread(), { wrapper });

    expect(result.current).toEqual(
      expect.objectContaining({ isPending: false, pendingCutEventId: undefined })
    );
  });

  it.each([
    ['threads are off', { isThreadsEnabled: false }],
    ['the conversation is not saved', { isPersisted: false }],
    ['the conversation is itself a thread', { isThread: true }],
    ['the conversation is read-only', { isReadOnly: true }],
  ])('provides nothing when %s', (_, state) => {
    setState(state);
    const { result } = renderHook(() => useOpenThread(), { wrapper });

    expect(result.current).toBeUndefined();
  });

  it('provides nothing outside the provider', () => {
    expect(renderHook(() => useOpenThread()).result.current).toBeUndefined();
  });

  it('creates the thread at the cut it is given', () => {
    setState();
    const { result } = renderHook(() => useOpenThread(), { wrapper });

    act(() => result.current?.openThread('event-1'));

    expect(mutate).toHaveBeenCalledWith(
      { cutEventId: 'event-1', entryPoint: 'message' },
      expect.anything()
    );
  });

  it('shows the server error in a toast when the thread cannot be created', () => {
    setState();
    jest
      .mocked(mutate)
      .mockImplementation((cut, options) =>
        options?.onError?.(new Error('Thread limit reached'), cut, undefined)
      );
    const { result } = renderHook(() => useOpenThread(), { wrapper });

    act(() => result.current?.openThread('event-1'));

    expect(addErrorToast).toHaveBeenCalledWith({
      title: 'Could not start a new thread',
      text: 'Thread limit reached',
    });
  });

  it("checks a cut against the saved events with the server's rules", () => {
    setState();
    const { result } = renderHook(() => useOpenThread(), { wrapper });

    expect(result.current?.canStartThreadAt('user-1')).toBe(false);
    expect(result.current?.canStartThreadAt('end-1')).toBe(true);
    expect(result.current?.canStartThreadAt('unknown-event')).toBe(false);
  });

  it('reports the cut of the thread being created', () => {
    setState({ isLoading: true, variables: { cutEventId: 'event-1' } });
    const { result } = renderHook(() => useOpenThread(), { wrapper });

    expect(result.current).toEqual(
      expect.objectContaining({ isPending: true, pendingCutEventId: 'event-1' })
    );
  });
});
