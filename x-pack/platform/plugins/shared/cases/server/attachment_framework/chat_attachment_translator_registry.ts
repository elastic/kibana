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
  SECURITY_ALERT_ATTACHMENT_TYPE,
} from '../../common/constants';
import { isTypeAllowedForOwner } from '../../common/utils/attachments';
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
  /** Saved object id for by-reference attachments; undefined for by-value ones. */
  origin?: string;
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
      rawAssignees
        .filter((uid): uid is string => typeof uid === 'string')
        .map((uid) => uid.trim())
        .filter((uid) => uid.length > 0)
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
  if (
    !('metadata' in attachment) ||
    !attachment.metadata ||
    typeof attachment.metadata !== 'object'
  ) {
    return attachment;
  }
  const metadata = attachment.metadata as Record<string, unknown>;
  if (!('sourceAttachmentIds' in metadata) || metadata.sourceAttachmentIds === undefined) {
    return attachment;
  }
  const { sourceAttachmentIds: _removed, ...restMetadata } = metadata;
  if (Object.keys(restMetadata).length === 0) {
    const { metadata: _removedMeta, ...restAttachment } = attachment;
    return restAttachment as TranslatedCaseAttachment;
  }
  return {
    ...attachment,
    metadata: restMetadata,
  } as TranslatedCaseAttachment;
};

export class ChatAttachmentTranslatorRegistry {
  private readonly translatorsByType = new Map<string, ChatAttachmentTranslator>();
  private alertFinalizer?: ChatAlertFinalizer;

  public registerTranslator(translator: ChatAttachmentTranslator): void {
    for (const type of translator.supportedTypes) {
      const existing = this.translatorsByType.get(type);
      if (existing) {
        throw new Error(
          `Chat attachment type '${type}' is already handled by translator '${existing.id}', cannot register '${translator.id}'.`
        );
      }
    }
    for (const type of translator.supportedTypes) {
      this.translatorsByType.set(type, translator);
    }
  }

  public registerAlertFinalizer(finalizer: ChatAlertFinalizer): void {
    if (this.alertFinalizer) {
      throw new Error('A chat alert finalizer is already registered.');
    }
    this.alertFinalizer = finalizer;
  }

  private partitionConversationAttachments(
    rawAttachments: NonNullable<ConversationWithPermissions['attachments']>
  ) {
    const skipped: SkippedChatAttachment[] = [];
    const itemsByTranslator = new Map<ChatAttachmentTranslator, ChatAttachmentItem[]>();

    for (const rawAttachment of rawAttachments) {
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
            ...(rawAttachment.origin ? { origin: rawAttachment.origin } : {}),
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

    return { itemsByTranslator, skipped };
  }

  private async runTranslators({
    itemsByTranslator,
    translationCtx,
    expansionMode,
  }: {
    itemsByTranslator: ReadonlyMap<ChatAttachmentTranslator, ChatAttachmentItem[]>;
    translationCtx: ChatAttachmentTranslationContext;
    expansionMode: Exclude<ChatExpansionMode, 'none'>;
  }): Promise<{
    expandedAttachments: TranslatedCaseAttachment[];
    skipped: SkippedChatAttachment[];
  }> {
    const expandedAttachments: TranslatedCaseAttachment[] = [];
    const skipped: SkippedChatAttachment[] = [];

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
        translationCtx.logger.warn(
          `Chat attachment translator '${translator.id}' failed for conversation ${translationCtx.conversationId}: ${
            error instanceof Error ? error.message : String(error)
          }`
        );
        for (const item of items) {
          skipped.push({ id: item.id, type: item.type, reason: 'translator_error' });
        }
      }
    }

