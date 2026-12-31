/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useEffect } from 'react';
import { BehaviorSubject } from 'rxjs';
import { act, render, screen, fireEvent } from '@testing-library/react';
import {
  ActionButtonType,
  type AttachmentPreviewState,
  type AttachmentRenderProps,
  type InlineRenderCallbacks,
} from '@kbn/agent-builder-browser/attachments';
import type { UnknownAttachment } from '@kbn/agent-builder-common/attachments';
import type { AttachmentsService } from '../../../../../../services/attachments/attachements_service';
import { InlineAttachmentWithActions } from './inline_attachment_with_actions';

const mockOpenCanvas = jest.fn();
const mockInvalidateConversation = jest.fn();
const mockOpenSidebarConversation = jest.fn();
const mockUseConversationId = jest.fn<string | undefined, []>();

jest.mock('./canvas_context', () => ({
  getAttachmentPreviewKey: (attachmentId: string, version?: number) =>
    `${attachmentId}:${version ?? 'latest'}`,
  useCanvasContext: () => ({
    openCanvas: mockOpenCanvas,
    previewedAttachmentKey: null,
  }),
}));

jest.mock('../../../../../context/conversation/conversation_context', () => ({
  useConversationContext: () => ({
    conversationActions: { invalidateConversation: mockInvalidateConversation },
  }),
}));

jest.mock('../../../../../context/conversation/use_conversation_id', () => ({
  useConversationId: () => mockUseConversationId(),
}));

jest.mock('../../../../../hooks/use_conversation', () => ({
  useAgentId: () => 'agent-1',
}));

jest.mock('../../../../../hooks/use_agent_builder_service', () => ({
  useAgentBuilderServices: () => ({
    openSidebarConversation: mockOpenSidebarConversation,
  }),
}));

const dynamicActionHandler = jest.fn();

const DynamicInlineContent = ({ callbacks }: { callbacks?: InlineRenderCallbacks }) => {
  const { registerActionButtons } = callbacks ?? {};

  useEffect(() => {
    registerActionButtons?.([
      {
        label: 'Dynamic action',
        type: ActionButtonType.PRIMARY,
        handler: dynamicActionHandler,
      },
    ]);
  }, [registerActionButtons]);

  return <div>Inline content</div>;
};

const mockRenderInlineContent = jest.fn(() => <div data-test-subj="inline-attachment-content" />);
const mockAttachmentsService = {
  getAttachmentUiDefinition: jest.fn(() => ({
    getLabel: () => 'Test attachment',
    renderInlineContent: mockRenderInlineContent,
  })),
  updateOrigin: jest.fn(),
} as Pick<AttachmentsService, 'getAttachmentUiDefinition' | 'updateOrigin'> as AttachmentsService;

const createAttachment = (versionedValue: string, version: number): UnknownAttachment => ({
  id: 'attachment-1',
  type: 'test-attachment',
  versionData: {
    version,
    versionCount: 1,
    createdAt: new Date().toISOString(),
  },
  data: {
    value: versionedValue,
  },
});

