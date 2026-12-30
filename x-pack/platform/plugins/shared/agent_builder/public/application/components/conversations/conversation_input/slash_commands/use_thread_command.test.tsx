/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { act, renderHook } from '@testing-library/react';
import { useConversationId } from '../../../../context/conversation/use_conversation_id';
import { useCreateThread } from '../../../../hooks/threads/use_create_thread';
import { useIsThreadsEnabled } from '../../../../hooks/threads/use_is_threads_enabled';
import { useIsThread } from '../../../../hooks/threads/use_thread';
import { useToasts } from '../../../../hooks/use_toasts';
import { THREAD_ICON } from '../../threads/constants';
import { useSlashCommandDescriptors, useSlashCommands } from './use_slash_commands';
import { useThreadCommand, useThreadCommandDescriptor } from './use_thread_command';

jest.mock('../../../../context/conversation/use_conversation_id', () => ({
  useConversationId: jest.fn(),
}));
jest.mock('../../../../hooks/threads/use_create_thread', () => ({ useCreateThread: jest.fn() }));
jest.mock('../../../../hooks/threads/use_is_threads_enabled', () => ({
  useIsThreadsEnabled: jest.fn(),
}));
jest.mock('../../../../hooks/threads/use_thread', () => ({ useIsThread: jest.fn() }));
jest.mock('../../../../hooks/use_toasts', () => ({ useToasts: jest.fn() }));
jest.mock('../../../../hooks/use_report_ui_click', () => ({
  useReportUiClick: () => mockReportUiClick,
}));
jest.mock('@kbn/agent-builder-browser', () => ({
  formatAgentBuilderErrorMessage: (error: Error) => error.message,
}));

const mockReportUiClick = jest.fn();
const createThread = jest.fn();
const addErrorToast = jest.fn();

const setState = ({
  conversationId = 'conv-1',
  isThread = false,
  isThreadsEnabled = true,
}: {
  conversationId?: string | null;
  isThread?: boolean;
  isThreadsEnabled?: boolean;
} = {}) => {
  jest.mocked(useConversationId).mockReturnValue(conversationId ?? undefined);
  jest.mocked(useIsThread).mockReturnValue(isThread);
  jest.mocked(useCreateThread).mockReturnValue({ mutateAsync: createThread } as never);
  jest.mocked(useIsThreadsEnabled).mockReturnValue(isThreadsEnabled);
  jest.mocked(useToasts).mockReturnValue({ addErrorToast, addSuccessToast: jest.fn() } as never);
};

describe('useThreadCommand', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    createThread.mockResolvedValue({ id: 'thread-1' });
  });

  it('describes the thread command', () => {
    setState();
    const { result } = renderHook(() => useThreadCommand());

    expect(result.current).toMatchObject({
      name: 'thread',
      description: 'Start new sub-conversation',
      iconType: THREAD_ICON,
    });
    expect(result.current.unavailableReason).toBeUndefined();
  });

  it('is unavailable without a conversation', () => {
    setState({ conversationId: null });
    const { result } = renderHook(() => useThreadCommand());

    expect(result.current.unavailableReason).toEqual(
      expect.stringContaining('existing conversation')
    );
  });

  it('is unavailable inside a thread', () => {
    setState({ isThread: true });
    const { result } = renderHook(() => useThreadCommand());

    expect(result.current.unavailableReason).toEqual(expect.stringContaining('inside a thread'));
  });

  it('starts a thread seeded with the text', async () => {
    setState();
    const { result } = renderHook(() => useThreadCommand());

    await act(() => result.current.run('  dig into this '));

    expect(createThread).toHaveBeenCalledWith({ entryPoint: 'command', message: 'dig into this' });
    expect(mockReportUiClick).toHaveBeenCalledWith({
      ebt_element: 'agentBuilder.pageContent',
      ebt_action: 'thread_open_from_command',
      ebt_detail: 'with_text',
      element_kind: 'other',
    });
  });

  it('starts an empty thread without text', async () => {
    setState();
    const { result } = renderHook(() => useThreadCommand());

    await act(() => result.current.run(''));

    expect(createThread).toHaveBeenCalledWith({ entryPoint: 'command' });
    expect(mockReportUiClick).toHaveBeenCalledWith(
      expect.objectContaining({
        ebt_action: 'thread_open_from_command',
        ebt_detail: 'without_text',
      })
    );
  });

  it('rejects when the thread cannot be created', async () => {
    setState();
    createThread.mockRejectedValue(new Error('boom'));
    const { result } = renderHook(() => useThreadCommand());

    await expect(result.current.run('text')).rejects.toThrow('boom');
  });
});

