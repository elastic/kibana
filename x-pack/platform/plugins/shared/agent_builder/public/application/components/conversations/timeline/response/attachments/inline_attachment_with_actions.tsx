/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useMemo, useState } from 'react';
import { EMPTY, startWith } from 'rxjs';
import useObservable from 'react-use/lib/useObservable';
import type {
  UnknownAttachment,
  ScreenContextAttachmentData,
} from '@kbn/agent-builder-common/attachments';
import type { ActionButton, AttachmentPreviewState } from '@kbn/agent-builder-browser/attachments';
import { EuiSplitPanel } from '@elastic/eui';
import { css } from '@emotion/react';
import type { AttachmentsService } from '../../../../../../services';
import { useConversationContext } from '../../../../../context/conversation/conversation_context';
import { useConversationId } from '../../../../../context/conversation/use_conversation_id';
import { useAgentId } from '../../../../../hooks/use_conversation';
import { useAgentBuilderServices } from '../../../../../hooks/use_agent_builder_service';
import { AttachmentHeader } from './attachment_header';
import { AttachmentCard, ATTACHMENT_INNER_RADIUS } from './attachment_card';
import { TimelineRenderErrorBoundary } from '../../timeline_render_error_boundary';
import { getAttachmentPreviewKey, useCanvasContext } from './canvas_context';

interface InlineAttachmentWithActionsProps {
  attachment: UnknownAttachment;
  attachmentsService: AttachmentsService;
  isSidebar: boolean;
  conversationId: string;
  screenContext?: ScreenContextAttachmentData;
  /**
   * Shared preview state for header actions/badges.
   */
  previewBadgeState?: AttachmentPreviewState;
  readOnly?: boolean;
}

const areInlineAttachmentPropsEqual = (
  prevProps: InlineAttachmentWithActionsProps,
  nextProps: InlineAttachmentWithActionsProps
): boolean =>
  prevProps.attachment.id === nextProps.attachment.id &&
  prevProps.attachment.type === nextProps.attachment.type &&
  prevProps.attachment.hidden === nextProps.attachment.hidden &&
  prevProps.attachment.origin === nextProps.attachment.origin &&
  prevProps.attachmentsService === nextProps.attachmentsService &&
  prevProps.conversationId === nextProps.conversationId &&
  prevProps.isSidebar === nextProps.isSidebar &&
  prevProps.previewBadgeState === nextProps.previewBadgeState &&
  prevProps.readOnly === nextProps.readOnly &&
  prevProps.screenContext === nextProps.screenContext &&
  prevProps.attachment.versionData?.version === nextProps.attachment.versionData?.version &&
  prevProps.attachment.versionData?.versionCount ===
    nextProps.attachment.versionData?.versionCount &&
  // Saving to an existing origin keeps the origin and the version and only moves this timestamp.
  prevProps.attachment.versionData?.originSyncedAt ===
    nextProps.attachment.versionData?.originSyncedAt;

/**
 * Component that renders an inline attachment with its action buttons.
 */