describe('InlineAttachmentWithActions', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockUseConversationId.mockReturnValue(undefined);
  });

  it('shows a fallback instead of crashing when renderInlineContent throws', () => {
    jest.spyOn(console, 'error').mockImplementation(() => {});

    const attachment: UnknownAttachment = { id: 'attachment-1', type: 'test', data: {} };
    const attachmentsService = {
      getAttachmentUiDefinition: jest.fn().mockReturnValue({
        getLabel: () => 'Test attachment',
        renderInlineContent: () => {
          throw new Error('boom');
        },
      }),
      updateOrigin: jest.fn(),
    };

    render(
      <InlineAttachmentWithActions
        attachment={attachment}
        attachmentsService={attachmentsService as unknown as AttachmentsService}
        conversationId="conversation-1"
        isSidebar={false}
      />
    );

    expect(screen.getByText("Couldn't render this attachment")).not.toBeNull();
  });

  describe('header icon', () => {
    const renderWithDefinition = (definition: Record<string, unknown>) => {
      const attachmentsService = {
        getAttachmentUiDefinition: jest.fn().mockReturnValue({
          getLabel: () => 'Test attachment',
          renderInlineContent: mockRenderInlineContent,
          getActionButtons: () => [
            { label: 'Open', type: ActionButtonType.PRIMARY, handler: jest.fn() },
          ],
          ...definition,
        }),
        updateOrigin: jest.fn(),
      };

      return render(
        <InlineAttachmentWithActions
          attachment={{ id: 'attachment-1', type: 'test', data: {} }}
          attachmentsService={attachmentsService as unknown as AttachmentsService}
          conversationId="conversation-1"
          isSidebar={false}
        />
      );
    };

    it('falls back to the attachment type icon when getHeader sets none', () => {
      const { container } = renderWithDefinition({ getIcon: () => 'document' });

      expect(container.querySelector('[data-euiicon-type="document"]')).not.toBeNull();
    });

    it('prefers the icon from getHeader', () => {
      const { container } = renderWithDefinition({
        getIcon: () => 'document',
        getHeader: () => ({ icon: 'code' }),
      });

      expect(container.querySelector('[data-euiicon-type="code"]')).not.toBeNull();
      expect(container.querySelector('[data-euiicon-type="document"]')).toBeNull();
    });
  });

  it('renders action buttons registered by inline content', async () => {
    const attachment: UnknownAttachment = { id: 'attachment-1', type: 'test', data: {} };
    const attachmentsService = {
      getAttachmentUiDefinition: jest.fn().mockReturnValue({
        getLabel: () => 'Test attachment',
        renderInlineContent: (
          _props: AttachmentRenderProps<UnknownAttachment>,
          callbacks?: InlineRenderCallbacks
        ) => <DynamicInlineContent callbacks={callbacks} />,
        getActionButtons: () => [
          {
            label: 'Static action',
            type: ActionButtonType.SECONDARY,
            handler: jest.fn(),
          },
        ],
      }),
      updateOrigin: jest.fn(),
    };

    render(
      <InlineAttachmentWithActions
        attachment={attachment}
        attachmentsService={attachmentsService as unknown as AttachmentsService}
        conversationId="conversation-1"
        isSidebar={false}
      />
    );

    expect(screen.getByText('Inline content')).not.toBeNull();
    expect(await screen.findByRole('button', { name: 'Dynamic action' })).not.toBeNull();

    fireEvent.click(screen.getByTestId('agentBuilderAttachmentMoreActions'));
    expect(await screen.findByText('Static action')).not.toBeNull();
  });

  describe('openSidebarConversation prop forwarded to inline content and action buttons', () => {
    // Two fake triggers — one rendered by `renderInlineContent`, one by `getActionButtons` —
    // each wired to its own `openSidebarConversation`. Clicking either stands in for any real
    // attachment control that wants to open the sidebar.
    const INLINE_TRIGGER = 'fake-inline-trigger';
    const ACTION_TRIGGER = 'fake-action-trigger';

    const renderWithFakeContent = ({
      isSidebar,
      conversationId = 'conversation-1',
      readOnly = false,
    }: {
      isSidebar: boolean;
      conversationId?: string;
      readOnly?: boolean;
    }) => {
      const attachment: UnknownAttachment = { id: 'attachment-1', type: 'test', data: {} };
      const attachmentsService = {
        getAttachmentUiDefinition: jest.fn().mockReturnValue({
          getLabel: () => 'Test attachment',
          renderInlineContent: (props: AttachmentRenderProps<UnknownAttachment>) => (
            <button type="button" onClick={props.openSidebarConversation}>
              {INLINE_TRIGGER}
            </button>
          ),
          getActionButtons: ({
            openSidebarConversation,
          }: {
            openSidebarConversation?: () => void;
          }) =>
            openSidebarConversation
              ? [
                  {
                    label: ACTION_TRIGGER,
                    type: ActionButtonType.SECONDARY,
                    handler: openSidebarConversation,
                  },
                ]
              : [],
        }),
        updateOrigin: jest.fn(),
      };

      render(
        <InlineAttachmentWithActions
          attachment={attachment}
          attachmentsService={attachmentsService as unknown as AttachmentsService}
          conversationId={conversationId}
          isSidebar={isSidebar}
          readOnly={readOnly}
        />
      );
    };

    it('invokes openSidebarConversationInternal when triggered from inline content', () => {
      renderWithFakeContent({ isSidebar: false });

      fireEvent.click(screen.getByRole('button', { name: INLINE_TRIGGER }));

      expect(mockOpenSidebarConversation).toHaveBeenCalledTimes(1);
      expect(mockOpenSidebarConversation).toHaveBeenCalledWith({
        conversationId: 'conversation-1',
      });
    });

    it('invokes openSidebarConversationInternal when triggered from an action button', () => {
      renderWithFakeContent({ isSidebar: false });

      fireEvent.click(screen.getByRole('button', { name: ACTION_TRIGGER }));

      expect(mockOpenSidebarConversation).toHaveBeenCalledTimes(1);
      expect(mockOpenSidebarConversation).toHaveBeenCalledWith({
        conversationId: 'conversation-1',
      });
    });

    it('invokes openSidebarConversationInternal when triggered from inline content inside the sidebar', () => {
      renderWithFakeContent({ isSidebar: true });

      fireEvent.click(screen.getByRole('button', { name: INLINE_TRIGGER }));

      expect(mockOpenSidebarConversation).toHaveBeenCalledTimes(1);
      expect(mockOpenSidebarConversation).toHaveBeenCalledWith({
        conversationId: 'conversation-1',
      });
    });

    it('invokes openSidebarConversationInternal when triggered from an action button inside the sidebar', () => {
      renderWithFakeContent({ isSidebar: true });

      fireEvent.click(screen.getByRole('button', { name: ACTION_TRIGGER }));

      expect(mockOpenSidebarConversation).toHaveBeenCalledTimes(1);
      expect(mockOpenSidebarConversation).toHaveBeenCalledWith({
        conversationId: 'conversation-1',
      });
    });

    it('uses the active conversationId instead of the attachment conversationId when viewing a parent attachment in a thread', () => {
      mockUseConversationId.mockReturnValue('thread-1');
      renderWithFakeContent({ isSidebar: false, conversationId: 'parent-1', readOnly: true });

      fireEvent.click(screen.getByRole('button', { name: INLINE_TRIGGER }));

      expect(mockOpenSidebarConversation).toHaveBeenCalledTimes(1);
      expect(mockOpenSidebarConversation).toHaveBeenCalledWith({
        conversationId: 'thread-1',
      });
    });
  });

  it('does not rerender attachment content for equivalent attachment identity props', () => {
    const { rerender } = render(
      <InlineAttachmentWithActions
        attachment={createAttachment('first', 1)}
        attachmentsService={mockAttachmentsService}
        conversationId="conversation-1"
        isSidebar={false}
      />
    );

    expect(screen.getByTestId('inline-attachment-content')).toBeInTheDocument();
    expect(mockRenderInlineContent).toHaveBeenCalledTimes(1);

    rerender(
      <InlineAttachmentWithActions
        attachment={createAttachment('first', 1)}
        attachmentsService={mockAttachmentsService}
        conversationId="conversation-1"
        isSidebar={false}
      />
    );

    expect(mockRenderInlineContent).toHaveBeenCalledTimes(1);
  });

  it('rerenders attachment content when the attachment version changes', () => {
    const { rerender } = render(
      <InlineAttachmentWithActions
        attachment={createAttachment('first', 1)}
        attachmentsService={mockAttachmentsService}
        conversationId="conversation-1"
        isSidebar={false}
      />
    );

    expect(mockRenderInlineContent).toHaveBeenCalledTimes(1);

    rerender(
      <InlineAttachmentWithActions
        attachment={createAttachment('second', 2)}
        attachmentsService={mockAttachmentsService}
        conversationId="conversation-1"
        isSidebar={false}
      />
    );

    expect(mockRenderInlineContent).toHaveBeenCalledTimes(2);
  });

  it('rerenders attachment content when only the origin sync time changes', () => {
    const savedAttachment = (originSyncedAt: string): UnknownAttachment => ({
      ...createAttachment('first', 1),
      origin: 'skill-1',
      versionData: {
        version: 1,
        versionCount: 1,
        createdAt: '2026-12-01T09:00:00.000Z',
        originSyncedAt,
      },
    });
    const { rerender } = render(
      <InlineAttachmentWithActions
        attachment={savedAttachment('2026-12-01T10:00:00.000Z')}
        attachmentsService={mockAttachmentsService}
        conversationId="conversation-1"
        isSidebar={false}
      />
    );

    expect(mockRenderInlineContent).toHaveBeenCalledTimes(1);

    rerender(
      <InlineAttachmentWithActions
        attachment={savedAttachment('2026-12-01T10:05:00.000Z')}
        attachmentsService={mockAttachmentsService}
        conversationId="conversation-1"
        isSidebar={false}
      />
    );

    expect(mockRenderInlineContent).toHaveBeenCalledTimes(2);
  });

  it('shows the previewing badge from getPreviewState$', () => {
    const previewState$ = new BehaviorSubject<AttachmentPreviewState>('previewing');
    const attachmentsService = {
      getAttachmentUiDefinition: jest.fn().mockReturnValue({
        getLabel: () => 'Test attachment',
        renderInlineContent: () => <div>Inline content</div>,
        getActionButtons: () => [
          { label: 'Preview', type: ActionButtonType.SECONDARY, handler: jest.fn() },
        ],
        getPreviewState$: () => previewState$,
      }),
      updateOrigin: jest.fn(),
    };

    render(
      <InlineAttachmentWithActions
        attachment={createAttachment('first', 1)}
        attachmentsService={attachmentsService as unknown as AttachmentsService}
        conversationId="conversation-1"
        isSidebar={false}
      />
    );

    expect(screen.getByText("You're previewing this")).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Preview' })).not.toBeInTheDocument();

    act(() => previewState$.next('none'));

    expect(screen.queryByText("You're previewing this")).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Preview' })).toBeInTheDocument();
  });

  it('skips action buttons and preview state subscriptions while keeping inline content in readOnly mode', () => {
    const getActionButtons = jest.fn(() => [
      {
        label: 'Open preview',
        type: ActionButtonType.PRIMARY,
        handler: jest.fn(),
      },
    ]);
    const getPreviewState$ = jest.fn(
      () => new BehaviorSubject<AttachmentPreviewState>('previewing')
    );
    const uiDefinitionSpy = jest
      .spyOn(mockAttachmentsService, 'getAttachmentUiDefinition')
      .mockReturnValue({
        getLabel: () => 'Test attachment',
        renderInlineContent: (
          _props: AttachmentRenderProps<UnknownAttachment>,
          callbacks?: InlineRenderCallbacks
        ) => <DynamicInlineContent callbacks={callbacks} />,
        getActionButtons,
        getPreviewState$,
      });

    try {
      render(
        <InlineAttachmentWithActions
          attachment={createAttachment('first', 1)}
          attachmentsService={mockAttachmentsService}
          conversationId="parent-conv-1"
          isSidebar={false}
          previewBadgeState="previewing"
          readOnly
        />
      );

      expect(screen.getByText('Inline content')).toBeInTheDocument();
      expect(getActionButtons).not.toHaveBeenCalled();
      expect(getPreviewState$).not.toHaveBeenCalled();
      expect(screen.queryByRole('button', { name: 'Open preview' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Dynamic action' })).not.toBeInTheDocument();
      expect(screen.queryByText("You're previewing this")).not.toBeInTheDocument();
    } finally {
      uiDefinitionSpy.mockRestore();
    }
  });
});
