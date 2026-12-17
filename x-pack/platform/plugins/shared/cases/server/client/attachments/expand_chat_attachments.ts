/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  CHAT_ATTACHMENT_TYPE,
  MAX_BULK_CREATE_ATTACHMENTS,
  MAX_TITLE_LENGTH,
} from '../../../common/constants';
import type { TranslatedCaseAttachment } from '../../../common/types/api/chat_translation';
import {
  MAX_CHAT_AGENT_ID_LENGTH,
  MAX_CHAT_TEMPLATE_ID_LENGTH,
  type ChatAttachmentMetadata,
} from '../../../common/types/domain/attachment/chat/v2';
import type { UnifiedAttachmentPayload } from '../../../common/types/domain/attachment/v2';
import { isTypeAllowedForOwner } from '../../../common/utils/attachments';
import type { ChatExpansionMode } from '../../attachment_framework/chat_attachment_translator_registry';
import type { UnifiedAttachmentTypeRegistry } from '../../attachment_framework/unified_attachment_registry';
import type { CasesClientArgs } from '../types';

const truncateOptionalString = (value: unknown, maxLength: number): string | undefined => {
  if (typeof value !== 'string') {
    return undefined;
  }
  const trimmed = value.trim();
  if (!trimmed) {
    return undefined;
  }
  return trimmed.length <= maxLength ? trimmed : trimmed.slice(0, maxLength);
};

const getSingleAttachmentKey = (attachment: UnifiedAttachmentPayload): string | null => {
  if ('attachmentId' in attachment && typeof attachment.attachmentId === 'string') {
    return `${attachment.type}::${attachment.attachmentId}`;
  }
  return null;
};

const getConversationId = (attachment: UnifiedAttachmentPayload): string | undefined => {
  if (attachment.type !== CHAT_ATTACHMENT_TYPE || !('attachmentId' in attachment)) {
    return undefined;
  }
  return Array.isArray(attachment.attachmentId)
    ? attachment.attachmentId[0]
    : attachment.attachmentId;
};

const collectInitialSingleKeys = (
  attachments: readonly UnifiedAttachmentPayload[]
): Set<string> => {
  const seenSingleKeys = new Set<string>();
  for (const attachment of attachments) {
    const key = getSingleAttachmentKey(attachment);
    if (key) {
      seenSingleKeys.add(key);
    }
  }
  return seenSingleKeys;
};

const mergePrimaryChatMetadata = (
  attachment: UnifiedAttachmentPayload,
  translatedAttachments: readonly TranslatedCaseAttachment[]
): UnifiedAttachmentPayload => {
  const translatedChat = translatedAttachments.find((item) => item.type === CHAT_ATTACHMENT_TYPE);
  const translatedMeta =
    translatedChat && 'metadata' in translatedChat && translatedChat.metadata
      ? (translatedChat.metadata as ChatAttachmentMetadata)
      : undefined;
  const existingMeta =
    'metadata' in attachment && attachment.metadata && typeof attachment.metadata === 'object'
      ? (attachment.metadata as ChatAttachmentMetadata)
      : undefined;

  const title =
    truncateOptionalString(existingMeta?.title, MAX_TITLE_LENGTH) ??
    truncateOptionalString(translatedMeta?.title, MAX_TITLE_LENGTH);
  const agentId =
    truncateOptionalString(existingMeta?.agentId, MAX_CHAT_AGENT_ID_LENGTH) ??
    truncateOptionalString(translatedMeta?.agentId, MAX_CHAT_AGENT_ID_LENGTH);
  const templateId =
    truncateOptionalString(existingMeta?.templateId, MAX_CHAT_TEMPLATE_ID_LENGTH) ??
    truncateOptionalString(translatedMeta?.templateId, MAX_CHAT_TEMPLATE_ID_LENGTH);

  const mergedMeta: ChatAttachmentMetadata = {
    ...(title ? { title } : {}),
    ...(agentId ? { agentId } : {}),
    ...(templateId ? { templateId } : {}),
  };

  const { metadata: _ignoredMeta, ...restAttachment } = attachment as UnifiedAttachmentPayload & {
    metadata?: unknown;
  };

  return {
    ...restAttachment,
    ...(Object.keys(mergedMeta).length > 0 ? { metadata: mergedMeta } : {}),
  } as UnifiedAttachmentPayload;
};

