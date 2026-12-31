/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useRef } from 'react';
import {
  AppHeader,
  type AppHeaderBadge,
  type AppHeaderFavoriteAction,
  type AppHeaderMenu,
  type AppHeaderTitle,
} from '@kbn/app-header';
import {
  AGENT_BUILDER_EVENT_TYPES,
  AGENT_BUILDER_UI_EBT,
  DEFAULT_CONVERSATION_TITLE,
  isPrivatelySharedConversation,
  isPublicConversation,
  normalizeConversationAccessControl,
} from '@kbn/agent-builder-common';
import { useConversationContext } from '../../../context/conversation/conversation_context';
import {
  useConversation,
  useConversationPermissions,
  useConversationReadOnly,
  useHasPersistedConversation,
} from '../../../hooks/use_conversation';
import { useIsThread, useThreadParent } from '../../../hooks/threads/use_thread';
import { useConversationTemplateDisplay } from '../../../hooks/use_conversation_template_display';
import { useConversationListMutations } from '../../../hooks/use_conversation_list_mutations';
import { useDownloadConversation } from '../../../hooks/use_download_conversation';
import { useKibana } from '../../../hooks/use_kibana';
import { useQueryState } from '../../../hooks/use_query_state';
import { searchParamNames } from '../../../search_param_names';
import { ConversationDetailsFlyout } from '../../../../flyout/conversation_details_flyout';
import { ActivityLogFlyout } from '../activity_log/activity_log_flyout';
import { useActivityLog } from '../activity_log/use_activity_log';
import { DeleteConversationModal } from '../delete_conversation_modal';
import { ConversationShareFlyout } from './conversation_share_button';
import { ConversationMetadataFlyout } from './conversation_metadata_flyout';
import { getConversationVisibilityLabel } from './conversation_visibility';
import { labels } from './conversation_app_header_i18n';
import { useHeaderPanel, type MenuRunParams } from './use_header_panel';

const ebt = (action: string) => ({ action, detail: 'conversation' });

const getUntitledLabel = (isThread: boolean): string =>
  isThread ? labels.newThread : labels.newChat;

// The server saves a new chat as "New conversation", and a new thread with an empty title, until
// the generated title arrives.
const getDisplayTitle = (title: string | undefined, isThread: boolean): string =>
  !title || title === DEFAULT_CONVERSATION_TITLE ? getUntitledLabel(isThread) : title;

