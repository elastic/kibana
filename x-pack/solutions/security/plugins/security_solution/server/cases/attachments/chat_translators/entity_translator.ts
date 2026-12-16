/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SECURITY_ENTITY_ATTACHMENT_TYPE } from '@kbn/cases-plugin/common';
import type {
  ChatAttachmentItem,
  ChatAttachmentTranslationContext,
  ChatAttachmentTranslator,
} from '@kbn/cases-plugin/server';
import { SecurityAgentBuilderAttachments } from '../../../../common/constants';
import type { EntityAttachmentMetadata } from '../../../../common/cases/attachments/entity';
import { ENTITY_STORE_INDEX_PATTERN } from '../../../../common/entity_analytics/entity_store/constants';

type EntityType = EntityAttachmentMetadata['entityType'];

interface RawEntityItem {
  identifierType?: unknown;
  identifier?: unknown;
  entityStoreId?: unknown;
  riskStats?: {
    calculated_score_norm?: unknown;
    calculated_level?: unknown;
  };
}

interface EntityCandidate {
  attachmentId: string;
  entityType: EntityType;
  entityName: string;
  entityStoreId?: string;
  riskScore?: number;
  riskLevel?: string;
}

const VALID_ENTITY_TYPES = new Set<string>(['user', 'host', 'service', 'generic']);

const isValidEntityType = (value: unknown): value is EntityType =>
  typeof value === 'string' && VALID_ENTITY_TYPES.has(value);

const extractRawEntities = (data: unknown): RawEntityItem[] => {
  if (!data || typeof data !== 'object') {
    return [];
  }
  const record = data as Record<string, unknown>;
  if (Array.isArray(record.entities)) {
    return record.entities.filter((item): item is RawEntityItem =>
      Boolean(item && typeof item === 'object')
    );
  }
  if ('identifierType' in record && 'identifier' in record) {
    return [record as RawEntityItem];
  }
  return [];
};

const toEntityCandidate = (attachmentId: string, item: RawEntityItem): EntityCandidate | null => {
  if (!isValidEntityType(item.identifierType) || typeof item.identifier !== 'string') {
    return null;
  }
  const entityName = item.identifier.trim();
  if (!entityName) {
    return null;
  }
  const entityStoreId =
    typeof item.entityStoreId === 'string' && item.entityStoreId.trim().length > 0
      ? item.entityStoreId.trim()
      : undefined;
  const riskScore =
    typeof item.riskStats?.calculated_score_norm === 'number'
      ? item.riskStats.calculated_score_norm
      : undefined;
  const riskLevel =
    typeof item.riskStats?.calculated_level === 'string'
      ? item.riskStats.calculated_level
      : undefined;

  return {
    attachmentId,
    entityType: item.identifierType,
    entityName,
    entityStoreId,
    riskScore,
    riskLevel,
  };
};

const collectEntityCandidates = (attachments: readonly ChatAttachmentItem[]) => {
  const candidates: EntityCandidate[] = [];
  const skipped: Array<{ id: string; type: string; reason: string }> = [];

  for (const attachment of attachments) {
    const items = extractRawEntities(attachment.data);
    if (items.length === 0) {
      skipped.push({
        id: attachment.id,
        type: attachment.type,
        reason: 'invalid_entity_payload',
      });
    } else {
      for (const item of items) {
        const candidate = toEntityCandidate(attachment.id, item);
        if (candidate) {
          candidates.push(candidate);
        }
      }
    }
  }

  return { candidates, skipped };
};

const resolveMissingEntityStoreIds = async (
  candidates: readonly EntityCandidate[],
  ctx: ChatAttachmentTranslationContext
): Promise<void> => {
  const unresolved = candidates.filter((candidate) => !candidate.entityStoreId);
  if (unresolved.length === 0) {
    return;
  }

  try {
    const shouldClauses = unresolved.map((candidate) => ({
      bool: {
        filter: [
          { term: { 'entity.type': candidate.entityType } },
          { term: { 'entity.name': candidate.entityName } },
        ],
      },
    }));

    const response = await ctx.esClient.search<{
      entity?: { id?: string; type?: string; name?: string };
    }>({
      index: ENTITY_STORE_INDEX_PATTERN,
      ignore_unavailable: true,
      allow_no_indices: true,
      size: unresolved.length,
      _source: ['entity.id', 'entity.type', 'entity.name'],
      query: {
        bool: {
          should: shouldClauses,
          minimum_should_match: 1,
        },
      },
    });

    const resolvedMap = new Map<string, string>();
    for (const hit of response.hits.hits) {
      const entity = hit._source?.entity;
      if (entity?.id && entity.type && entity.name) {
        resolvedMap.set(`${entity.type}::${entity.name}`, entity.id);
      }
    }

    for (const candidate of unresolved) {
      candidate.entityStoreId = resolvedMap.get(`${candidate.entityType}::${candidate.entityName}`);
    }
  } catch (error) {
    ctx.logger.warn(
      `Failed to resolve missing entityStoreIds for conversation ${ctx.conversationId}: ${
        error instanceof Error ? error.message : String(error)
      }`
    );
  }
};

const buildEntityAttachments = (candidates: readonly EntityCandidate[]) => {
  const attachments = [];
  const skipped: Array<{ id: string; type: string; reason: string }> = [];
  const seenEntityStoreIds = new Set<string>();

  for (const candidate of candidates) {
    if (!candidate.entityStoreId) {
      skipped.push({
        id: candidate.attachmentId,
        type: SecurityAgentBuilderAttachments.entity,
        reason: 'missing_entity_store_id',
      });
    } else if (!seenEntityStoreIds.has(candidate.entityStoreId)) {
      seenEntityStoreIds.add(candidate.entityStoreId);

      const metadata: EntityAttachmentMetadata = {
        entityName: candidate.entityName,
        entityType: candidate.entityType,
        index: ENTITY_STORE_INDEX_PATTERN,
        ...(candidate.riskScore != null ? { riskScore: candidate.riskScore } : {}),
        ...(candidate.riskLevel != null ? { riskLevel: candidate.riskLevel } : {}),
      };

      attachments.push({
        type: SECURITY_ENTITY_ATTACHMENT_TYPE,
        attachmentId: candidate.entityStoreId,
        metadata,
      });
    }
  }

  return { attachments, skipped };
};

export const createEntityChatTranslator = ({
  entityAttachmentsEnabled,
}: {
  entityAttachmentsEnabled: boolean;
}): ChatAttachmentTranslator => ({
  id: 'security_solution.entity',
  supportedTypes: [SecurityAgentBuilderAttachments.entity],
  translate: async (attachments, ctx) => {
    if (!entityAttachmentsEnabled) {
      return {
        attachments: [],
        skipped: attachments.map((att) => ({
          id: att.id,
          type: att.type,
          reason: 'entity_attachments_disabled',
        })),
      };
    }

    const { candidates, skipped } = collectEntityCandidates(attachments);
    await resolveMissingEntityStoreIds(candidates, ctx);
    const built = buildEntityAttachments(candidates);

    return {
      attachments: built.attachments,
      skipped: [...skipped, ...built.skipped],
    };
  },
});
