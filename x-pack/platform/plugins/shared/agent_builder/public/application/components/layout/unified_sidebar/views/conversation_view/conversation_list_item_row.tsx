/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';

import {
  EuiButtonIcon,
  EuiContextMenuItem,
  EuiContextMenuPanel,
  EuiFlexGroup,
  EuiFlexItem,
  EuiHorizontalRule,
  EuiIcon,
  EuiLoadingSpinner,
  EuiPopover,
  EuiTextTruncate,
  EuiToolTip,
  useEuiTheme,
  type UseEuiTheme,
} from '@elastic/eui';
import { css } from '@emotion/react';
import { i18n } from '@kbn/i18n';
import { getEbtProps } from '@kbn/ebt-click';
import type { ConversationDisplayStatus } from '@kbn/agent-builder-common';
import { AGENT_BUILDER_UI_EBT, DEFAULT_CONVERSATION_TITLE } from '@kbn/agent-builder-common';

import type { ConversationPermissions } from '../../../../../../../common/http_api/conversations';
import { appPaths } from '../../../../../utils/app_paths';
import { useConversationListMutations } from '../../../../../hooks/use_conversation_list_mutations';
import { useToasts } from '../../../../../hooks/use_toasts';
import {
  createActiveConversationListItemStyles,
  createConversationListItemStyles,
  createStatusLinkStyles,
} from '../../../../conversations/conversation_list_item_styles';
import { BaseDeleteConversationModal } from '../../../../conversations/delete_conversation_modal';
import { BaseRenameConversationModal } from '../../../../conversations/rename_conversation_modal';
import { ConversationStatusIndicator } from './conversation_status_indicator';

const ACTIONS_CLASS = 'agentBuilderSidebarConversationListRowActions';

const labels = {
  rename: i18n.translate('xpack.agentBuilder.sidebar.conversationList.rename', {
    defaultMessage: 'Rename',
  }),
  delete: i18n.translate('xpack.agentBuilder.sidebar.conversationList.delete', {
    defaultMessage: 'Delete',
  }),
  markAsRead: i18n.translate('xpack.agentBuilder.sidebar.conversationList.markAsRead', {
    defaultMessage: 'Mark as read',
  }),
  markAsUnread: i18n.translate('xpack.agentBuilder.sidebar.conversationList.markAsUnread', {
    defaultMessage: 'Mark as unread',
  }),
  pin: i18n.translate('xpack.agentBuilder.sidebar.conversationList.pin', {
    defaultMessage: 'Pin',
  }),
  unpin: i18n.translate('xpack.agentBuilder.sidebar.conversationList.unpin', {
    defaultMessage: 'Unpin',
  }),
  openMenu: i18n.translate('xpack.agentBuilder.sidebar.conversationList.openMenu', {
    defaultMessage: 'Open conversation menu',
  }),
  actionsMenu: i18n.translate('xpack.agentBuilder.sidebar.conversationList.actionsMenu', {
    defaultMessage: 'Conversation actions',
  }),
  deleteError: i18n.translate('xpack.agentBuilder.sidebar.conversationList.deleteError', {
    defaultMessage: 'Failed to delete conversation',
  }),
  newChat: i18n.translate('xpack.agentBuilder.sidebar.conversationList.newChat', {
    defaultMessage: 'New chat',
  }),
  newThread: i18n.translate('xpack.agentBuilder.sidebar.conversationList.newThread', {
    defaultMessage: 'New thread',
  }),
  expandThreads: i18n.translate('xpack.agentBuilder.sidebar.conversationList.expandThreads', {
    defaultMessage: 'Expand threads',
  }),
  collapseThreads: i18n.translate('xpack.agentBuilder.sidebar.conversationList.collapseThreads', {
    defaultMessage: 'Collapse threads',
  }),
};

