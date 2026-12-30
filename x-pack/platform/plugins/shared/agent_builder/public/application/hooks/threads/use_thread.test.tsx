/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import type { PropsWithChildren } from 'react';
import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@kbn/react-query';
import { ConversationParentRelation, type Conversation } from '@kbn/agent-builder-common';
import { useConversationContext } from '../../context/conversation/conversation_context';
import { queryKeys } from '../../query_keys';
import { useAgentBuilderServices } from '../use_agent_builder_service';
import { useConversation } from '../use_conversation';
import { useNavigation } from '../use_navigation';
import { useIsThreadsEnabled } from './use_is_threads_enabled';
import type { VersionedAttachment } from '@kbn/agent-builder-common/attachments';
import {
  useIsThread,
  useThreadParent,
  useThreadParentAttachments,
  useThreadParentConversation,
} from './use_thread';

jest.mock('../../context/conversation/conversation_context', () => ({
  useConversationContext: jest.fn(),
}));
jest.mock('../use_agent_builder_service', () => ({ useAgentBuilderServices: jest.fn() }));
jest.mock('../use_conversation', () => ({ useConversation: jest.fn() }));
jest.mock('./use_is_threads_enabled', () => ({ useIsThreadsEnabled: jest.fn() }));
jest.mock('../use_navigation', () => ({ useNavigation: jest.fn() }));
jest.mock('../use_report_ui_click', () => ({ useReportUiClick: () => mockReportUiClick }));

const mockReportUiClick = jest.fn();
const setConversationId: (conversationId?: string) => void = jest.fn();
const getConversation = jest.fn();

const baseConversation: Conversation = {
  id: 'thread-1',
  agent_id: 'agent-1',
  user: { username: 'test' },
  title: 'Thread',
  created_at: '2026-11-26T10:00:00.000Z',
  updated_at: '2026-11-26T10:00:00.000Z',
  rounds: [],
  events: [],
};

const thread: Conversation = {
  ...baseConversation,
  parent_conversation: { id: 'parent-1', relation: ConversationParentRelation.thread },
};

const subagentConversation: Conversation = {
  ...baseConversation,
  parent_conversation: { id: 'parent-1', relation: ConversationParentRelation.subagent },
};

const setState = ({
  conversation = thread,
  isThreadsEnabled = true,
  isEmbeddedContext = false,
}: {
  conversation?: Conversation;
  isThreadsEnabled?: boolean;
  isEmbeddedContext?: boolean;
} = {}) => {
  jest.mocked(useConversation).mockReturnValue({
    conversation,
    isLoading: false,
  } as ReturnType<typeof useConversation>);
  jest.mocked(useIsThreadsEnabled).mockReturnValue(isThreadsEnabled);
  jest.mocked(useConversationContext).mockReturnValue({
    isEmbeddedContext,
    setConversationId,
  } as ReturnType<typeof useConversationContext>);
  jest.mocked(useAgentBuilderServices).mockReturnValue({
    conversationsService: { get: getConversation },
  } as never);
  jest.mocked(useNavigation).mockReturnValue({
    createAgentBuilderUrl: (path: string) => `/app/agent_builder${path}`,
  } as ReturnType<typeof useNavigation>);
};

const ParentLink: React.FC = () => {
  const parent = useThreadParent();
  return (
    <a href={parent?.href} onClick={parent?.onClick} data-test-subj="parentLink">
      {parent?.title}
    </a>
  );
};

describe('useIsThread', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('reports a thread', () => {
    setState({ conversation: thread });
    expect(renderHook(() => useIsThread()).result.current).toBe(true);
  });

  it('does not report a sub-agent conversation or a top-level one as a thread', () => {
    setState({ conversation: subagentConversation });
    expect(renderHook(() => useIsThread()).result.current).toBe(false);

    setState({ conversation: baseConversation });
    expect(renderHook(() => useIsThread()).result.current).toBe(false);
  });

  it('returns false when no conversation is loaded', () => {
    jest.mocked(useConversation).mockReturnValue({
      conversation: undefined,
      isLoading: false,
    } as ReturnType<typeof useConversation>);
    expect(renderHook(() => useIsThread()).result.current).toBe(false);
  });
});

