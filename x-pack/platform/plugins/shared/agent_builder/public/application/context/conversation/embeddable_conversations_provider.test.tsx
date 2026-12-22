/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import '@testing-library/jest-dom';
import { asSpaceId } from '@kbn/core-spaces-common';
import { coreMock } from '@kbn/core/public/mocks';
import React from 'react';
import { EuiProvider } from '@elastic/eui';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useQueryClient, type QueryClient } from '@kbn/react-query';
import { AGENT_BUILDER_EVENT_TYPES } from '@kbn/agent-builder-common';
import type { EmbeddableConversationCallbacks } from '../../../embeddable/types';
import type { OpenSidebarInternalOptions } from '../../../sidebar/types';
import type { AgentBuilderInternalService } from '../../../services/types';
import { useAgentId } from '../../hooks/use_conversation';
import { storageKeys } from '../../storage_keys';
import { EmbeddableConversationTitle } from '../../components/conversations/embeddable_conversation_header/embeddable_conversation_title';
import type { refreshListsOnAgentChanges } from '../../utils/refresh_lists_on_agent_changes';
import type { ConversationContext } from './conversation_context';
import { useConversationContext } from './conversation_context';
import {
  EmbeddableConversationsProvider,
  EmbeddableAgentProvider,
} from './embeddable_conversations_provider';

const mockUseEffectiveSpaceDefaultAgent = jest.fn();
jest.mock('../../hooks/use_space_default_agent', () => ({
  useEffectiveSpaceDefaultAgent: () => mockUseEffectiveSpaceDefaultAgent(),
}));
jest.mock('../../hooks/agents/use_agents', () => ({
  useAgentBuilderAgents: () => ({ agents: [{ id: 'team-agent' }, { id: 'other-agent' }] }),
}));
jest.mock('./use_conversation_actions', () => ({
  useConversationActions: () => ({
    invalidateConversation: jest.fn(),
    onExecutionStarted: jest.fn(),
    onExecutionTerminated: jest.fn(),
    refetchConversation: jest.fn(),
    deleteConversation: jest.fn(),
    renameConversation: jest.fn(),
  }),
}));
jest.mock('../streaming/streaming_context', () => ({
  StreamingProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  useStreamingContext: () => ({ activeStreams: new Map() }),
}));
jest.mock('../../../services/events', () => ({
  ConversationStreamService: class ConversationStreamService {
    dispose() {}
  },
}));
const mockUnsubscribeListRefresh = jest.fn();
const mockRefreshListsOnAgentChanges = jest.fn(
  (_params: Parameters<typeof refreshListsOnAgentChanges>[0]) => ({
    unsubscribe: mockUnsubscribeListRefresh,
  })
);
jest.mock('../../utils/refresh_lists_on_agent_changes', () => ({
  refreshListsOnAgentChanges: (...args: Parameters<typeof mockRefreshListsOnAgentChanges>) =>
    mockRefreshListsOnAgentChanges(...args),
}));
// Rendered by the component but irrelevant here (it has its own dependencies).
jest.mock('./conversation_change_notifier', () => ({ ConversationChangeNotifier: () => null }));
// Render the spinner as a marker so we can assert the isReady gate.
jest.mock('../../components/redirects/redirect_loading', () => ({
  RedirectLoading: () => <div>loading-spinner</div>,
}));

const INITIAL_MESSAGE = 'Suggest an automation for this AI index.';
const AGENT_ID = 'context-engine-setup';
const TAG_A = 'context-engine-ai-index:default:index-a';
const TAG_B = 'context-engine-ai-index:default:index-b';
const pageConfig = {
  sessionTag: TAG_A,
  agentId: AGENT_ID,
  initialMessage: INITIAL_MESSAGE,
  autoSendInitialMessage: true,
};

const AgentIdConsumer = () => {
  const { agentId } = useConversationContext();
  return <div>{`agent:${agentId}`}</div>;
};

const ContextSpy = () => {
  const { conversationId, initialMessage, autoSendInitialMessage, setConversationId } =
    useConversationContext();
  return (
    <>
      <div>{`conversationId:${conversationId ?? 'none'}`}</div>
      <div>{`initialMessage:${initialMessage ?? 'none'}`}</div>
      <div>{`autoSend:${autoSendInitialMessage}`}</div>
      <button type="button" onClick={() => setConversationId?.(undefined)}>
        new-chat
      </button>
    </>
  );
};

const StartersSpy = () => {
  const { conversationStarters } = useConversationContext();
  const labels = (conversationStarters ?? []).map(({ label }) => label).join('|');
  return <div>{`starters:${labels || 'none'}`}</div>;
};