const threadItemWrapperStyles =
  (isLastThread: boolean) =>
  ({ euiTheme }: UseEuiTheme) =>
    css`
      position: relative;
      padding-inline-start: ${euiTheme.size.l};

      &::before {
        content: '';
        position: absolute;
        inset-inline-start: ${euiTheme.size.m};
        top: -${euiTheme.size.xs};
        bottom: ${isLastThread ? '50%' : '0'};
        inline-size: 1px;
        background-color: ${euiTheme.colors.borderBaseSubdued};
        pointer-events: none;
      }

      &::after {
        content: '';
        position: absolute;
        inset-inline-start: ${euiTheme.size.m};
        top: 50%;
        inline-size: ${euiTheme.size.xs};
        block-size: 1px;
        background-color: ${euiTheme.colors.borderBaseSubdued};
        pointer-events: none;
      }
    `;

export interface ConversationListItemRowProps {
  agentId: string;
  conversationId: string;
  title: string;
  isActive: boolean;
  routeConversationId: string | undefined;
  showActionsMenu?: boolean;
  onItemClick?: () => void;
  status?: ConversationDisplayStatus;
  read?: boolean;
  isPinned?: boolean;
  permissions: ConversationPermissions;
  isThread?: boolean;
  isLastThread?: boolean;
  isThreadsExpanded?: boolean;
  onToggleThreads?: () => void;
}

