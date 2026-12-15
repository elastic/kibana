/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import '@testing-library/jest-dom';
import { coreMock } from '@kbn/core/public/mocks';
import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { useQueryClient, type QueryClient } from '@kbn/react-query';
import type { ConversationStarter } from '@kbn/agent-builder-common';
import type {
  EmbeddableConversationCallbacks,
  EmbeddableConversationProps,
} from '../../../embeddable/types';
import type { AgentBuilderInternalService } from '../../../services/types';
import { storageKeys } from '../../storage_keys';
import type { refreshListsOnAgentChanges } from '../../utils/refresh_lists_on_agent_changes';
import type { ConversationContext } from './conversation_context';
import { useConversationContext } from './conversation_context';
import {
  EmbeddableConversationsProvider,
  PinnedConversationProvider,
} from './embeddable_conversations_provider';

const mockUseEffectiveSpaceDefaultAgent = jest.fn();
jest.mock('../../hooks/use_space_default_agent', () => ({
  useEffectiveSpaceDefaultAgent: () => mockUseEffectiveSpaceDefaultAgent(),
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
}: {
  sessionTag?: string;
  getConversation?: jest.Mock;
  children?: React.ReactNode;
  conversationStarters?: readonly ConversationStarter[];
} = {}) => {
  let callbacks: EmbeddableConversationCallbacks | undefined;
  const coreStart = coreMock.createStart();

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
      agentId={AGENT_ID}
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
    openConversation: (conversationId: string) => {
      act(() => {
        callbacks?.openConversation(conversationId);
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

describe('PinnedConversationProvider', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('pins a restricted user to the effective space default agent', () => {
    mockUseEffectiveSpaceDefaultAgent.mockReturnValue({
      effectiveDefaultAgentId: 'siemens-agent',
      isRestricted: true,
      isReady: true,
    });

    render(
      <PinnedConversationProvider baseValue={baseValue}>
        <AgentIdConsumer />
      </PinnedConversationProvider>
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
      <PinnedConversationProvider baseValue={baseValue}>
        <AgentIdConsumer />
      </PinnedConversationProvider>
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
      <PinnedConversationProvider baseValue={baseValue}>
        <AgentIdConsumer />
      </PinnedConversationProvider>
    );

    expect(screen.getByText('loading-spinner')).toBeInTheDocument();
    expect(screen.queryByText(/^agent:/)).not.toBeInTheDocument();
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

  it('switches a mounted conversation to the one it is asked to open', async () => {
    seedPersistedConversation(TAG_A, 'conversation-a');
    const getConversation = jest
      .fn()
      .mockImplementation(({ conversationId }: { conversationId: string }) =>
        Promise.resolve({ id: conversationId })
      );

    const { openConversation } = renderEmbeddableProvider({ getConversation });
    expect(await screen.findByText('conversationId:conversation-a')).toBeInTheDocument();

    // Stored the way `openChat` stores it, which the mounted conversation does not re-read.
    seedPersistedConversation(TAG_A, 'conversation-b');
    openConversation('conversation-b');

    expect(await screen.findByText('conversationId:conversation-b')).toBeInTheDocument();
  });

  it('ignores a superseded openConversation lookup', async () => {
    seedPersistedConversation(TAG_A, 'conversation-a');
    let resolveStale: (value: { id: string }) => void = () => undefined;
    const getConversation = jest.fn().mockImplementation(({ conversationId }) => {
      if (conversationId === 'conversation-b') {
        return new Promise<{ id: string }>((resolve) => {
          resolveStale = resolve;
        });
      }
      return Promise.resolve({ id: conversationId });
    });

    const { openConversation } = renderEmbeddableProvider({ getConversation });
    expect(await screen.findByText('conversationId:conversation-a')).toBeInTheDocument();

    openConversation('conversation-b');
    openConversation('conversation-c');

    expect(await screen.findByText('conversationId:conversation-c')).toBeInTheDocument();

    await act(async () => {
      resolveStale({ id: 'conversation-b' });
    });

    expect(screen.getByText('conversationId:conversation-c')).toBeInTheDocument();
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