describe('useSlashCommands', () => {
  const onBeforeRun = jest.fn();
  const onRestore = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
    createThread.mockResolvedValue({ id: 'thread-1' });
  });

  it('runs a matched command with its arguments and clears running state on completion', async () => {
    setState();
    const { result } = renderHook(() => useSlashCommands());

    let matched = false;
    await act(async () => {
      matched = result.current.runSlashCommand('/thread dig into this', { onBeforeRun, onRestore });
    });

    expect(matched).toBe(true);
    expect(onBeforeRun).toHaveBeenCalledTimes(1);
    expect(createThread).toHaveBeenCalledWith({ entryPoint: 'command', message: 'dig into this' });
    expect(onRestore).not.toHaveBeenCalled();
    expect(result.current.isRunningSlashCommand).toBe(false);
  });

  it('runs a bare command with no arguments', async () => {
    setState();
    const { result } = renderHook(() => useSlashCommands());

    await act(async () => {
      result.current.runSlashCommand('/thread', { onBeforeRun, onRestore });
    });

    expect(createThread).toHaveBeenCalledWith({ entryPoint: 'command' });
  });

  it('returns false when threads are disabled', () => {
    setState({ isThreadsEnabled: false });
    const { result } = renderHook(() => useSlashCommands());

    const matched = result.current.runSlashCommand('/thread dig into this', {
      onBeforeRun,
      onRestore,
    });

    expect(matched).toBe(false);
    expect(onBeforeRun).not.toHaveBeenCalled();
    expect(createThread).not.toHaveBeenCalled();
    expect(mockReportUiClick).not.toHaveBeenCalled();
  });

  it('returns false for text that only looks like a command', () => {
    setState();
    const { result } = renderHook(() => useSlashCommands());

    const matched = result.current.runSlashCommand('/threads are great', {
      onBeforeRun,
      onRestore,
    });

    expect(matched).toBe(false);
    expect(onBeforeRun).not.toHaveBeenCalled();
    expect(createThread).not.toHaveBeenCalled();
  });

  it('refuses an unavailable command with its reason toast without clearing the composer', () => {
    setState({ conversationId: null });
    const { result } = renderHook(() => useSlashCommands());

    const matched = result.current.runSlashCommand('/thread dig into this', {
      onBeforeRun,
      onRestore,
    });

    expect(matched).toBe(true);
    expect(addErrorToast).toHaveBeenCalledWith(expect.stringContaining('existing conversation'));
    expect(onBeforeRun).not.toHaveBeenCalled();
    expect(createThread).not.toHaveBeenCalled();
  });

  it('restores the input and reports an error toast when the command rejects', async () => {
    setState();
    createThread.mockRejectedValue(new Error('Conversation not found'));
    const { result } = renderHook(() => useSlashCommands());

    await act(async () => {
      result.current.runSlashCommand('/thread dig into this', { onBeforeRun, onRestore });
    });

    expect(onRestore).toHaveBeenCalledWith('/thread dig into this');
    expect(addErrorToast).toHaveBeenCalledWith({ title: 'Conversation not found' });
    expect(result.current.isRunningSlashCommand).toBe(false);
  });

  it('recovers and unlocks running state when the command throws synchronously', async () => {
    setState();
    createThread.mockImplementationOnce(() => {
      throw new Error('Unexpected failure');
    });
    const { result } = renderHook(() => useSlashCommands());

    await act(async () => {
      result.current.runSlashCommand('/thread dig into this', { onBeforeRun, onRestore });
    });

    expect(onRestore).toHaveBeenCalledWith('/thread dig into this');
    expect(addErrorToast).toHaveBeenCalledWith({ title: 'Unexpected failure' });
    expect(result.current.isRunningSlashCommand).toBe(false);
  });

  it('tracks isRunningSlashCommand while the command is in flight', async () => {
    setState();
    let resolveRun: (value: { id: string }) => void = () => {};
    createThread.mockReturnValue(
      new Promise<{ id: string }>((resolve) => {
        resolveRun = resolve;
      })
    );
    const { result } = renderHook(() => useSlashCommands());

    act(() => {
      result.current.runSlashCommand('/thread dig into this', { onBeforeRun, onRestore });
    });
    expect(result.current.isRunningSlashCommand).toBe(true);

    await act(async () => {
      resolveRun({ id: 'thread-1' });
    });
    expect(result.current.isRunningSlashCommand).toBe(false);
  });
});

describe('useSlashCommandDescriptors', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('returns descriptors without subscribing to thread creation hooks', () => {
    setState();
    const { result } = renderHook(() => useSlashCommandDescriptors());

    expect(result.current).toEqual([
      {
        name: 'thread',
        description: 'Start new sub-conversation',
        iconType: THREAD_ICON,
        unavailableReason: undefined,
      },
    ]);
    expect(useCreateThread).not.toHaveBeenCalled();
  });

  it('lists no descriptors when threads are disabled', () => {
    setState({ isThreadsEnabled: false });
    const { result } = renderHook(() => useSlashCommandDescriptors());

    expect(result.current).toEqual([]);
  });

  it('reflects thread availability via useThreadCommandDescriptor', () => {
    setState({ isThread: true });
    const { result } = renderHook(() => useThreadCommandDescriptor());

    expect(result.current.unavailableReason).toEqual(expect.stringContaining('inside a thread'));
    expect(useCreateThread).not.toHaveBeenCalled();
  });
});
