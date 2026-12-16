/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient, KibanaRequest, Logger } from '@kbn/core/server';
import type { ConversationWithPermissions } from '@kbn/agent-builder-common';
import { getLatestVersion } from '@kbn/agent-builder-common/attachments';
import {
  CHAT_ATTACHMENT_TYPE,
  MAX_ALERTS_PER_CASE,
  MAX_BULK_CREATE_ATTACHMENTS,
  MAX_DESCRIPTION_LENGTH,
  MAX_TITLE_LENGTH,
} from '../../common/constants';
import { isAlertAttachmentType } from '../../common/utils/attachments/v2_type_guards';
import {
  MAX_CHAT_AGENT_ID_LENGTH,
  MAX_CHAT_TEMPLATE_ID_LENGTH,
  type ChatAttachmentMetadata,
} from '../../common/types/domain/attachment/chat/v2';
import type {
  SkippedChatAttachment,
  TranslateChatAttachmentsResponse,
  TranslatedCaseAttachment,
  TranslatedConversationInfo,
} from '../../common/types/api/chat_translation';

/** Agent Builder attachment types that are internal UI/routing context and never transferred. */
const EXCLUDED_AGENT_BUILDER_ATTACHMENT_TYPES = new Set<string>([
  'screen_context',
  'nightshift.notification_routing',
]);

export interface ChatAttachmentItem {
  id: string;
  type: string;
  data: unknown;
}

export interface ChatAlertCandidate {
  id: string;
  index?: string;
  rule?: {
    id?: string | null;
    name?: string | null;
  } | null;
  /** Originating Cases attachment id (e.g. attack id) for related-removal tracking. */
  sourceAttachmentId?: string;
}

export interface ChatAttachmentTranslationContext {
  request: KibanaRequest;
  spaceId: string;
  esClient: ElasticsearchClient;
  logger: Logger;
  conversationId: string;
  addAlertCandidates: (candidates: readonly ChatAlertCandidate[]) => void;
}

export interface ChatTranslatorResult {
  attachments: TranslatedCaseAttachment[];
  skipped?: SkippedChatAttachment[];
}

export interface ChatAttachmentTranslator {
  id: string;
  supportedTypes: readonly string[];
  translate: (
    attachments: readonly ChatAttachmentItem[],
    ctx: ChatAttachmentTranslationContext
  ) => Promise<ChatTranslatorResult>;
}

export type ChatExpansionMode = 'all' | 'alerts_only' | 'none';

export interface ChatAlertFinalizerResult {
  attachments: TranslatedCaseAttachment[];
  truncatedCount: number;
}

export type ChatAlertFinalizer = (
  candidates: readonly ChatAlertCandidate[],
  ctx: Omit<ChatAttachmentTranslationContext, 'addAlertCandidates'> & { maxAlerts: number }
) => Promise<ChatAlertFinalizerResult>;

const truncateString = (value: string | undefined, maxLength: number): string | undefined => {
  if (!value) {
    return undefined;
  }
  const trimmed = value.trim();
  if (!trimmed) {
    return undefined;
  }
  return trimmed.length <= maxLength ? trimmed : trimmed.slice(0, maxLength);
};

export const extractConversationMetadata = (
  conversation: ConversationWithPermissions
): Pick<TranslatedConversationInfo, 'summary' | 'description' | 'assignees'> => {
  const metadata =
    conversation.metadata && typeof conversation.metadata === 'object'
      ? (conversation.metadata as Record<string, unknown>)
      : undefined;

  const rawAssignees = Array.isArray(metadata?.assignees)
    ? metadata.assignees
    : typeof metadata?.assignees === 'string'
      ? [metadata.assignees]
      : [];
  const assignees = [
    ...new Set(
      rawAssignees.filter((uid): uid is string => typeof uid === 'string' && uid.trim().length > 0)
    ),
  ];

  const summary =
    typeof metadata?.summary === 'string' && metadata.summary.trim().length > 0
      ? metadata.summary.trim()
      : undefined;

  const description =
    typeof metadata?.description === 'string' && metadata.description.trim().length > 0
      ? metadata.description.trim()
      : undefined;

  return { summary, description, assignees };
};

/** Combines a conversation's summary and description metadata into Markdown for a case description. */
export const formatConversationCaseDescription = ({
  summary,
  description,
}: {
  summary?: string;
  description?: string;
}): string | undefined => {
  const trimmedSummary = summary?.trim() || undefined;
  const trimmedDescription = description?.trim() || undefined;

  if (!trimmedSummary && !trimmedDescription) {
    return undefined;
  }

  const combined =
    trimmedSummary && trimmedDescription && trimmedSummary !== trimmedDescription
      ? `### Summary\n\n${trimmedSummary}\n\n### Description\n\n${trimmedDescription}`
      : (trimmedSummary ?? trimmedDescription ?? '');

  return combined.length <= MAX_DESCRIPTION_LENGTH
    ? combined
    : combined.slice(0, MAX_DESCRIPTION_LENGTH);
};

const stripSourceAttachmentIds = (
  attachment: TranslatedCaseAttachment
): TranslatedCaseAttachment => {
  if (!('sourceAttachmentIds' in attachment) || attachment.sourceAttachmentIds === undefined) {
    return attachment;
  }
  const { sourceAttachmentIds: _removed, ...rest } = attachment as TranslatedCaseAttachment & {
    sourceAttachmentIds?: unknown;
  };
  return rest as TranslatedCaseAttachment;
};

export class ChatAttachmentTranslatorRegistry {
  private readonly translatorsByType = new Map<string, ChatAttachmentTranslator>();
  private alertFinalizer?: ChatAlertFinalizer;