const seedPersistedConversation = (sessionTag: string, conversationId: string) => {
  localStorage.setItem(
    storageKeys.getLastConversationKey(sessionTag, AGENT_ID),
    JSON.stringify(conversationId)
  );
};

const renderEmbeddableProvider = ({
  options = pageConfig,
  getConversation = jest.fn().mockResolvedValue({ id: 'conversation-a' }),
  children = <ContextSpy />,
  spaceId = 'default',
}: {
  options?: OpenSidebarInternalOptions;
  spaceId?: string;
  getConversation?: jest.Mock;
  children?: React.ReactNode;
} = {}) => {
  let callbacks: EmbeddableConversationCallbacks | undefined;
  const coreStart = coreMock.createStart();
  Object.assign(coreStart.http, { spaceId: asSpaceId(spaceId) });

  const services = {
    agentService: { list: jest.fn().mockResolvedValue([]) },
    conversationsService: { get: getConversation },
    eventsService: {},
    startDependencies: {},
  } as unknown as AgentBuilderInternalService;

  const { unmount } = render(
    <EmbeddableConversationsProvider
      coreStart={coreStart}
      services={services}
      ariaLabelledBy="test-chat"
      {...options}
      onRegisterCallbacks={(registered) => {
        callbacks = registered;
      }}
    >
      {children}
    </EmbeddableConversationsProvider>
  );

  return {
    coreStart,
    services,
    unmount,
    getConversation,
    resetChatConfig: () => {
      act(() => {
        callbacks?.resetChatConfig();
      });
    },
    updateProps: (props: OpenSidebarInternalOptions) => {
      act(() => {
        callbacks?.updateProps(props);
      });
    },
    reopenWith: (nextSessionTag: string) => {
      act(() => {
        callbacks?.updateProps({
          agentId: AGENT_ID,
          sessionTag: nextSessionTag,
          initialMessage: INITIAL_MESSAGE,
          autoSendInitialMessage: true,
        });
      });
    },
  };
};

// Minimal base context value; only `agentId` matters for these assertions.
const baseValue = { agentId: 'elastic-ai-agent' } as NonNullable<
  React.ContextType<typeof ConversationContext>
>;

describe('EmbeddableAgentProvider', () => {
  beforeEach(() => {
    localStorage.clear();
    jest.clearAllMocks();
  });

  it.each([
    [undefined, 'space-default'],
    ['deleted-agent', 'space-default'],
    ['team-agent', 'team-agent'],
  ])('resolves a new chat in the active space with stored agent %s', (stored, expected) => {
    mockUseEffectiveSpaceDefaultAgent.mockReturnValue({
      effectiveDefaultAgentId: 'space-default',
      isRestricted: false,
      isReady: true,
    });
    localStorage.setItem(storageKeys.getAgentIdKey('default'), JSON.stringify('other-agent'));
    if (stored) {
      localStorage.setItem(storageKeys.getAgentIdKey('team'), JSON.stringify(stored));
    }

    renderEmbeddableProvider({
      options: { ...pageConfig, agentId: undefined },
      spaceId: 'team',
      children: <AgentIdConsumer />,
    });

    expect(screen.getByText(`agent:${expected}`)).toBeInTheDocument();
  });

  it('pins a restricted user to the effective space default agent', () => {
    mockUseEffectiveSpaceDefaultAgent.mockReturnValue({
      effectiveDefaultAgentId: 'siemens-agent',
      isRestricted: true,
      isReady: true,
      pinnedAgentId: 'siemens-agent',
    });

    render(
      <EmbeddableAgentProvider baseValue={baseValue}>
        <AgentIdConsumer />
      </EmbeddableAgentProvider>
    );

    expect(screen.getByText('agent:siemens-agent')).toBeInTheDocument();
  });

  it('leaves the base agent for admins / unconfigured spaces', () => {
    mockUseEffectiveSpaceDefaultAgent.mockReturnValue({
      effectiveDefaultAgentId: 'siemens-agent',
      isRestricted: false,
      isReady: true,
    });

    render(
      <EmbeddableAgentProvider baseValue={baseValue}>
        <AgentIdConsumer />
      </EmbeddableAgentProvider>
    );

    expect(screen.getByText('agent:elastic-ai-agent')).toBeInTheDocument();
  });

  it('withholds the chat (spinner) until the effective default is ready', () => {
    mockUseEffectiveSpaceDefaultAgent.mockReturnValue({
      effectiveDefaultAgentId: null,
      isRestricted: false,
      isReady: false,
    });

    render(
      <EmbeddableAgentProvider baseValue={baseValue}>
        <AgentIdConsumer />
      </EmbeddableAgentProvider>
    );

    expect(screen.getByText('loading-spinner')).toBeInTheDocument();
    expect(screen.queryByText(/^agent:/)).not.toBeInTheDocument();
  });
});

