/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { act, render, renderHook } from '@testing-library/react';
import { BehaviorSubject, of } from 'rxjs';
import { PanelChat } from '../../../services/panel_chat';
import type { ConversationAttachment } from '@kbn/agent-builder-common/attachments';
import { RoutedConversationsProvider } from './routed_conversations_provider';
import { useConversationContext } from './conversation_context';

const mockUseParams = jest.fn();
const mockUseLocation = jest.fn();
let mockPanelChat: PanelChat | undefined;

jest.mock('react-router-dom', () => ({
  useParams: () => mockUseParams(),
  useLocation: () => mockUseLocation(),
}));

jest.mock('@kbn/react-query', () => ({
  useQueryClient: jest.fn(() => ({})),
}));

jest.mock('../../hooks/use_agent_builder_service', () => ({
  useAgentBuilderServices: jest.fn(() => ({
    conversationsService: {},
    panelChat: mockPanelChat,
  })),
}));

jest.mock('../../hooks/use_kibana', () => ({
  useKibana: jest.fn(() => ({
    services: { analytics: { reportEvent: jest.fn() } },
  })),
}));

jest.mock('../../hooks/use_navigation', () => ({
  useNavigation: jest.fn(() => ({
    navigateToAgentBuilderUrl: jest.fn(),
  })),
}));

jest.mock('./use_conversation_actions', () => ({
  useConversationActions: jest.fn(() => ({})),
}));

jest.mock('./conversation_change_notifier', () => ({
  ConversationChangeNotifier: () => null,
}));

const createMockAttachment = (): ConversationAttachment => ({
  type: 'test.attachment',
  data: { content: 'test' },
});

interface ContextCapture {
  attachments: ConversationAttachment[] | undefined;
  upsertAttachments: ((a: ConversationAttachment[]) => void) | undefined;
  removeAttachments?: (a: readonly ConversationAttachment[]) => void;
}

const ContextReader: React.FC<{ capture: ContextCapture }> = ({ capture }) => {
  const ctx = useConversationContext();
  capture.attachments = ctx.attachments;
  capture.upsertAttachments = ctx.upsertAttachments;
  capture.removeAttachments = ctx.removeAttachments;
  return null;
};

describe('RoutedConversationsProvider — attachment lifecycle', () => {
  beforeEach(() => {
    mockUseParams.mockReturnValue({ conversationId: 'conv-1', agentId: 'agent-1' });
    mockUseLocation.mockReturnValue({ state: {} });
  });

  it('preserves attachments set after initial mount (skip-on-mount guard)', async () => {
    // The conversationId effect must NOT fire on initial mount to avoid racing with child
    // effects (e.g. stale-attachments restoration in conversation.tsx) that populate
    // attachments during the same render cycle.
    const capture: ContextCapture = { attachments: undefined, upsertAttachments: undefined };

    render(
      <RoutedConversationsProvider>
        <ContextReader capture={capture} />
      </RoutedConversationsProvider>
    );

    await act(async () => {});

    // Simulate a child effect populating attachments on mount
    act(() => {
      capture.upsertAttachments?.([createMockAttachment()]);
    });

    expect(capture.attachments).toHaveLength(1);
  });

  it('clears attachments when navigating to a different conversation', async () => {
    const capture: ContextCapture = { attachments: undefined, upsertAttachments: undefined };

    const { rerender } = render(
      <RoutedConversationsProvider>
        <ContextReader capture={capture} />
      </RoutedConversationsProvider>
    );

    await act(async () => {});

    act(() => {
      capture.upsertAttachments?.([createMockAttachment()]);
    });

    expect(capture.attachments).toHaveLength(1);

    // Simulate navigation to a different conversation
    mockUseParams.mockReturnValue({ conversationId: 'conv-2', agentId: 'agent-1' });
    rerender(
      <RoutedConversationsProvider>
        <ContextReader capture={capture} />
      </RoutedConversationsProvider>
    );

    // Staged attachments from conv-1 must not leak into conv-2
    expect(capture.attachments).toBeUndefined();
  });

  it('restores attachments from location state on the cancel bounce to a new conversation', async () => {
    // Cancelling an in-progress first message of a brand-new conversation bounces the URL
    // back to `/new` with the sent attachments carried in location state. The provider never
    // remounts (both routes share one Route element), so the conversationId effect must
    // re-seed from location state rather than clear — otherwise the thumbnail pill row is lost.
    const capture: ContextCapture = { attachments: undefined, upsertAttachments: undefined };

    mockUseParams.mockReturnValue({ conversationId: 'conv-1', agentId: 'agent-1' });
    const { rerender } = render(
      <RoutedConversationsProvider>
        <ContextReader capture={capture} />
      </RoutedConversationsProvider>
    );

    await act(async () => {});

    // Bounce to a new conversation with restored attachments in location state
    const restored = [createMockAttachment()];
    mockUseParams.mockReturnValue({ conversationId: 'new', agentId: 'agent-1' });
    mockUseLocation.mockReturnValue({ state: { attachments: restored } });
    rerender(
      <RoutedConversationsProvider>
        <ContextReader capture={capture} />
      </RoutedConversationsProvider>
    );

    expect(capture.attachments).toEqual(restored);
  });
});