    return { expandedAttachments, skipped };
  }

  private async finalizeAlerts({
    alertCandidates,
    baseCtx,
    expansionMode,
    maxAlerts,
  }: {
    alertCandidates: readonly ChatAlertCandidate[];
    baseCtx: Omit<ChatAttachmentTranslationContext, 'addAlertCandidates'>;
    expansionMode: Exclude<ChatExpansionMode, 'none'>;
    maxAlerts: number;
  }): Promise<ChatAlertFinalizerResult> {
    if (alertCandidates.length === 0 || !this.alertFinalizer) {
      return { attachments: [], truncatedCount: 0 };
    }

    try {
      const effectiveCandidates =
        expansionMode === 'alerts_only'
          ? alertCandidates.map(({ sourceAttachmentId: _ignored, ...rest }) => rest)
          : alertCandidates;
      return await this.alertFinalizer(effectiveCandidates, {
        ...baseCtx,
        maxAlerts,
      });
    } catch (error) {
      baseCtx.logger.warn(
        `Chat alert finalizer failed for conversation ${baseCtx.conversationId}: ${
          error instanceof Error ? error.message : String(error)
        }`
      );
      return { attachments: [], truncatedCount: 0 };
    }
  }

  public async translateConversation({
    conversation,
    request,
    spaceId,
    esClient,
    logger,
    expansionMode = 'all',
    owner,
    remainingAlertBudget = MAX_ALERTS_PER_CASE,
  }: {
    conversation: ConversationWithPermissions;
    request: KibanaRequest;
    spaceId: string;
    esClient: ElasticsearchClient;
    logger: Logger;
    expansionMode?: ChatExpansionMode;
    /** Owner of the case the chat is attached to; alerts are only expanded where they are supported. */
    owner?: string;
    /** How many more alerts the case can take (`MAX_ALERTS_PER_CASE` minus the alerts it has). */
    remainingAlertBudget?: number;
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

    const conversationInfo: TranslatedConversationInfo = {
      id: conversation.id,
      title: chatTitle,
      summary,
      description,
      agentId,
      templateId,
      assignees,
    };

    if (expansionMode === 'none') {
      return {
        conversation: conversationInfo,
        attachments: [chatAttachment],
        skipped: [],
        truncatedAlertsCount: 0,
      };
    }

    const { itemsByTranslator, skipped } = this.partitionConversationAttachments(
      conversation.attachments ?? []
    );

    const alertCandidates: ChatAlertCandidate[] = [];
    const baseCtx = {
      request,
      spaceId,
      esClient,
      logger,
      conversationId: conversation.id,
    };

    const { expandedAttachments, skipped: translatorSkipped } = await this.runTranslators({
      itemsByTranslator,
      translationCtx: {
        ...baseCtx,
        addAlertCandidates: (candidates) => {
          alertCandidates.push(...candidates);
        },
      },
      expansionMode,
    });

    // Alerts are only supported on cases whose owner may hold them; skip the lookup otherwise
    // instead of resolving alerts that would be dropped (or attached to the wrong solution).
    const alertsSupported =
      owner === undefined || isTypeAllowedForOwner(SECURITY_ALERT_ATTACHMENT_TYPE, owner);
    if (!alertsSupported && alertCandidates.length > 0) {
      translatorSkipped.push({
        id: conversation.id,
        type: SECURITY_ALERT_ATTACHMENT_TYPE,
        reason: 'alerts_not_supported_for_owner',
      });
    }

    const finalizedAlerts = alertsSupported
      ? await this.finalizeAlerts({
          alertCandidates,
          baseCtx,
          expansionMode,
          maxAlerts: Math.max(0, remainingAlertBudget),
        })
      : { attachments: [], truncatedCount: 0 };

    const boundedAttachments = [
      chatAttachment,
      ...expandedAttachments,
      ...finalizedAlerts.attachments,
    ].slice(0, MAX_BULK_CREATE_ATTACHMENTS);

    return {
      conversation: conversationInfo,
      attachments: boundedAttachments,
      skipped: [...skipped, ...translatorSkipped],
      truncatedAlertsCount: finalizedAlerts.truncatedCount,
    };
  }
}