const InlineAttachmentWithActionsComponent: React.FC<InlineAttachmentWithActionsProps> = ({
  attachment,
  attachmentsService,
  isSidebar,
  conversationId,
  screenContext,
  previewBadgeState,
  readOnly = false,
}) => {
  const { openCanvas: openCanvasContext, previewedAttachmentKey } = useCanvasContext();
  const { conversationActions } = useConversationContext();
  const activeConversationId = useConversationId();
  const agentId = useAgentId();
  const { openSidebarConversation: openSidebarConversationInternal } = useAgentBuilderServices();

  const openCanvas = useCallback(() => {
    openCanvasContext(attachment, isSidebar);
  }, [openCanvasContext, attachment, isSidebar]);

  const updateOrigin = useCallback(
    async (origin: string) => {
      const result = await attachmentsService.updateOrigin(conversationId, attachment.id, origin);
      conversationActions.invalidateConversation();
      return result;
    },
    [attachmentsService, conversationId, attachment.id, conversationActions]
  );

  const sidebarConversationId = activeConversationId ?? conversationId;
  const openSidebarConversation = useCallback(() => {
    openSidebarConversationInternal({ conversationId: sidebarConversationId });
  }, [sidebarConversationId, openSidebarConversationInternal]);

  const uiDefinition = attachmentsService.getAttachmentUiDefinition(attachment.type);
  const attachmentPreviewKey = getAttachmentPreviewKey(
    attachment.id,
    attachment.versionData?.version
  );
  const appPreviewState$ = useMemo(
    () =>
      readOnly
        ? EMPTY
        : (uiDefinition?.getPreviewState$?.(attachment) ?? EMPTY).pipe(
            startWith<AttachmentPreviewState>('none')
          ),
    [readOnly, uiDefinition, attachment]
  );
  const appPreviewState = useObservable(appPreviewState$, 'none');
  const [dynamicButtonsState, setDynamicButtonsState] = useState<{
    key: string;
    buttons: ActionButton[];
  }>({ key: attachmentPreviewKey, buttons: [] });

  const registerActionButtons = useCallback(
    (buttons: ActionButton[]) => {
      if (readOnly) {
        return;
      }
      setDynamicButtonsState({ key: attachmentPreviewKey, buttons });
    },
    [attachmentPreviewKey, readOnly]
  );

  const staticActionButtons = useMemo(
    () =>
      readOnly
        ? []
        : (uiDefinition?.getActionButtons?.({
            attachment,
            isSidebar,
            agentId,
            updateOrigin,
            openCanvas,
            openSidebarConversation,
            isCanvas: false,
          }) ?? []),
    [
      readOnly,
      uiDefinition,
      attachment,
      isSidebar,
      agentId,
      updateOrigin,
      openCanvas,
      openSidebarConversation,
    ]
  );

  const inlineActionButtons = useMemo(
    () => [
      ...staticActionButtons,
      ...(dynamicButtonsState.key === attachmentPreviewKey ? dynamicButtonsState.buttons : []),
    ],
    [staticActionButtons, attachmentPreviewKey, dynamicButtonsState]
  );

  const isPreviewingAttachment = previewedAttachmentKey === attachmentPreviewKey;

  const resolvedPreviewBadgeState: AttachmentPreviewState =
    previewBadgeState ?? (isPreviewingAttachment ? 'previewing' : appPreviewState);

  if (!uiDefinition) {
    return null;
  }

  const title = uiDefinition?.getLabel?.(attachment) ?? attachment.type.toUpperCase();
  const header = uiDefinition?.getHeader?.({ attachment });
  const maxWidth = uiDefinition?.getMaxWidth?.(attachment);
  const isHeaderOnly = !uiDefinition.renderInlineContent;

  return (
    <AttachmentCard color={header?.color} maxWidth={maxWidth}>
      <AttachmentHeader
        icon={header?.icon ?? uiDefinition?.getIcon?.()}
        title={title}
        subtitle={header?.subtitle}
        badges={header?.badges}
        color={header?.color}
        actionButtons={readOnly ? [] : inlineActionButtons}
        previewBadgeState={readOnly ? 'none' : resolvedPreviewBadgeState}
        isHeaderOnly={isHeaderOnly}
      />
      {!isHeaderOnly && (
        <EuiSplitPanel.Inner
          grow={false}
          paddingSize="none"
          css={css`
            border-radius: 0 0 ${ATTACHMENT_INNER_RADIUS}px ${ATTACHMENT_INNER_RADIUS}px;
            overflow: hidden;

            /* Nested panels default to EUI medium radius (6px); match the card shell (12px). */
            > .euiPanel {
              border-radius: 0 0 ${ATTACHMENT_INNER_RADIUS}px ${ATTACHMENT_INNER_RADIUS}px;
            }

            /* No header rendered (no action buttons): the content is the top of the card too. */
            &:first-child,
            &:first-child > .euiPanel {
              border-radius: ${ATTACHMENT_INNER_RADIUS}px;
            }
          `}
        >
          <TimelineRenderErrorBoundary key={attachmentPreviewKey}>
            {() =>
              uiDefinition.renderInlineContent?.(
                {
                  attachment,
                  isSidebar,
                  screenContext,
                  openSidebarConversation,
                  conversationId,
                },
                {
                  registerActionButtons,
                }
              )
            }
          </TimelineRenderErrorBoundary>
        </EuiSplitPanel.Inner>
      )}
    </AttachmentCard>
  );
};

export const InlineAttachmentWithActions = React.memo(
  InlineAttachmentWithActionsComponent,
  areInlineAttachmentPropsEqual
);
InlineAttachmentWithActions.displayName = 'InlineAttachmentWithActions';
