/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ApplicationStart } from '@kbn/core/public';
import { CHAT_ATTACHMENT_TYPE } from '../../../../common/constants/attachments';
import type { ChatAttachmentMetadata } from '../../../../common/types/domain/attachment/chat/v2';
import type { AttachmentUIV2 } from '../../../../common/ui/types';

const AGENT_BUILDER_APP_ID = 'agent_builder';
export const INVESTIGATION_TEMPLATE_ID = 'investigation';

export const isInvestigationChat = (metadata?: ChatAttachmentMetadata | null): boolean =>
  metadata?.templateId === INVESTIGATION_TEMPLATE_ID;

export const getChatHref = ({
  application,
  conversationId,
  agentId,
  templateId,
}: {
  application: ApplicationStart;
  conversationId?: string;
  agentId?: string;
  templateId?: string;
}): string | undefined => {
  if (!conversationId) {
    return undefined;
  }

  const base = agentId
    ? `/agents/${encodeURIComponent(agentId)}/conversations/${encodeURIComponent(conversationId)}`
    : `/conversations/${encodeURIComponent(conversationId)}`;
  const search =
    templateId === INVESTIGATION_TEMPLATE_ID
      ? '?openConversationDetails=true&sidebarCollapsed=true'
      : '';

  try {
    return application.getUrlForApp(AGENT_BUILDER_APP_ID, {
      path: `${base}${search}`,
    });
  } catch {
    return undefined;
  }
};

export interface ExtractedChatRow {
  id: string;
  conversationId: string;
  title: string;
  agentId?: string;
  templateId?: string;
  createdAt: string;
  createdBy: string;
}

export const extractChatRow = (
  attachment: AttachmentUIV2,
  fallbackTitle: string
): ExtractedChatRow | null => {
  if (attachment.type !== CHAT_ATTACHMENT_TYPE || !('attachmentId' in attachment)) {
    return null;
  }

  const conversationId = Array.isArray(attachment.attachmentId)
    ? attachment.attachmentId[0]
    : attachment.attachmentId;
  if (!conversationId) {
    return null;
  }

  const metadata =
    attachment.metadata && typeof attachment.metadata === 'object'
      ? (attachment.metadata as ChatAttachmentMetadata)
      : undefined;
  const createdBy =
    attachment.createdBy?.fullName ||
    attachment.createdBy?.username ||
    attachment.createdBy?.email ||
    '';

  return {
    id: attachment.id,
    conversationId,
    title: metadata?.title?.trim() || fallbackTitle,
    agentId: metadata?.agentId,
    templateId: metadata?.templateId,
    createdAt: attachment.createdAt,
    createdBy,
  };
};