describe('RoutedConversationsProvider with panel configuration', () => {
  beforeEach(() => {
    const panel = new BehaviorSubject<string | null>(null);
    mockPanelChat = new PanelChat(
      { currentAppId$: of('discover'), navigateToApp: jest.fn() },
      {
        open: (id) => panel.next(id),
        close: () => panel.next(null),
        currentAppId$: panel,
        getCurrentAppId: () => panel.value,
        isOpen: () => panel.value !== null,
        isOpen$: of(true),
        canDock: () => false,
        canDock$: of(false),
        dock: jest.fn(),
        promote: jest.fn(),
      }
    );
    mockUseParams.mockReturnValue({ conversationId: 'new', agentId: 'agent-1' });
    mockUseLocation.mockReturnValue({ state: {} });
  });

  afterEach(() => {
    mockPanelChat?.stop();
    mockPanelChat = undefined;
    localStorage.clear();
  });

  it('retains page context through the first send and removes only the submitted attachments', () => {
    const sent = createMockAttachment();
    const added = createMockAttachment();
    const onSubmit = jest.fn();
    mockPanelChat?.open({
      sessionTag: 'discover',
      initialMessage: 'Draft',
      attachments: [sent],
      greetingMessage: 'Welcome',
      conversationStarters: [{ label: 'Explore' }],
      onSubmit,
    });
    const { result, rerender } = renderHook(useConversationContext, {
      wrapper: RoutedConversationsProvider,
    });
    expect(result.current).toMatchObject({
      isEmbeddedContext: false,
      isSecondary: true,
      sessionTag: 'discover',
      agentId: 'agent-1',
      initialMessage: 'Draft',
      autoSendInitialMessage: false,
      greetingMessage: 'Welcome',
      conversationStarters: [{ label: 'Explore' }],
      onSubmit,
    });
    act(() => {
      result.current.resetInitialMessage?.();
      result.current.upsertAttachments?.([added]);
    });
    mockUseParams.mockReturnValue({ conversationId: 'saved', agentId: 'agent-1' });
    rerender();
    act(() => result.current.removeAttachments?.([sent]));
    expect(result.current.sessionTag).toBe('discover');
    expect(result.current.initialMessage).toBeUndefined();
    expect(result.current.attachments).toEqual([added]);
    expect(mockPanelChat?.config?.attachments).toEqual([added]);
    act(() => mockPanelChat?.clearPage());
    expect(result.current.conversationStarters).toBeUndefined();
    expect(result.current.attachments).toEqual([added]);
  });

  it('keeps the URL authoritative and restores the draft on a cancelled send', () => {
    mockPanelChat?.open({
      newConversation: true,
      autoSendInitialMessage: true,
      initialMessage: 'Send',
    });
    const { result, rerender } = renderHook(useConversationContext, {
      wrapper: RoutedConversationsProvider,
    });
    expect(result.current.autoSendInitialMessage).toBe(true);
    act(() => result.current.resetInitialMessage?.());
    mockUseParams.mockReturnValue({ conversationId: 'saved', agentId: 'agent-1' });
    rerender();
    expect(result.current.conversationId).toBe('saved');
    const attachments = [createMockAttachment()];
    mockUseParams.mockReturnValue({ conversationId: 'new', agentId: 'agent-1' });
    mockUseLocation.mockReturnValue({
      state: { initialMessage: 'Retry', autoSendInitialMessage: false, attachments },
    });
    rerender();
    expect(result.current).toMatchObject({
      initialMessage: 'Retry',
      autoSendInitialMessage: false,
      attachments,
    });
  });
});

describe('RoutedConversationsProvider - removeAttachments', () => {
  beforeEach(() => {
    mockUseParams.mockReturnValue({ conversationId: 'conv-1', agentId: 'agent-1' });
    mockUseLocation.mockReturnValue({ state: {} });
  });

  it('removes the sent attachments and keeps the ones added after the send', async () => {
    const capture: ContextCapture = { attachments: undefined, upsertAttachments: undefined };
    render(
      <RoutedConversationsProvider>
        <ContextReader capture={capture} />
      </RoutedConversationsProvider>
    );
    await act(async () => {});
    const sentWithoutId = createMockAttachment();
    const sentWithId: ConversationAttachment = { id: 'a-1', type: 'text', data: {} };
    act(() => capture.upsertAttachments?.([sentWithoutId, sentWithId]));
    const sent = capture.attachments ?? [];
    const addedLater = createMockAttachment();
    act(() => capture.upsertAttachments?.([addedLater]));

    act(() => capture.removeAttachments?.([...sent, { id: 'a-1', type: 'text', data: {} }]));

    expect(capture.attachments).toEqual([addedLater]);
    expect(capture.attachments?.[0]).toBe(addedLater);
  });
});
