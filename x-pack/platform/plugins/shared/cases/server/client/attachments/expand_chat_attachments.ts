/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';
import { SavedObjectsUtils } from '@kbn/core/server';
import {
  isConversationNotFoundError,
  isForbiddenError,
  type ConversationWithPermissions,
} from '@kbn/agent-builder-common';
import { apiPrivileges } from '@kbn/agent-builder-plugin/common/features';
import {
  CHAT_ATTACHMENT_TYPE,
  MAX_ALERTS_PER_CASE,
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
import type { OperationDetails } from '../../authorization';
import type { ChatExpansionMode } from '../../attachment_framework/chat_attachment_translator_registry';
import type { UnifiedAttachmentTypeRegistry } from '../../attachment_framework/unified_attachment_registry';
import type { CasesClientArgs } from '../types';
import type { LiveChatAttachments } from './types';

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
 * The conversations HTTP API requires the Agent Builder read privilege on top of the
 * conversation ACLs, which the scoped conversations client does not enforce.
 */
const hasAgentBuilderReadPrivilege = async (clientArgs: CasesClientArgs): Promise<boolean> => {
  const { securityStartPlugin, request, logger } = clientArgs;
  const authz = securityStartPlugin?.authz;
  if (!authz || !authz.mode.useRbacForRequest(request)) {
    return true;
  }
  try {
    const { hasAllRequested } = await authz.checkPrivilegesDynamicallyWithRequest(request)({
      kibana: [authz.actions.api.get(apiPrivileges.readAgentBuilder)],
    });
    return hasAllRequested;
  } catch (error) {
    logger.warn(
      `Failed to check the Agent Builder privilege on write: ${
        error instanceof Error ? error.message : String(error)
      }`
    );
    return false;
  }
};

/** Overlays the live (not yet persisted) attachment state on the persisted conversation. */
const withLiveAttachments = (
  conversation: ConversationWithPermissions,
  liveChatAttachments?: LiveChatAttachments
): ConversationWithPermissions => {
  if (!liveChatAttachments || liveChatAttachments.conversationId !== conversation.id) {
    return conversation;
  }
  const liveById = new Map(liveChatAttachments.attachments.map((item) => [item.id, item]));
  const persisted = (conversation.attachments ?? []).map((item) => liveById.get(item.id) ?? item);
  const persistedIds = new Set(persisted.map((item) => item.id));
  return {
    ...conversation,
    attachments: [
      ...persisted,
      ...liveChatAttachments.attachments.filter((item) => !persistedIds.has(item.id)),
    ],
  };
};

/** Maps a failed conversation read to an HTTP error so the chat is never saved unverified. */
const toConversationReadError = (conversationId: string, error: unknown): Error => {
  if (Boom.isBoom(error)) {
    return error;
  }
  if (isConversationNotFoundError(error)) {
    return Boom.notFound(`Chat '${conversationId}' was not found.`);
  }
  if (isForbiddenError(error)) {
    return Boom.forbidden(`You do not have access to chat '${conversationId}'.`);
  }
  return Boom.badGateway(
    `Failed to read chat '${conversationId}': ${
      error instanceof Error ? error.message : String(error)
    }`
  );
};

/**
 * Expands `chat` unified attachments server-side on write: enriches missing `chat` metadata
 * (`title`, `agentId`, `templateId`) from the live Agent Builder conversation and, when
 * `expansionMode` opts in, appends translated supported attachments that are registered in
 * `unifiedAttachmentTypeRegistry`. Expansion is opt-in (`'none'` by default) so that generic
 * attachment routes keep creating exactly the attachments they were asked to create.
 *
 * Order of operations matters: the caller is authorized for the chat attachments before any
 * conversation is read, and chats that are already attached to the case are not expanded again
 * (their children would otherwise be saved before the duplicate chat is rejected).
 *
 * Only a missing Agent Builder (not installed) degrades to the original payloads. A missing
 * privilege or a conversation that cannot be read rejects the request, since the chat would
 * otherwise be saved with a client-supplied id and title.
 */
export const expandChatAttachmentsOnWrite = async ({
  attachments,
  caseId,
  operation,
  clientArgs,
  expansionMode = 'none',
  liveChatAttachments,
}: {
  attachments: UnifiedAttachmentPayload[];
  caseId: string;
  operation: OperationDetails;
  clientArgs: CasesClientArgs;
  expansionMode?: ChatExpansionMode;
  liveChatAttachments?: LiveChatAttachments;
}): Promise<UnifiedAttachmentPayload[]> => {
  const chatAttachments = attachments.filter(
    (attachment) => attachment.type === CHAT_ATTACHMENT_TYPE
  );
  if (chatAttachments.length === 0) {
    return attachments;
  }

  const {
    agentBuilderStart,
    authorization,
    chatAttachmentTranslatorRegistry,
    esClient,
    logger,
    request,
    services: { attachmentService },
    spaceId,
    unifiedAttachmentTypeRegistry,
  } = clientArgs;

  if (!agentBuilderStart || !chatAttachmentTranslatorRegistry || !esClient) {
    return attachments;
  }

  // Authorize before any conversation read or ES query happens.
  await authorization.ensureAuthorized({
    operation,
    entities: chatAttachments.map(({ owner }) => ({
      owner,
      id: SavedObjectsUtils.generateId(),
    })),
  });

  if (!(await hasAgentBuilderReadPrivilege(clientArgs))) {
    throw Boom.forbidden('Attaching a chat requires the Agent Builder read privilege.');
  }

  const alreadyAttachedChatIds = await attachmentService.getter.getAttachedChatIds({
    caseId,
    chatIds: chatAttachments.flatMap((attachment) => getConversationId(attachment) ?? []),
  });

  // Alerts already on the case count against the per-case limit, so the translators only get
  // what is left; otherwise a case near the limit fails the whole bulk create.
  const remainingAlertBudget =
    expansionMode === 'none'
      ? undefined
      : Math.max(
          0,
          MAX_ALERTS_PER_CASE - (await attachmentService.getter.getAllAlertIds({ caseId })).size
        );

  const seenSingleKeys = collectInitialSingleKeys(attachments);
  let conversationsClient;
  try {
    conversationsClient = await agentBuilderStart.conversations.getScopedClient({ request });
  } catch (error) {
    throw Boom.badGateway(
      `Failed to create Agent Builder conversations client: ${
        error instanceof Error ? error.message : String(error)
      }`
    );
  }
  const enrichedPrimary: UnifiedAttachmentPayload[] = [];
  const expandedChildren: UnifiedAttachmentPayload[] = [];

  for (const attachment of attachments) {
    const conversationId = getConversationId(attachment);
    if (!conversationId) {
      enrichedPrimary.push(attachment);
    } else if (alreadyAttachedChatIds.has(conversationId)) {
      // Left untouched: the duplicate check downstream drops it without saving any child.
      enrichedPrimary.push(attachment);
    } else {
      let conversation: ConversationWithPermissions;
      try {
        conversation = withLiveAttachments(
          await conversationsClient.get(conversationId),
          liveChatAttachments
        );
      } catch (error) {
        throw toConversationReadError(conversationId, error);
      }

      try {
        const translated = await chatAttachmentTranslatorRegistry.translateConversation({
          conversation,
          request,
          spaceId,
          esClient,
          logger,
          expansionMode,
          owner: attachment.owner,
          remainingAlertBudget,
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
        // Translation problems only cost the children; the verified chat itself is still attached.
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