describe('EmbeddableConversationsProvider chat open telemetry', () => {
  beforeEach(() => {
    localStorage.clear();
    jest.clearAllMocks();
    mockUseEffectiveSpaceDefaultAgent.mockReturnValue({
      effectiveDefaultAgentId: 'team-agent',
      pinnedAgentId: null,
      isRestricted: false,
      isReady: true,
    });
  });

  it('reports the resolved agent of a new chat once', () => {
    const { coreStart } = renderEmbeddableProvider({
      options: { ...pageConfig, agentId: undefined },
    });

    fireEvent.click(screen.getByText('new-chat'));

    expect(coreStart.analytics.reportEvent).toHaveBeenCalledTimes(1);
    expect(coreStart.analytics.reportEvent).toHaveBeenCalledWith(
      AGENT_BUILDER_EVENT_TYPES.InappChatOpen,
      { agent_id: 'team-agent', kibana_app: 'unknown', agent_count: 2 }
    );
  });

  it('waits for a restored chat and reports its own agent', async () => {
    seedPersistedConversation(TAG_A, 'conversation-a');
    let resolveConversation: (value: { id: string; agent_id: string }) => void = () => {};
    const conversation = new Promise((resolve) => {
      resolveConversation = resolve;
    });
    const getConversation = jest.fn(() => conversation);
    const { coreStart } = renderEmbeddableProvider({ getConversation });

    expect(coreStart.analytics.reportEvent).not.toHaveBeenCalled();

    await act(async () => {
      resolveConversation({ id: 'conversation-a', agent_id: 'elastic-ai-agent' });
    });

    await waitFor(() => expect(coreStart.analytics.reportEvent).toHaveBeenCalledTimes(1));
    expect(coreStart.analytics.reportEvent).toHaveBeenCalledWith(
      AGENT_BUILDER_EVENT_TYPES.InappChatOpen,
      expect.objectContaining({ agent_id: 'elastic-ai-agent' })
    );
  });
});

