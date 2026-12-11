/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useMemo, useState } from 'react';
import { i18n } from '@kbn/i18n';
import { useQuery } from '@kbn/react-query';
import type { EuiContextMenuPanelItemDescriptor } from '@elastic/eui';
import { useKibana } from '../../common/lib/kibana';
import { useAgentBuilderAvailability } from '../hooks/use_agent_builder_availability';
import { AddToConversationModal } from './add_to_conversation_modal';
import type { ConversationAttachmentDraft } from './drafts';

const ADD_TO_CONVERSATION = i18n.translate('xpack.securitySolution.addToConversation.menuItem', {
  defaultMessage: 'Add to chat',
});

export const ADD_TO_CONVERSATION_ACTION_ID = 'add-to-conversation-action-item';

export interface UseAddToConversationActions {
  onMenuItemClick: () => void;
  getDrafts: () => ConversationAttachmentDraft[];
  titleHint: string;
  onSuccess?: () => void;
  /** Current Agent Builder chat. Offered as "This chat" when templated chats are enabled. */
  onCurrentChat?: () => void;
}

/**
 * Opens the Add to chat chooser. When templated chats are off, calls `onCurrentChat` directly.
 * Does not replace Add to case.
 */
export const useAddToConversationActions = ({
  onMenuItemClick,
  getDrafts,
  titleHint,
  onSuccess,
  onCurrentChat,
}: UseAddToConversationActions) => {
  const { http } = useKibana().services;
  const { isAgentBuilderEnabled } = useAgentBuilderAvailability();
  const [open, setOpen] = useState(false);
  const [drafts, setDrafts] = useState<ConversationAttachmentDraft[]>([]);

  const { data } = useQuery({
    queryKey: ['templated-conversations'],
    enabled: isAgentBuilderEnabled,
    queryFn: async () => {
      const status = await http.get<{ enabled: boolean }>(
        '/internal/agent_builder/templated_conversations'
      );
      return status ?? { enabled: false };
    },
    staleTime: 60_000,
  });

  const openAddToChat = useCallback(() => {
    onMenuItemClick();
    if (data?.enabled === true) {
      const next = getDrafts();
      if (next.length > 0) {
        setDrafts(next);
        setOpen(true);
        return;
      }
    }
    onCurrentChat?.();
  }, [data?.enabled, getDrafts, onCurrentChat, onMenuItemClick]);

  const onClick = openAddToChat;

  const addToConversationActionItems: EuiContextMenuPanelItemDescriptor[] = useMemo(() => {
    if (!isAgentBuilderEnabled || data?.enabled !== true) {
      return [];
    }
    return [
      {
        key: ADD_TO_CONVERSATION_ACTION_ID,
        'data-test-subj': ADD_TO_CONVERSATION_ACTION_ID,
        name: ADD_TO_CONVERSATION,
        onClick,
      },
    ];
  }, [data?.enabled, isAgentBuilderEnabled, onClick]);

  const addToConversationModal =
    open && drafts.length > 0 ? (
      <AddToConversationModal
        drafts={drafts}
        titleHint={titleHint}
        onClose={() => setOpen(false)}
        onSuccess={onSuccess}
        onCurrentChat={onCurrentChat}
      />
    ) : null;

  return { addToConversationActionItems, addToConversationModal, openAddToChat };
};
