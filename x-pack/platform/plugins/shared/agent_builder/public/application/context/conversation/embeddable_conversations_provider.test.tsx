/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import '@testing-library/jest-dom';
import { coreMock } from '@kbn/core/public/mocks';
import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useQueryClient, type QueryClient } from '@kbn/react-query';
import { AGENT_BUILDER_EVENT_TYPES, type ConversationStarter } from '@kbn/agent-builder-common';
import type {
  EmbeddableConversationCallbacks,
  EmbeddableConversationProps,
} from '../../../embeddable/types';
import type { AgentBuilderInternalService } from '../../../services/types';
import { storageKeys } from '../../storage_keys';
import type { refreshListsOnAgentChanges } from '../../utils/refresh_lists_on_agent_changes';
import type { ConversationContext } from './conversation_context';
import { useConversationContext } from './conversation_context';
import { useActiveSpaceId } from '../active_space_context';
import {
  EmbeddableConversationsProvider,
  EmbeddableAgentProvider,
} from './embeddable_conversations_provider';

const mockUseEffectiveSpaceDefaultAgent = jest.fn();
jest.mock('../../hooks/use_space_default_agent', () => ({
  useEffectiveSpaceDefaultAgent: () => mockUseEffectiveSpaceDefaultAgent(),
}));
const mockUseLastAgentId = jest.fn(() => ({ agentId: 'elastic-ai-agent', isReady: true }));
jest.mock('../../hooks/use_last_agent_id', () => ({
  useLastAgentId: () => mockUseLastAgentId(),
}));
const mockUseConversation = jest.fn(() => ({
  conversation: undefined,
  isFetched: false,
  isFetching: false,
  isError: false,
}));
const mockUseAgentId = jest.fn((): string | undefined => undefined);
jest.mock('../../hooks/use_conversation', () => ({
  useConversation: () => mockUseConversation(),
  useAgentId: () => mockUseAgentId(),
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

const AgentIdConsumer = () => {
  const { agentId } = useConversationContext();
  return <div>{`agent:${agentId}`}</div>;
};

const SpaceIdConsumer = () => <div>{`space:${useActiveSpaceId()}`}</div>;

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
  sessionTag = TAG_A,
  getConversation = jest.fn().mockResolvedValue({ id: 'conversation-a' }),
  children = <ContextSpy />,
  conversationStarters,
  activeSpaceId,
  spaceLookupFails = false,
  agentId = AGENT_ID,
}: {
  sessionTag?: string;
  getConversation?: jest.Mock;
  children?: React.ReactNode;
  conversationStarters?: readonly ConversationStarter[];
  activeSpaceId?: string;
  spaceLookupFails?: boolean;
  agentId?: string | null;
} = {}) => {
  let callbacks: EmbeddableConversationCallbacks | undefined;
  const coreStart = coreMock.createStart();

  const services = {
    agentService: { list: jest.fn().mockResolvedValue([]) },
    conversationsService: { get: getConversation },
    eventsService: {},
    startDependencies: spaceLookupFails
      ? { spaces: { getActiveSpace: jest.fn().mockRejectedValue(new Error('network')) } }
      : activeSpaceId
        ? { spaces: { getActiveSpace: jest.fn().mockResolvedValue({ id: activeSpaceId }) } }
        : {},
  } as unknown as AgentBuilderInternalService;

  const { unmount } = render(
    <EmbeddableConversationsProvider
      coreStart={coreStart}
      services={services}
      ariaLabelledBy="test-chat"
      agentId={agentId ?? undefined}
      sessionTag={sessionTag}
      conversationStarters={conversationStarters}
      initialMessage={INITIAL_MESSAGE}
      autoSendInitialMessage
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
    updateProps: (props: EmbeddableConversationProps) => {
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
    jest.clearAllMocks();
    mockUseLastAgentId.mockReturnValue({ agentId: 'elastic-ai-agent', isReady: true });
    mockUseAgentId.mockReturnValue(undefined);
    mockUseConversation.mockReturnValue({
      conversation: undefined,
      isFetched: false,
      isFetching: false,
      isError: false,
    });
  });

  it('pins a restricted user to the effective space default agent', () => {
    mockUseEffectiveSpaceDefaultAgent.mockReturnValue({
      effectiveDefaultAgentId: 'siemens-agent',
      isRestricted: true,
      isReady: true,
    });

    render(
      <EmbeddableAgentProvider baseValue={baseValue} isSpaceKnown>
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
      <EmbeddableAgentProvider baseValue={baseValue} isSpaceKnown>
        <AgentIdConsumer />
      </EmbeddableAgentProvider>
    );

    expect(screen.getByText('agent:elastic-ai-agent')).toBeInTheDocument();
  });

  it('uses the agent of a new chat in the full app when the page gives no agent', () => {
    mockUseEffectiveSpaceDefaultAgent.mockReturnValue({
      effectiveDefaultAgentId: 'siemens-agent',
      isRestricted: false,
      isReady: true,
    });
    mockUseLastAgentId.mockReturnValue({ agentId: 'siemens-agent', isReady: true });

    render(
      <EmbeddableAgentProvider baseValue={{ ...baseValue, agentId: undefined }} isSpaceKnown>
        <AgentIdConsumer />
      </EmbeddableAgentProvider>
    );

    expect(screen.getByText('agent:siemens-agent')).toBeInTheDocument();
  });

  it('withholds the chat (spinner) until the effective default is ready', () => {
    mockUseEffectiveSpaceDefaultAgent.mockReturnValue({
      effectiveDefaultAgentId: null,
      isRestricted: false,
      isReady: false,
    });

    render(
      <EmbeddableAgentProvider baseValue={baseValue} isSpaceKnown>
        <AgentIdConsumer />
      </EmbeddableAgentProvider>
    );

    expect(screen.getByText('loading-spinner')).toBeInTheDocument();
    expect(screen.queryByText(/^agent:/)).not.toBeInTheDocument();
  });
});

