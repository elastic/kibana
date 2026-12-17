/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { IconType } from '@elastic/eui';
import type { ApplicationStart } from '@kbn/core/public';
import { CHAT_ATTACHMENT_TYPE } from '../../../../common/constants/attachments';
import type { ChatAttachmentMetadata } from '../../../../common/types/domain/attachment/chat/v2';
import type { AttachmentUIV2 } from '../../../../common/ui/types';
import { isTypeAllowedForOwner } from '../../../../common/utils/attachments';
import type { RegisteredUnifiedAttachmentType } from '../../../client/attachment_framework/types';
import type { FoundChatAttachmentSummary } from './use_find_chats';

const AGENT_BUILDER_APP_ID = 'agent_builder';
const CONVERSATION_DETAILS_SEARCH = 'openConversationDetails=true&sidebarCollapsed=true';
export const INVESTIGATION_TEMPLATE_ID = 'investigation';

export const isInvestigationChat = (metadata?: ChatAttachmentMetadata | null): boolean =>
  metadata?.templateId === INVESTIGATION_TEMPLATE_ID;

export const getChatHref = ({
  application,
  conversationId,
  agentId,
}: {
  application: ApplicationStart;
  conversationId?: string;
  agentId?: string;
}): string | undefined => {
  if (!conversationId) {
    return undefined;
  }

  const base = agentId
    ? `/agents/${encodeURIComponent(agentId)}/conversations/${encodeURIComponent(conversationId)}`
    : `/conversations/${encodeURIComponent(conversationId)}`;

  try {
    return application.getUrlForApp(AGENT_BUILDER_APP_ID, {
      path: `${base}?${CONVERSATION_DETAILS_SEARCH}`,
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

  return {
    id: attachment.id,
    conversationId,
    title: metadata?.title?.trim() || fallbackTitle,
    agentId: metadata?.agentId,
    templateId: metadata?.templateId,
    createdAt: attachment.createdAt,
  };
};

export const extractChatAssigneeUids = (metadata?: Record<string, unknown>): string[] => {
  const rawAssignees = Array.isArray(metadata?.assignees)
    ? metadata.assignees
    : typeof metadata?.assignees === 'string'
      ? [metadata.assignees]
      : [];

  return [
    ...new Set(
      rawAssignees
        .filter((uid): uid is string => typeof uid === 'string')
        .map((uid) => uid.trim())
        .filter((uid) => uid.length > 0)
    ),
  ];
};

export interface ChatAttachmentCountBadge {
  attachmentTypeId: string;
  count: number;
  label: string;
  iconType: IconType;
  isDanger?: boolean;
}

export const getSupportedChatAttachmentCounts = ({
  attachments,
  registeredTypes,
  owner,
}: {
  attachments?: readonly FoundChatAttachmentSummary[];
  registeredTypes: readonly RegisteredUnifiedAttachmentType[];
  owner: string;
}): ChatAttachmentCountBadge[] => {
  if (!attachments || attachments.length === 0) {
    return [];
  }

  const eligibleTypes = registeredTypes
    .filter((type) => type.chatAttachmentPreview && isTypeAllowedForOwner(type.id, owner))
    .map((type, index) => ({ type, index }))
    .sort(
      (a, b) =>
        (a.type.chatAttachmentPreview?.order ?? Number.MAX_SAFE_INTEGER) -
          (b.type.chatAttachmentPreview?.order ?? Number.MAX_SAFE_INTEGER) || a.index - b.index
    );

  const abTypeToAttachmentId = new Map<string, string>();
  for (const { type } of eligibleTypes) {
    for (const abType of type.chatAttachmentPreview?.agentBuilderTypes ?? []) {
      abTypeToAttachmentId.set(abType, type.id);
    }
  }

  const counts = new Map<string, number>();
  for (const attachment of attachments) {
    const attachmentTypeId = abTypeToAttachmentId.get(attachment.type);
    if (attachmentTypeId) {
      counts.set(attachmentTypeId, (counts.get(attachmentTypeId) ?? 0) + 1);
    }
  }

  return eligibleTypes.reduce<ChatAttachmentCountBadge[]>((badges, { type }) => {
    const count = counts.get(type.id) ?? 0;
    const preview = type.chatAttachmentPreview;
    if (count > 0 && preview) {
      badges.push({
        attachmentTypeId: type.id,
        count,
        label: type.getCountLabel?.({ count }) ?? `${count} ${type.getLabel()}`,
        iconType: preview.iconType,
        isDanger: preview.isDanger,
      });
    }
    return badges;
  }, []);
};

export const getAttachedChatIds = (comments: AttachmentUIV2[]): Set<string> => {
  const ids = new Set<string>();
  for (const comment of comments) {
    if (comment.type === CHAT_ATTACHMENT_TYPE && 'attachmentId' in comment) {
      const conversationId = Array.isArray(comment.attachmentId)
        ? comment.attachmentId[0]
        : comment.attachmentId;
      if (conversationId) {
        ids.add(conversationId);
      }
    }
  }
  return ids;
};