describe('useThreadParent', () => {
  let queryClient: QueryClient;
  const wrapper = ({ children }: PropsWithChildren) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );

  beforeEach(() => {
    jest.clearAllMocks();
    queryClient = new QueryClient({
      logger: { log: jest.fn(), warn: jest.fn(), error: jest.fn() },
    });
    getConversation.mockResolvedValue({ id: 'parent-1', title: 'Polishing ESQL Query' });
  });

  it("links to the parent with the parent's current title", async () => {
    setState();
    const { result } = renderHook(() => useThreadParent(), { wrapper });

    await waitFor(() => expect(result.current?.title).toBe('Polishing ESQL Query'));
    expect(getConversation).toHaveBeenCalledWith({ conversationId: 'parent-1' });
    expect(result.current).toEqual({
      id: 'parent-1',
      title: 'Polishing ESQL Query',
      href: '/app/agent_builder/agents/agent-1/conversations/parent-1',
      onClick: expect.any(Function),
    });
  });

  it('uses a cached parent without refetching on mount even after invalidation', async () => {
    setState();
    queryClient.setQueryData(queryKeys.conversations.byId('parent-1'), {
      id: 'parent-1',
      title: 'Cached Parent Title',
    });
    await queryClient.invalidateQueries({
      queryKey: queryKeys.conversations.byId('parent-1'),
      refetchType: 'none',
    });

    const { result } = renderHook(() => useThreadParent(), { wrapper });

    expect(result.current?.title).toBe('Cached Parent Title');
    expect(getConversation).not.toHaveBeenCalled();
  });

  it('names the parent generically while it loads', () => {
    setState();
    getConversation.mockReturnValue(new Promise(() => {}));
    const { result } = renderHook(() => useThreadParent(), { wrapper });

    expect(result.current?.title).toBe('Parent conversation');
  });

  it('names the parent generically when it cannot be read, without retrying', async () => {
    setState();
    getConversation.mockRejectedValue({ response: { status: 404 } });
    const { result } = renderHook(() => useThreadParent(), { wrapper });

    await waitFor(() =>
      expect(queryClient.getQueryState(queryKeys.conversations.byId('parent-1'))?.status).toBe(
        'error'
      )
    );
    expect(getConversation).toHaveBeenCalledTimes(1);
    expect(result.current?.title).toBe('Parent conversation');

    renderHook(() => useThreadParentConversation('parent-1'), { wrapper });
    expect(getConversation).toHaveBeenCalledTimes(1);
  });

  it('returns nothing and loads nothing when threads are off', () => {
    setState({ isThreadsEnabled: false });

    expect(renderHook(() => useThreadParent(), { wrapper }).result.current).toBeUndefined();
    renderHook(() => useThreadParentConversation('parent-1'), { wrapper });
    expect(getConversation).not.toHaveBeenCalled();
  });

  it('returns nothing and loads nothing for a conversation that is not a thread', () => {
    setState({ conversation: baseConversation });

    expect(renderHook(() => useThreadParent(), { wrapper }).result.current).toBeUndefined();
    expect(getConversation).not.toHaveBeenCalled();
  });

  it('switches to the parent in place when embedded', () => {
    setState({ isEmbeddedContext: true });
    render(<ParentLink />, { wrapper });

    const isDefaultAllowed = fireEvent.click(screen.getByTestId('parentLink'));

    expect(isDefaultAllowed).toBe(false);
    expect(setConversationId).toHaveBeenCalledWith('parent-1');
  });

  it('reports the click on the way back to the parent', () => {
    setState();
    render(<ParentLink />, { wrapper });

    fireEvent.click(screen.getByTestId('parentLink'));

    expect(mockReportUiClick).toHaveBeenCalledWith({
      ebt_element: 'agentBuilder.pageContent',
      ebt_action: 'thread_go_to_parent',
      element_kind: 'link',
    });
  });

  it('leaves a modified click to the browser when embedded', () => {
    setState({ isEmbeddedContext: true });
    render(<ParentLink />, { wrapper });

    const isDefaultAllowed = fireEvent.click(screen.getByTestId('parentLink'), { metaKey: true });

    expect(isDefaultAllowed).toBe(true);
    expect(setConversationId).not.toHaveBeenCalled();
  });
});

