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
import type { FoundChatAttachmentSummary } from './use_find_chats';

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

export type SupportedChatAttachmentCategory =
  | 'alerts'
  | 'attacks'
  | 'entities'
  | 'events'
  | 'dashboards'
  | 'discoverSessions';

export interface ChatAttachmentCountBadge {
  category: SupportedChatAttachmentCategory;
  count: number;
  iconType: IconType;
  isDanger?: boolean;
}

const AB_TYPE_TO_CATEGORY: Readonly<Record<string, SupportedChatAttachmentCategory>> = {
  'security.alert': 'alerts',
  'security.alerts': 'alerts',
  investigation_subject: 'alerts',
  'security.attack_discovery': 'attacks',
  'security.entity': 'entities',
  'security.significant_security_event': 'events',
  'platform.dashboard.dashboard_state': 'dashboards',
  'discover.session': 'discoverSessions',
};

const SUPPORTED_ATTACHMENT_CATEGORIES: ReadonlyArray<{
  category: SupportedChatAttachmentCategory;
  iconType: IconType;
  isDanger?: boolean;
}> = [
  { category: 'alerts', iconType: 'warning', isDanger: true },
  { category: 'attacks', iconType: 'securitySignalDetected' },
  { category: 'entities', iconType: 'globe' },
  { category: 'events', iconType: 'bell' },
  { category: 'dashboards', iconType: 'dashboardApp' },
  { category: 'discoverSessions', iconType: 'discoverApp' },
];

export const getSupportedChatAttachmentCounts = (
  attachments?: readonly FoundChatAttachmentSummary[]
): ChatAttachmentCountBadge[] => {
  if (!attachments || attachments.length === 0) {
    return [];
  }

  const counts = new Map<SupportedChatAttachmentCategory, number>();
  for (const attachment of attachments) {
    const category = AB_TYPE_TO_CATEGORY[attachment.type];
    if (category) {
      counts.set(category, (counts.get(category) ?? 0) + 1);
    }
  }

  return SUPPORTED_ATTACHMENT_CATEGORIES.reduce<ChatAttachmentCountBadge[]>((badges, config) => {
    const count = counts.get(config.category) ?? 0;
    if (count > 0) {
      badges.push({ ...config, count });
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