describe('EmbeddableConversationsProvider initial message', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    localStorage.clear();
    mockUseEffectiveSpaceDefaultAgent.mockReturnValue({
      effectiveDefaultAgentId: null,
      isRestricted: false,
      isReady: true,
    });
  });

  it('keeps the initial message when there is no conversation to continue', async () => {
    renderEmbeddableProvider();

    expect(await screen.findByText('conversationId:none')).toBeInTheDocument();
    expect(screen.getByText(`initialMessage:${INITIAL_MESSAGE}`)).toBeInTheDocument();
    expect(screen.getByText('autoSend:true')).toBeInTheDocument();
  });

  it('drops the initial message once a persisted conversation is restored', async () => {
    seedPersistedConversation(TAG_A, 'conversation-a');

    renderEmbeddableProvider();

    expect(await screen.findByText('initialMessage:none')).toBeInTheDocument();
    expect(screen.getByText('conversationId:conversation-a')).toBeInTheDocument();
    expect(screen.getByText('autoSend:false')).toBeInTheDocument();
  });

  it('clears the saved chat on a fresh mount and preserves the next chat opened by ID', async () => {
    seedPersistedConversation(TAG_A, 'A');
    const key = storageKeys.getLastConversationKey(TAG_A, AGENT_ID);
    const { updateProps } = renderEmbeddableProvider({
      options: { ...pageConfig, newConversation: true },
    });
    expect(screen.getByText('conversationId:none')).toBeInTheDocument();
    expect(localStorage.getItem(key)).toBeNull();

    updateProps({
      conversationId: 'B',
      conversationStorageScope: { sessionTag: TAG_A, agentId: AGENT_ID },
    });
    expect(await screen.findByText('conversationId:B')).toBeInTheDocument();
    expect(localStorage.getItem(key)).toBe(JSON.stringify('B'));
  });

  it('does not replay the initial message when a restored thread is followed by New chat', async () => {
    seedPersistedConversation(TAG_A, 'conversation-a');

    renderEmbeddableProvider();
    expect(await screen.findByText('initialMessage:none')).toBeInTheDocument();

    fireEvent.click(screen.getByText('new-chat'));

    expect(await screen.findByText('conversationId:none')).toBeInTheDocument();
    expect(screen.getByText('initialMessage:none')).toBeInTheDocument();
    expect(screen.getByText('autoSend:false')).toBeInTheDocument();
  });

  it('drops the initial message when an open sidebar is re-opened on a session with a thread', async () => {
    seedPersistedConversation(TAG_B, 'conversation-b');

    const { reopenWith } = renderEmbeddableProvider();
    expect(await screen.findByText('conversationId:none')).toBeInTheDocument();

    reopenWith(TAG_B);

    expect(await screen.findByText('initialMessage:none')).toBeInTheDocument();
    expect(screen.getByText('conversationId:conversation-b')).toBeInTheDocument();
  });

  it('keeps the initial message when an open sidebar is re-opened on a session with no thread', async () => {
    const { reopenWith } = renderEmbeddableProvider();
    expect(await screen.findByText('conversationId:none')).toBeInTheDocument();

    reopenWith(TAG_B);

    expect(await screen.findByText(`initialMessage:${INITIAL_MESSAGE}`)).toBeInTheDocument();
    expect(screen.getByText('conversationId:none')).toBeInTheDocument();
  });

  it('shows the second conversation title when switching chats in the open sidebar', async () => {
    seedPersistedConversation(TAG_A, 'A');
    const getConversation = jest.fn(async ({ conversationId }: { conversationId: string }) => ({
      id: conversationId,
      title: `Investigation ${conversationId}`,
      permissions: {},
    }));
    const { updateProps, unmount } = renderEmbeddableProvider({
      getConversation,
      children: (
        <EuiProvider>
          <EmbeddableConversationTitle />
        </EuiProvider>
      ),
    });

    expect(await screen.findByRole('heading', { name: 'Investigation A' })).toBeInTheDocument();
    updateProps({
      conversationId: 'B',
      conversationStorageScope: { sessionTag: TAG_A, agentId: AGENT_ID },
    });
    expect(await screen.findByRole('heading', { name: 'Investigation B' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Investigation A' })).not.toBeInTheDocument();
    expect(getConversation).toHaveBeenCalledTimes(2);

    unmount();
    renderEmbeddableProvider();
    expect(await screen.findByText('conversationId:B')).toBeInTheDocument();
  });

  it('remembers a conversation opened by ID from a closed sidebar for the next page open', async () => {
    const securityConfig = { sessionTag: 'security', agentId: AGENT_ID };
    seedPersistedConversation('security', 'A');
    const { unmount } = renderEmbeddableProvider({
      options: { conversationId: 'B', conversationStorageScope: securityConfig },
    });
    expect(await screen.findByText('conversationId:B')).toBeInTheDocument();

    unmount();
    renderEmbeddableProvider({ options: securityConfig });
    expect(await screen.findByText('conversationId:B')).toBeInTheDocument();
    expect(localStorage.getItem(storageKeys.getLastConversationKey())).toBeNull();
  });

  it('restores the page agent on New chat after opening a conversation by ID', async () => {
    localStorage.setItem(storageKeys.getAgentIdKey('default'), JSON.stringify('other-agent'));
    const ResolvedAgent = () => <div>{`agent:${useAgentId()}`}</div>;
    const { updateProps } = renderEmbeddableProvider({
      getConversation: jest.fn().mockResolvedValue({ id: 'B', agent_id: 'team-agent' }),
      children: (
        <>
          <ResolvedAgent />
          <ContextSpy />
        </>
      ),
    });

    updateProps({
      conversationId: 'B',
      conversationStorageScope: { sessionTag: TAG_A, agentId: AGENT_ID },
    });
    expect(await screen.findByText('agent:team-agent')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'new-chat' }));
    expect(screen.getByText('conversationId:none')).toBeInTheDocument();
    expect(screen.getByText(`agent:${AGENT_ID}`)).toBeInTheDocument();
    expect(screen.getByText('initialMessage:none')).toBeInTheDocument();
  });

  it('persists the latest requested conversation and lets New chat clear it', async () => {
    seedPersistedConversation(TAG_A, 'conversation-a');
    const { updateProps, getConversation } = renderEmbeddableProvider();
    expect(await screen.findByText('conversationId:conversation-a')).toBeInTheDocument();

    updateProps({ conversationId: 'conversation-b' });
    updateProps({ conversationId: 'conversation-c' });
    expect(await screen.findByText('conversationId:conversation-c')).toBeInTheDocument();
    const key = storageKeys.getLastConversationKey();
    expect(localStorage.getItem(key)).toBe(JSON.stringify('conversation-c'));
    expect(getConversation.mock.calls).toEqual([
      [{ conversationId: 'conversation-a' }],
      [{ conversationId: 'conversation-b' }],
      [{ conversationId: 'conversation-c' }],
    ]);

    fireEvent.click(screen.getByRole('button', { name: 'new-chat' }));
    expect(screen.getByText('conversationId:none')).toBeInTheDocument();
    expect(localStorage.getItem(key)).toBeNull();
  });
});