const collectExpandedChildren = ({
  translatedAttachments,
  owner,
  unifiedAttachmentTypeRegistry,
  seenSingleKeys,
}: {
  translatedAttachments: readonly TranslatedCaseAttachment[];
  owner: string;
  unifiedAttachmentTypeRegistry: UnifiedAttachmentTypeRegistry;
  seenSingleKeys: Set<string>;
}): UnifiedAttachmentPayload[] => {
  const children: UnifiedAttachmentPayload[] = [];

  for (const item of translatedAttachments) {
    if (
      item.type !== CHAT_ATTACHMENT_TYPE &&
      unifiedAttachmentTypeRegistry.has(item.type) &&
      isTypeAllowedForOwner(item.type, owner)
    ) {
      const withOwner = {
        ...item,
        owner,
      } as UnifiedAttachmentPayload;
      const singleKey = getSingleAttachmentKey(withOwner);
      if (!singleKey || !seenSingleKeys.has(singleKey)) {
        if (singleKey) {
          seenSingleKeys.add(singleKey);
        }
        children.push(withOwner);
      }
    }
  }

  return children;
};

/**
 * Expands `chat` unified attachments server-side on write: enriches missing `chat` metadata
 * (`title`, `agentId`, `templateId`) from the live Agent Builder conversation and appends
 * translated supported attachments (controlled by `expansionMode`) that are registered in
 * `unifiedAttachmentTypeRegistry`.
 *
 * Gracefully degrades to the original payloads when Agent Builder is unavailable or when a
 * conversation cannot be fetched.
 */
export const expandChatAttachmentsOnWrite = async ({
  attachments,
  clientArgs,
  expansionMode = 'all',
}: {
  attachments: UnifiedAttachmentPayload[];
  clientArgs: CasesClientArgs;
  expansionMode?: ChatExpansionMode;
}): Promise<UnifiedAttachmentPayload[]> => {
  const hasChatAttachment = attachments.some(
    (attachment) => attachment.type === CHAT_ATTACHMENT_TYPE
  );
  if (!hasChatAttachment) {
    return attachments;
  }

  const {
    agentBuilderStart,
    chatAttachmentTranslatorRegistry,
    esClient,
    logger,
    request,
    spaceId,
    unifiedAttachmentTypeRegistry,
  } = clientArgs;

  if (!agentBuilderStart || !chatAttachmentTranslatorRegistry || !esClient) {
    return attachments;
  }

  const seenSingleKeys = collectInitialSingleKeys(attachments);
  let conversationsClient;
  try {
    conversationsClient = await agentBuilderStart.conversations.getScopedClient({ request });
  } catch (error) {
    logger.warn(
      `Failed to create Agent Builder conversations client on write: ${
        error instanceof Error ? error.message : String(error)
      }`
    );
    return attachments;
  }
  const enrichedPrimary: UnifiedAttachmentPayload[] = [];
  const expandedChildren: UnifiedAttachmentPayload[] = [];

  for (const attachment of attachments) {
    const conversationId = getConversationId(attachment);
    if (!conversationId) {
      enrichedPrimary.push(attachment);
    } else {
      try {
        const conversation = await conversationsClient.get(conversationId);
        const translated = await chatAttachmentTranslatorRegistry.translateConversation({
          conversation,
          request,
          spaceId,
          esClient,
          logger,
          expansionMode,
        });

        enrichedPrimary.push(mergePrimaryChatMetadata(attachment, translated.attachments));
        expandedChildren.push(
          ...collectExpandedChildren({
            translatedAttachments: translated.attachments,
            owner: attachment.owner,
            unifiedAttachmentTypeRegistry,
            seenSingleKeys,
          })
        );
      } catch (error) {
        logger.warn(
          `Failed to expand chat attachment '${conversationId}' on write: ${
            error instanceof Error ? error.message : String(error)
          }`
        );
        enrichedPrimary.push(attachment);
      }
    }
  }

  return [...enrichedPrimary, ...expandedChildren].slice(0, MAX_BULK_CREATE_ATTACHMENTS);
};