  public registerTranslator(translator: ChatAttachmentTranslator): void {
    for (const type of translator.supportedTypes) {
      this.translatorsByType.set(type, translator);
    }
  }

  public registerAlertFinalizer(finalizer: ChatAlertFinalizer): void {
    this.alertFinalizer = finalizer;
  }

  public async translateConversation({
    conversation,
    request,
    spaceId,
    esClient,
    logger,
    expansionMode = 'all',
  }: {
    conversation: ConversationWithPermissions;
    request: KibanaRequest;
    spaceId: string;
    esClient: ElasticsearchClient;
    logger: Logger;
    expansionMode?: ChatExpansionMode;
  }): Promise<TranslateChatAttachmentsResponse> {
    const { summary, description, assignees } = extractConversationMetadata(conversation);

    const chatTitle = truncateString(conversation.title, MAX_TITLE_LENGTH);
    const agentId = truncateString(conversation.agent_id, MAX_CHAT_AGENT_ID_LENGTH);
    const templateId = truncateString(conversation.template_id, MAX_CHAT_TEMPLATE_ID_LENGTH);

    const chatMetadata: ChatAttachmentMetadata = {
      ...(chatTitle ? { title: chatTitle } : {}),
      ...(agentId ? { agentId } : {}),
      ...(templateId ? { templateId } : {}),
    };

    const chatAttachment: TranslatedCaseAttachment = {
      type: CHAT_ATTACHMENT_TYPE,
      attachmentId: conversation.id,
      ...(Object.keys(chatMetadata).length > 0 ? { metadata: chatMetadata } : {}),
    };

    if (expansionMode === 'none') {
      return {
        conversation: {
          id: conversation.id,
          title: chatTitle,
          summary,
          description,
          agentId,
          templateId,
          assignees,
        },
        attachments: [chatAttachment],
        skipped: [],
        truncatedAlertsCount: 0,
      };
    }

    const skipped: SkippedChatAttachment[] = [];
    const itemsByTranslator = new Map<ChatAttachmentTranslator, ChatAttachmentItem[]>();

    for (const rawAttachment of conversation.attachments ?? []) {
      if (rawAttachment.active === false) {
        skipped.push({ id: rawAttachment.id, type: rawAttachment.type, reason: 'inactive' });
      } else if ('hidden' in rawAttachment && rawAttachment.hidden === true) {
        skipped.push({ id: rawAttachment.id, type: rawAttachment.type, reason: 'hidden' });
      } else if (EXCLUDED_AGENT_BUILDER_ATTACHMENT_TYPES.has(rawAttachment.type)) {
        skipped.push({ id: rawAttachment.id, type: rawAttachment.type, reason: 'excluded' });
      } else {
        const translator = this.translatorsByType.get(rawAttachment.type);
        if (!translator) {
          skipped.push({
            id: rawAttachment.id,
            type: rawAttachment.type,
            reason: 'unsupported_type',
          });
        } else {
          const latestVersion = getLatestVersion(rawAttachment);
          const item: ChatAttachmentItem = {
            id: rawAttachment.id,
            type: rawAttachment.type,
            data: latestVersion?.data,
          };
          const existing = itemsByTranslator.get(translator);
          if (existing) {
            existing.push(item);
          } else {
            itemsByTranslator.set(translator, [item]);
          }
        }
      }
    }

    const alertCandidates: ChatAlertCandidate[] = [];
    const expandedAttachments: TranslatedCaseAttachment[] = [];

    const baseCtx = {
      request,
      spaceId,
      esClient,
      logger,
      conversationId: conversation.id,
    };

    const translationCtx: ChatAttachmentTranslationContext = {
      ...baseCtx,
      addAlertCandidates: (candidates) => {
        alertCandidates.push(...candidates);
      },
    };

    for (const [translator, items] of itemsByTranslator.entries()) {
      try {
        const result = await translator.translate(items, translationCtx);
        if (expansionMode === 'all') {
          expandedAttachments.push(...result.attachments);
        } else {
          expandedAttachments.push(
            ...result.attachments
              .filter((att) => isAlertAttachmentType(att.type))
              .map(stripSourceAttachmentIds)
          );
        }
        if (result.skipped?.length) {
          skipped.push(...result.skipped);
        }
      } catch (error) {
        logger.warn(
          `Chat attachment translator '${translator.id}' failed for conversation ${conversation.id}: ${
            error instanceof Error ? error.message : String(error)
          }`
        );
        for (const item of items) {
          skipped.push({ id: item.id, type: item.type, reason: 'translator_error' });
        }
      }
    }

    let truncatedAlertsCount = 0;
    if (alertCandidates.length > 0 && this.alertFinalizer) {
      try {
        const effectiveCandidates =
          expansionMode === 'alerts_only'
            ? alertCandidates.map(({ sourceAttachmentId: _ignored, ...rest }) => rest)
            : alertCandidates;
        const finalized = await this.alertFinalizer(effectiveCandidates, {
          ...baseCtx,
          maxAlerts: MAX_ALERTS_PER_CASE,
        });
        expandedAttachments.push(...finalized.attachments);
        truncatedAlertsCount = finalized.truncatedCount;
      } catch (error) {
        logger.warn(
          `Chat alert finalizer failed for conversation ${conversation.id}: ${
            error instanceof Error ? error.message : String(error)
          }`
        );
      }
    }

    const boundedAttachments = [chatAttachment, ...expandedAttachments].slice(
      0,
      MAX_BULK_CREATE_ATTACHMENTS
    );

    return {
      conversation: {
        id: conversation.id,
        title: chatTitle,
        summary,
        description,
        agentId,
        templateId,
        assignees,
      },
      attachments: boundedAttachments,
      skipped,
      truncatedAlertsCount,
    };
  }
}