describe('EmbeddableConversationsProvider conversation starters', () => {
  const ConfigSpy = () => {
    const { agentId, conversationStarters, browserApiTools } = useConversationContext();
    const labels = (conversationStarters ?? []).map(({ label }) => label).join('|');
    return (
      <>
        <div>{`agent:${agentId}`}</div>
        <div>{`starters:${labels || 'none'}`}</div>
        <div>{`tools:${browserApiTools?.length ?? 0}`}</div>
      </>
    );
  };

  beforeEach(() => {
    jest.clearAllMocks();
    localStorage.clear();
    mockUseEffectiveSpaceDefaultAgent.mockReturnValue({
      effectiveDefaultAgentId: null,
      isRestricted: false,
      isReady: true,
    });
  });

  it('passes the starters of the props to the conversation context', async () => {
    renderEmbeddableProvider({
      children: <StartersSpy />,
      options: { ...pageConfig, conversationStarters: [{ label: 'first' }, { label: 'second' }] },
    });

    expect(await screen.findByText('starters:first|second')).toBeInTheDocument();
  });

  it('removes the starters and the browser API tools on reset and keeps the rest of the config', async () => {
    const { updateProps, resetChatConfig } = renderEmbeddableProvider({ children: <ConfigSpy /> });
    updateProps({
      agentId: AGENT_ID,
      sessionTag: TAG_A,
      conversationStarters: [{ label: 'first' }],
      browserApiTools: [{ id: 'tool' }] as never,
    });
    expect(await screen.findByText('starters:first')).toBeInTheDocument();
    expect(screen.getByText('tools:1')).toBeInTheDocument();

    resetChatConfig();

    expect(await screen.findByText('starters:none')).toBeInTheDocument();
    expect(screen.getByText('tools:0')).toBeInTheDocument();
    expect(screen.getByText(`agent:${AGENT_ID}`)).toBeInTheDocument();
  });
});

describe('EmbeddableConversationsProvider list refresh', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    localStorage.clear();
    mockUseEffectiveSpaceDefaultAgent.mockReturnValue({
      effectiveDefaultAgentId: null,
      isRestricted: false,
      isReady: true,
    });
  });

  it("refreshes the lists in the sidebar's own query client until it unmounts", async () => {
    let sidebarQueryClient: QueryClient | undefined;
    const QueryClientSpy = () => {
      sidebarQueryClient = useQueryClient();
      return <ContextSpy />;
    };

    const { services, unmount } = renderEmbeddableProvider({ children: <QueryClientSpy /> });
    expect(await screen.findByText('conversationId:none')).toBeInTheDocument();

    expect(mockRefreshListsOnAgentChanges).toHaveBeenCalledTimes(1);
    expect(mockRefreshListsOnAgentChanges).toHaveBeenCalledWith({
      eventsService: services.eventsService,
      queryClient: sidebarQueryClient,
    });
    expect(mockUnsubscribeListRefresh).not.toHaveBeenCalled();

    unmount();

    expect(mockUnsubscribeListRefresh).toHaveBeenCalledTimes(1);
  });
});

describe('EmbeddableConversationsProvider removeAttachments', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    localStorage.clear();
    mockUseEffectiveSpaceDefaultAgent.mockReturnValue({
      effectiveDefaultAgentId: null,
      isRestricted: false,
      isReady: true,
    });
  });

  it('removes the sent attachments and keeps the ones added after the send', async () => {
    const sent = { id: 'a-1', type: 'text', data: { content: 'sent' } };
    const addedLater = { type: 'text', data: { content: 'added later' } };
    const AttachmentsSpy = () => {
      const { attachments, upsertAttachments, removeAttachments } = useConversationContext();
      return (
        <>
          <div>{`attachments:${(attachments ?? []).map(({ id }) => id ?? 'new').join(',')}`}</div>
          <button type="button" onClick={() => upsertAttachments?.([sent, addedLater])}>
            add
          </button>
          <button type="button" onClick={() => removeAttachments?.([{ ...sent }])}>
            remove-sent
          </button>
        </>
      );
    };

    renderEmbeddableProvider({ children: <AttachmentsSpy /> });
    fireEvent.click(await screen.findByText('add'));
    expect(screen.getByText('attachments:a-1,new')).toBeInTheDocument();

    fireEvent.click(screen.getByText('remove-sent'));

    expect(screen.getByText('attachments:new')).toBeInTheDocument();
  });
});