describe('EmbeddableConversationsProvider agent and space', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockUseLastAgentId.mockReturnValue({ agentId: 'elastic-ai-agent', isReady: true });
    mockUseAgentId.mockReturnValue(undefined);
    mockUseConversation.mockReturnValue({
      conversation: undefined,
      isFetched: false,
      isFetching: false,
      isError: false,
    });
    mockUseEffectiveSpaceDefaultAgent.mockReturnValue({
      effectiveDefaultAgentId: null,
      isRestricted: false,
      isReady: true,
    });
  });

  it('gives the chat the active space of the Spaces plugin', async () => {
    renderEmbeddableProvider({ activeSpaceId: 'team-space', children: <SpaceIdConsumer /> });

    expect(await screen.findByText('space:team-space')).toBeInTheDocument();
  });

  it('gives the chat the agent of useLastAgentId when the page gives no agent', async () => {
    mockUseLastAgentId.mockReturnValue({ agentId: 'siemens-agent', isReady: true });

    renderEmbeddableProvider({ agentId: null, children: <AgentIdConsumer /> });

    expect(await screen.findByText('agent:siemens-agent')).toBeInTheDocument();
  });

  it('reports the chat opening with the agent of the open chat', async () => {
    mockUseAgentId.mockReturnValue('siemens-agent');

    const { coreStart } = renderEmbeddableProvider({ agentId: null });

    await waitFor(() =>
      expect(coreStart.analytics.reportEvent).toHaveBeenCalledWith(
        AGENT_BUILDER_EVENT_TYPES.InappChatOpen,
        expect.objectContaining({ agent_id: 'siemens-agent' })
      )
    );
  });

  it('waits for a restored chat before reporting the chat opening', async () => {
    seedPersistedConversation(TAG_A, 'conversation-a');
    mockUseAgentId.mockReturnValue('hey');
    mockUseConversation.mockReturnValue({
      conversation: undefined,
      isFetched: false,
      isFetching: true,
      isError: false,
    });

    const { coreStart, getConversation } = renderEmbeddableProvider({
      children: <AgentIdConsumer />,
    });

    await waitFor(() => expect(getConversation).toHaveBeenCalled());
    expect(coreStart.analytics.reportEvent).not.toHaveBeenCalled();
  });

  it('reports the chat opening once a restored chat fails to load', async () => {
    seedPersistedConversation(TAG_A, 'conversation-a');
    mockUseConversation.mockReturnValue({
      conversation: undefined,
      isFetched: false,
      isFetching: false,
      isError: true,
    });

    const { coreStart } = renderEmbeddableProvider();

    await waitFor(() =>
      expect(coreStart.analytics.reportEvent).toHaveBeenCalledWith(
        AGENT_BUILDER_EVENT_TYPES.InappChatOpen,
        expect.objectContaining({ agent_id: 'elastic-ai-agent' })
      )
    );
    expect(coreStart.analytics.reportEvent).toHaveBeenCalledTimes(1);
  });

  it('opens the chat with the space default when the space lookup fails', async () => {
    mockUseEffectiveSpaceDefaultAgent.mockReturnValue({
      effectiveDefaultAgentId: 'siemens-agent',
      isRestricted: false,
      isReady: true,
    });
    mockUseLastAgentId.mockReturnValue({ agentId: 'agent-of-another-space', isReady: true });

    renderEmbeddableProvider({
      agentId: null,
      spaceLookupFails: true,
      children: <AgentIdConsumer />,
    });

    expect(await screen.findByText('agent:siemens-agent')).toBeInTheDocument();
  });

  it('does not report the chat opening before the agents and space settings load', async () => {
    mockUseEffectiveSpaceDefaultAgent.mockReturnValue({
      effectiveDefaultAgentId: null,
      isRestricted: false,
      isReady: false,
    });

    const { coreStart } = renderEmbeddableProvider({ agentId: null });

    expect(await screen.findByText('loading-spinner')).toBeInTheDocument();
    expect(coreStart.analytics.reportEvent).not.toHaveBeenCalled();
  });

  it('falls back to the default space without the Spaces plugin', async () => {
    renderEmbeddableProvider({ children: <SpaceIdConsumer /> });

    expect(await screen.findByText('space:default')).toBeInTheDocument();
  });
});

