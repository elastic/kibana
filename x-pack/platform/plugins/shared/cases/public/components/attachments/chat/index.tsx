/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import {
  ChatAttachmentPayloadSchema,
  type ChatAttachmentMetadata,
} from '../../../../common/types/domain/attachment/chat/v2';
import { CHAT_ATTACHMENT_TYPE } from '../../../../common/constants/attachments';
import {
  defineAttachment,
  type UnifiedReferenceAttachmentViewProps,
} from '../../../client/attachment_framework/types';
import { ChatActivityEvent } from './chat_added_event';
import { ChatAttachmentsTab } from './chat_attachments_tab';
import { isInvestigationChat } from './helpers';
import * as i18n from './translations';

const ChatAddedEvent: React.FC<
  UnifiedReferenceAttachmentViewProps<ChatAttachmentMetadata, string>
> = ({ attachmentId, metadata }) => (
  <ChatActivityEvent
    attachmentId={attachmentId}
    metadata={metadata}
    label={isInvestigationChat(metadata) ? i18n.ADDED_INVESTIGATION : i18n.ADDED_CHAT}
    data-test-subj={`cases-chat-event-link-${attachmentId}`}
  />
);

ChatAddedEvent.displayName = 'ChatAddedEvent';

const ChatRemovedEvent: React.FC<
  UnifiedReferenceAttachmentViewProps<ChatAttachmentMetadata, string>
> = ({ attachmentId, metadata }) => (
  <ChatActivityEvent
    attachmentId={attachmentId}
    metadata={metadata}
    label={isInvestigationChat(metadata) ? i18n.REMOVED_INVESTIGATION : i18n.REMOVED_CHAT}
    data-test-subj={`cases-chat-deleted-event-link-${attachmentId}`}
  />
);

ChatRemovedEvent.displayName = 'ChatRemovedEvent';

export const getChatAttachmentType = () =>
  defineAttachment({
    id: CHAT_ATTACHMENT_TYPE,
    getIcon: () => 'sparkles',
    getLabel: () => i18n.CHATS,
    schema: ChatAttachmentPayloadSchema,
    getCreationActivity: (props) => ({
      event: <ChatAddedEvent {...props} />,
      hideDefaultActions: false,
    }),
    getRemovalActivity: (props) => ({
      event: <ChatRemovedEvent {...props} />,
    }),
    getAttachmentList: () => ({ children: ChatAttachmentsTab }),
    getCountLabel: ({ count }) => i18n.CHATS_COUNT(count),
  });