export const ConversationListItemRow: React.FC<ConversationListItemRowProps> = ({
  agentId,
  conversationId,
  title,
  isActive,
  routeConversationId,
  showActionsMenu = true,
  onItemClick,
  status,
  read,
  isPinned = false,
  permissions,
  isThread = false,
  isLastThread = false,
  isThreadsExpanded = false,
  onToggleThreads,
}) => {
  const canRename = permissions.rename;
  const canDelete = !isThread && permissions.delete;
  const { euiTheme } = useEuiTheme();
  const [isPopoverOpen, setIsPopoverOpen] = useState(false);
  const [isRenameModalOpen, setIsRenameModalOpen] = useState(false);
  const [isDeleteModalOpen, setIsDeleteModalOpen] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);

  const {
    deleteConversation,
    renameConversation,
    markAsRead,
    markAsUnread,
    markAsPinned,
    markAsUnpinned,
  } = useConversationListMutations({ routeConversationId, agentId });
  const { addErrorToast } = useToasts();

  const closePopover = useCallback(() => setIsPopoverOpen(false), []);
  const togglePopover = useCallback(() => setIsPopoverOpen((open) => !open), []);

  const handleDelete = useCallback(
    async (convId: string) => {
      setIsDeleteModalOpen(false);
      setIsDeleting(true);
      try {
        await deleteConversation(convId);
      } catch (e) {
        addErrorToast({
          title: labels.deleteError,
          text: e instanceof Error ? e.message : undefined,
        });
        setIsDeleting(false);
      }
    },
    [deleteConversation, addErrorToast]
  );

  const baseLinkStyles = createConversationListItemStyles(euiTheme);
  const activeLinkStyles = createActiveConversationListItemStyles(euiTheme);
  const statusLinkStyles = createStatusLinkStyles(status, euiTheme);

  const linkStyles = css([
    isActive ? activeLinkStyles : baseLinkStyles,
    statusLinkStyles,
    css`
      flex: 1 1 0;
      min-width: 0;
      width: auto;
      display: block;
      padding: ${euiTheme.size.xs} ${euiTheme.size.xs} ${euiTheme.size.xs} ${euiTheme.size.xxs};
    `,
  ]);

  const iconSlotStyles = css`
    width: ${euiTheme.size.l};
    height: ${euiTheme.size.l};
    flex-shrink: 0;
    display: flex;
    align-items: center;
    justify-content: center;
  `;

  const rowStyles = useMemo(() => {
    const bg = euiTheme.colors.backgroundLightPrimary;
    return css`
      display: flex;
      align-items: center;
      gap: ${euiTheme.size.xxs};
      border-radius: ${euiTheme.border.radius.control};
      padding-inline-end: ${euiTheme.size.xxs};

      &:hover,
      &:focus-within {
        background-color: ${bg};
      }

      ${
        (isActive || isPopoverOpen) &&
        css`
          background-color: ${bg};
        `
      }

      .${ACTIONS_CLASS} {
        opacity: ${isPopoverOpen ? 1 : 0};
        transition: opacity 150ms ease;
      }

      &:hover .${ACTIONS_CLASS}, &:focus-within .${ACTIONS_CLASS} {
        opacity: 1;
      }
    `;
  }, [euiTheme, isActive, isPopoverOpen]);

  const isUnread = read === false;

  const menuSeparatorStyles = useMemo(
    () => css`
      margin-inline: ${euiTheme.size.s};
      inline-size: auto;
    `,
    [euiTheme.size.s]
  );

  const menuItems = useMemo(
    () => [
      ...(!isThread
        ? [
            <EuiContextMenuItem
              key="pin"
              icon="pin"
              onClick={() => {
                closePopover();
                if (isPinned) {
                  markAsUnpinned(conversationId);
                } else {
                  markAsPinned(conversationId);
                }
              }}
              {...getEbtProps({
                element: AGENT_BUILDER_UI_EBT.element.sidebar,
                action: isPinned
                  ? AGENT_BUILDER_UI_EBT.action.conversationList.UNPIN_CONVERSATION
                  : AGENT_BUILDER_UI_EBT.action.conversationList.PIN_CONVERSATION,
              })}
            >
              {isPinned ? labels.unpin : labels.pin}
            </EuiContextMenuItem>,
          ]
        : []),
      ...(canRename
        ? [
            <EuiContextMenuItem
              key="rename"
              icon="pencil"
              data-test-subj={`agentBuilderSidebarConversationRename-${conversationId}`}
              onClick={() => {
                closePopover();
                setIsRenameModalOpen(true);
              }}
              {...getEbtProps({
                element: AGENT_BUILDER_UI_EBT.element.sidebar,
                action: AGENT_BUILDER_UI_EBT.action.conversationList.RENAME_CONVERSATION,
              })}
            >
              {labels.rename}
            </EuiContextMenuItem>,
          ]
        : []),
      <EuiContextMenuItem
        key="read-status"
        icon={isUnread ? 'eye' : 'eyeSlash'}
        onClick={() => {
          closePopover();
          if (isUnread) {
            markAsRead(conversationId);
          } else {
            markAsUnread(conversationId);
          }
        }}
        {...getEbtProps({
          element: AGENT_BUILDER_UI_EBT.element.sidebar,
          action: isUnread
            ? AGENT_BUILDER_UI_EBT.action.conversationList.MARK_AS_READ
            : AGENT_BUILDER_UI_EBT.action.conversationList.MARK_AS_UNREAD,
        })}
      >
        {isUnread ? labels.markAsRead : labels.markAsUnread}
      </EuiContextMenuItem>,
      ...(canDelete
        ? [
            <EuiHorizontalRule key="delete-separator" margin="xs" css={menuSeparatorStyles} />,
            <EuiContextMenuItem
              key="delete"
              icon={<EuiIcon type="trash" color="danger" aria-hidden={true} />}
              data-test-subj={`agentBuilderSidebarConversationDelete-${conversationId}`}
              css={css`
                color: ${euiTheme.colors.danger};
              `}
              onClick={() => {
                closePopover();
                setIsDeleteModalOpen(true);
              }}
              {...getEbtProps({
                element: AGENT_BUILDER_UI_EBT.element.sidebar,
                action: AGENT_BUILDER_UI_EBT.action.conversationList.DELETE_CONVERSATION,
              })}
            >
              {labels.delete}
            </EuiContextMenuItem>,
          ]
        : []),
    ],
    [
      canDelete,
      canRename,
      closePopover,
      conversationId,
      euiTheme.colors.danger,
      isPinned,
      isThread,
      menuSeparatorStyles,
      isUnread,
      markAsPinned,
      markAsRead,
      markAsUnpinned,
      markAsUnread,
    ]
  );

  const menuButton = (
    <EuiToolTip content={labels.openMenu} disableScreenReaderOutput>
      <EuiButtonIcon
        iconType="ellipsis"
        display="empty"
        size="xs"
        aria-label={labels.openMenu}
        aria-expanded={isPopoverOpen}
        onClick={(e: React.MouseEvent) => {
          e.preventDefault();
          e.stopPropagation();
          togglePopover();
        }}
        data-test-subj={`agentBuilderSidebarConversationMenu-${conversationId}`}
        {...getEbtProps({
          element: AGENT_BUILDER_UI_EBT.element.sidebar,
          action: AGENT_BUILDER_UI_EBT.action.conversationList.OPEN_CONVERSATION_MENU,
        })}
      />
    </EuiToolTip>
  );

  const emptyTitleLabel = isThread ? labels.newThread : labels.newChat;
  const displayTitle = !title || title === DEFAULT_CONVERSATION_TITLE ? emptyTitleLabel : title;
  const toggleThreadsLabel = isThreadsExpanded ? labels.collapseThreads : labels.expandThreads;

  const rowContent = (
    <EuiFlexGroup
      gutterSize="none"
      responsive={false}
      alignItems="center"
      css={rowStyles}
      style={isDeleting ? { opacity: 0.4, pointerEvents: 'none' } : undefined}
      data-test-subj={`agentBuilderSidebarConversationRow-${conversationId}`}
    >
      <EuiFlexItem
        grow
        css={css`
          min-width: 0;
        `}
      >
        <Link
          to={appPaths.agent.conversations.byId({ agentId, conversationId })}
          css={linkStyles}
          data-test-subj={`agentBuilderSidebarConversation-${conversationId}`}
          onClick={() => {
            onItemClick?.();
          }}
          {...getEbtProps({
            element: AGENT_BUILDER_UI_EBT.element.sidebar,
            action: AGENT_BUILDER_UI_EBT.action.conversationList.CONVERSATION_RESUME,
          })}
        >
          <EuiFlexGroup gutterSize="xs" alignItems="center" responsive={false}>
            <EuiFlexItem grow={false} css={iconSlotStyles}>
              {status !== undefined && <ConversationStatusIndicator status={status} />}
            </EuiFlexItem>
            <EuiFlexItem
              css={css`
                min-width: 0;
              `}
            >
              <EuiTextTruncate text={displayTitle} />
            </EuiFlexItem>
          </EuiFlexGroup>
        </Link>
      </EuiFlexItem>

      {isDeleting ? (
        <EuiFlexItem grow={false}>
          <div css={iconSlotStyles}>
            <EuiLoadingSpinner size="s" />
          </div>
        </EuiFlexItem>
      ) : (
        <>
          {onToggleThreads && (
            <EuiFlexItem grow={false}>
              <div css={iconSlotStyles}>
                <EuiToolTip content={toggleThreadsLabel} disableScreenReaderOutput>
                  <EuiButtonIcon
                    iconType={isThreadsExpanded ? 'chevronSingleDown' : 'chevronSingleRight'}
                    color={isActive || isPopoverOpen ? 'primary' : 'text'}
                    display="empty"
                    size="xs"
                    aria-label={toggleThreadsLabel}
                    aria-expanded={isThreadsExpanded}
                    onClick={(event: React.MouseEvent) => {
                      event.preventDefault();
                      event.stopPropagation();
                      onToggleThreads();
                    }}
                    data-test-subj={`agentBuilderSidebarConversationToggleThreads-${conversationId}`}
                  />
                </EuiToolTip>
              </div>
            </EuiFlexItem>
          )}
          <EuiFlexItem grow={false}>
            <div css={iconSlotStyles} className={ACTIONS_CLASS}>
              {showActionsMenu && (
                <EuiPopover
                  button={menuButton}
                  isOpen={isPopoverOpen}
                  closePopover={closePopover}
                  panelPaddingSize="none"
                  anchorPosition="downRight"
                  repositionOnScroll
                  aria-label={labels.actionsMenu}
                >
                  <EuiContextMenuPanel items={menuItems} />
                </EuiPopover>
              )}
            </div>
          </EuiFlexItem>
        </>
      )}
    </EuiFlexGroup>
  );

  return (
    <>
      {isThread ? <div css={threadItemWrapperStyles(isLastThread)}>{rowContent}</div> : rowContent}

      {isRenameModalOpen ? (
        <BaseRenameConversationModal
          onClose={() => setIsRenameModalOpen(false)}
          conversationId={conversationId}
          initialTitle={title}
          onRename={renameConversation}
        />
      ) : null}

      {isDeleteModalOpen ? (
        <BaseDeleteConversationModal
          onClose={() => setIsDeleteModalOpen(false)}
          conversationId={conversationId}
          title={title}
          onDelete={handleDelete}
        />
      ) : null}
    </>
  );
};