describe('EmbeddableConversationsProvider initial message', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockUseLastAgentId.mockReturnValue({ agentId: 'elastic-ai-agent', isReady: true });
    mockUseAgentId.mockReturnValue(undefined);
    mockUseConversation.mockReturnValue({
      conversation: undefined,
      isFetched: false,
      isFetching: false,
      isError: false,
    });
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

    const { reopenWith } = renderEmbeddableProvider({ sessionTag: TAG_A });
    expect(await screen.findByText('conversationId:none')).toBeInTheDocument();

    reopenWith(TAG_B);

    expect(await screen.findByText('initialMessage:none')).toBeInTheDocument();
    expect(screen.getByText('conversationId:conversation-b')).toBeInTheDocument();
  });

  it('keeps the initial message when an open sidebar is re-opened on a session with no thread', async () => {
    const { reopenWith } = renderEmbeddableProvider({ sessionTag: TAG_A });
    expect(await screen.findByText('conversationId:none')).toBeInTheDocument();

    reopenWith(TAG_B);

    expect(await screen.findByText(`initialMessage:${INITIAL_MESSAGE}`)).toBeInTheDocument();
    expect(screen.getByText('conversationId:none')).toBeInTheDocument();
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
    mockUseLastAgentId.mockReturnValue({ agentId: 'elastic-ai-agent', isReady: true });
    mockUseAgentId.mockReturnValue(undefined);
    mockUseConversation.mockReturnValue({
      conversation: undefined,
      isFetched: false,
      isFetching: false,
      isError: false,
    });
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
      conversationStarters: [{ label: 'first' }, { label: 'second' }],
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
    mockUseLastAgentId.mockReturnValue({ agentId: 'elastic-ai-agent', isReady: true });
    mockUseAgentId.mockReturnValue(undefined);
    mockUseConversation.mockReturnValue({
      conversation: undefined,
      isFetched: false,
      isFetching: false,
      isError: false,
    });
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
    mockUseLastAgentId.mockReturnValue({ agentId: 'elastic-ai-agent', isReady: true });
    mockUseAgentId.mockReturnValue(undefined);
    mockUseConversation.mockReturnValue({
      conversation: undefined,
      isFetched: false,
      isFetching: false,
      isError: false,
    });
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