describe('useThreadParentAttachments', () => {
  let queryClient: QueryClient;
  const wrapper = ({ children }: PropsWithChildren) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
  const parentAttachments = [{ id: 'parent-att-1' }] as VersionedAttachment[];

  beforeEach(() => {
    jest.clearAllMocks();
    queryClient = new QueryClient({
      logger: { log: jest.fn(), warn: jest.fn(), error: jest.fn() },
    });
  });

  it("returns the parent's attachments with the parent's id for a thread", async () => {
    setState();
    getConversation.mockResolvedValue({ id: 'parent-1', attachments: parentAttachments });

    const { result } = renderHook(() => useThreadParentAttachments(), { wrapper });

    expect(result.current).toEqual({
      conversationId: 'parent-1',
      attachments: [],
      isLoading: true,
    });

    await waitFor(() =>
      expect(result.current).toEqual({
        conversationId: 'parent-1',
        attachments: parentAttachments,
        isLoading: false,
      })
    );
    expect(getConversation).toHaveBeenCalledWith({ conversationId: 'parent-1' });
  });

  it('picks up an attachment added to the parent after the first read', async () => {
    setState();
    getConversation.mockResolvedValue({ id: 'parent-1', attachments: parentAttachments });
    const { result } = renderHook(() => useThreadParentAttachments(), { wrapper });
    await waitFor(() => expect(result.current?.attachments).toEqual(parentAttachments));

    const newerAttachments = [
      ...parentAttachments,
      { id: 'parent-att-2' },
    ] as VersionedAttachment[];
    let finishRead: (parent: unknown) => void = () => {};
    getConversation.mockReturnValue(new Promise((resolve) => (finishRead = resolve)));
    act(() => {
      queryClient.invalidateQueries({ queryKey: queryKeys.conversations.byId('parent-1') });
    });

    await waitFor(() => expect(result.current?.isLoading).toBe(true));
    act(() => finishRead({ id: 'parent-1', attachments: newerAttachments }));
    await waitFor(() =>
      expect(result.current).toEqual({
        conversationId: 'parent-1',
        attachments: newerAttachments,
        isLoading: false,
      })
    );
  });

  it('stops loading with no attachments when the parent cannot be read', async () => {
    setState();
    getConversation.mockRejectedValue({ response: { status: 404 } });

    const { result } = renderHook(() => useThreadParentAttachments(), { wrapper });

    await waitFor(() =>
      expect(result.current).toEqual({
        conversationId: 'parent-1',
        attachments: [],
        isLoading: false,
      })
    );
  });

  it('is not loading when threads are off', () => {
    setState({ isThreadsEnabled: false });

    expect(renderHook(() => useThreadParentAttachments(), { wrapper }).result.current).toEqual({
      conversationId: 'parent-1',
      attachments: [],
      isLoading: false,
    });
    expect(getConversation).not.toHaveBeenCalled();
  });

  it('returns nothing and loads nothing for a conversation that is not a thread', () => {
    setState({ conversation: baseConversation });

    expect(
      renderHook(() => useThreadParentAttachments(), { wrapper }).result.current
    ).toBeUndefined();
    expect(getConversation).not.toHaveBeenCalled();
  });

  it('returns nothing and loads nothing for a sub-agent conversation', () => {
    setState({ conversation: subagentConversation });

    expect(
      renderHook(() => useThreadParentAttachments(), { wrapper }).result.current
    ).toBeUndefined();
    expect(getConversation).not.toHaveBeenCalled();
  });
});