export const ConversationAppHeader: React.FC = () => {
  const { conversation, isLoading } = useConversation();
  const hasPersistedConversation = useHasPersistedConversation();
  const { isReadOnly } = useConversationReadOnly();
  const {
    rename: canRename,
    delete: canDelete,
    update_access_control: canUpdateAccessControl,
  } = useConversationPermissions();
  const isThread = useIsThread();
  const threadParent = useThreadParent();
  const { conversationActions } = useConversationContext();
  const templateDisplay = useConversationTemplateDisplay();
  const downloadConversation = useDownloadConversation();
  const { hasActivity } = useActivityLog();
  const [summaryParam, setSummaryParam] = useQueryState<string>(
    searchParamNames.openConversationDetails
  );
  const {
    services: { analytics },
  } = useKibana();

  const { markAsPinned, markAsUnpinned } = useConversationListMutations({
    routeConversationId: conversation?.id,
    agentId: conversation?.agent_id ?? '',
  });

  // Open state for each flyout or modal the header opens. Each has its own, so EUI can stack the
  // flyouts. Menu items vanish once the menu closes, so closing returns focus to the menu.
  const share = useHeaderPanel();
  const chatDetails = useHeaderPanel();
  const activityLog = useHeaderPanel();
  const deleteModal = useHeaderPanel();
  // Summary's open state lives in the URL, so it keeps its own way back to the menu.
  const summaryReturnFocusRef = useRef<() => void>();

  const savedConversation = hasPersistedConversation ? conversation : undefined;

  if (!savedConversation) {
    return (
      <AppHeader
        spacing="compact"
        title={isLoading ? '' : getDisplayTitle(conversation?.title, isThread)}
      />
    );
  }

  const accessControl = normalizeConversationAccessControl(savedConversation.access_control);
  const canShare =
    !isThread && (canUpdateAccessControl || isPrivatelySharedConversation(accessControl));
  const hasTemplate = Boolean(savedConversation.template_id);
  const isSummaryOpen = hasTemplate && summaryParam === 'true';

  const title: AppHeaderTitle = canRename
    ? {
        text: getDisplayTitle(savedConversation.title, isThread),
        ariaLabel: labels.editTitle,
        placeholder: getUntitledLabel(isThread),
        onSave: async (nextTitle) => {
          try {
            await conversationActions.renameConversation(savedConversation.id, nextTitle);
          } catch {
            return labels.renameError;
          }
        },
      }
    : getDisplayTitle(savedConversation.title, isThread);

  const isPinned = Boolean(savedConversation.pinned);
  const { PIN_CONVERSATION, UNPIN_CONVERSATION } = AGENT_BUILDER_UI_EBT.action.conversationList;

  const favorite: AppHeaderFavoriteAction | undefined = isThread
    ? undefined
    : {
        variant: 'pin',
        status: isPinned ? 'favorited' : 'unfavorited',
        onToggle: () => {
          const togglePin = isPinned ? markAsUnpinned : markAsPinned;
          togglePin(savedConversation.id);

          analytics.reportEvent(AGENT_BUILDER_EVENT_TYPES.UiClick, {
            ebt_element: AGENT_BUILDER_UI_EBT.element.pageContent,
            ebt_action: isPinned ? UNPIN_CONVERSATION : PIN_CONVERSATION,
            element_kind: 'button',
          });
        },
      };

  const visibilityBadge: AppHeaderBadge = {
    label: getConversationVisibilityLabel(savedConversation.access_control),
    color: isPublicConversation(savedConversation.access_control) ? 'hollow' : 'default',
    'data-test-subj': 'agentBuilderConversationVisibilityBadge',
  };

  const badges: AppHeaderBadge[] = [
    ...(isThread ? [] : [visibilityBadge]),
    ...(templateDisplay
      ? [
          {
            label: templateDisplay.name,
            color: 'hollow' as const,
            'data-test-subj': 'agentBuilderConversationTemplateBadge',
          },
        ]
      : []),
    ...(isReadOnly
      ? [{ label: labels.readOnly, 'data-test-subj': 'agentBuilderConversationReadOnlyBadge' }]
      : []),
  ];

  const menu: AppHeaderMenu = {
    items: [
      ...(canShare
        ? [
            {
              id: 'share',
              label: labels.share,
              iconType: 'share',
              testId: 'agentBuilderConversationShareButton',
              ebt: ebt(AGENT_BUILDER_UI_EBT.action.conversation.OPEN_SHARE),
              run: share.open,
            },
          ]
        : []),
      ...(isThread
        ? []
        : [
            {
              id: 'chatDetails',
              label: labels.chatDetails,
              iconType: 'info',
              overflow: true as const,
              testId: 'agentBuilderConversationChatDetailsButton',
              ebt: ebt(AGENT_BUILDER_UI_EBT.action.conversation.OPEN_TITLE_MENU),
              run: chatDetails.open,
            },
          ]),
      {
        id: 'activityLog',
        label: labels.activityLog,
        iconType: 'timeline',
        overflow: true,
        disableButton: !hasActivity,
        tooltipContent: hasActivity ? undefined : labels.activityLogNoActivity,
        testId: 'agentBuilderActivityLogMenuItem',
        ebt: ebt(AGENT_BUILDER_UI_EBT.action.conversation.OPEN_ACTIVITY_LOG),
        run: activityLog.open,
      },
      {
        id: 'downloadChat',
        label: labels.downloadChat,
        iconType: 'download',
        overflow: true,
        separator: 'above',
        testId: 'agentBuilderConversationDownloadButton',
        ebt: ebt(AGENT_BUILDER_UI_EBT.action.conversation.DOWNLOAD_CONVERSATION),
        run: downloadConversation,
      },
      ...(!isThread && canDelete
        ? [
            {
              id: 'delete',
              label: labels.delete,
              iconType: 'trash',
              overflow: true as const,
              isDestructive: true,
              separator: 'above' as const,
              testId: 'agentBuilderConversationDeleteButton',
              ebt: ebt(AGENT_BUILDER_UI_EBT.action.conversation.DELETE),
              run: deleteModal.open,
            },
          ]
        : []),
    ],
    // The summary flyout shows what this button opens, so the button steps aside while it is open.
    ...(hasTemplate && !isSummaryOpen
      ? {
          primaryActionItem: {
            id: 'summary',
            label: labels.summary,
            iconType: 'transitionLeftOut',
            testId: 'agentBuilderChatInfoButton',
            run: (params?: MenuRunParams) => {
              summaryReturnFocusRef.current = params?.returnFocus;
              setSummaryParam('true');
            },
          },
        }
      : {}),
  };

  return (
    <>
      <AppHeader
        key={savedConversation.id}
        spacing="compact"
        title={title}
        back={
          threadParent
            ? {
                href: threadParent.href,
                label: threadParent.title,
                onClick: threadParent.onClick,
              }
            : undefined
        }
        favorite={favorite}
        badges={badges}
        menu={menu}
      />
      {share.isOpen && (
        <ConversationShareFlyout
          key={`share-${savedConversation.id}`}
          conversation={savedConversation}
          onClose={share.close}
        />
      )}
      {chatDetails.isOpen && (
        <ConversationMetadataFlyout
          key={`details-${savedConversation.id}`}
          conversation={savedConversation}
          onClose={chatDetails.close}
        />
      )}
      {activityLog.isOpen && <ActivityLogFlyout onClose={activityLog.close} />}
      {isSummaryOpen && (
        <ConversationDetailsFlyout
          onClose={() => {
            setSummaryParam(null);
            summaryReturnFocusRef.current?.();
          }}
        />
      )}
      <DeleteConversationModal isOpen={deleteModal.isOpen} onClose={deleteModal.close} />
    </>
  );
};
