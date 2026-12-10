/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SECURITY_ENTITY_ATTACHMENT_TYPE } from '@kbn/cases-plugin/common';
import type { ChatAttachmentTranslator } from '@kbn/cases-plugin/server';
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

export const createEntityChatTranslator = ({
  entityAttachmentsEnabled,
}: {
  entityAttachmentsEnabled: boolean;
}): ChatAttachmentTranslator => ({
  id: 'security_solution.entity',
  supportedTypes: [SecurityAgentBuilderAttachments.entity],
  translate: async (attachments, ctx) => {
    const skipped: Array<{ id: string; type: string; reason: string }> = [];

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

    const candidates: Array<{
      attachmentId: string;
      entityType: EntityType;
      entityName: string;
      entityStoreId?: string;
      riskScore?: number;
      riskLevel?: string;
    }> = [];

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
          if (isValidEntityType(item.identifierType) && typeof item.identifier === 'string') {
            const entityName = item.identifier.trim();
            if (entityName) {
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

              candidates.push({
                attachmentId: attachment.id,
                entityType: item.identifierType,
                entityName,
                entityStoreId,
                riskScore,
                riskLevel,
              });
            }
          }
        }
      }
    }

    // Best-effort ES lookup for legacy payloads missing `entityStoreId`.
    const unresolved = candidates.filter((c) => !c.entityStoreId);
    if (unresolved.length > 0) {
      try {
        const shouldClauses = unresolved.map((c) => ({
          bool: {
            filter: [
              { term: { 'entity.type': c.entityType } },
              { term: { 'entity.name': c.entityName } },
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

        for (const c of unresolved) {
          c.entityStoreId = resolvedMap.get(`${c.entityType}::${c.entityName}`);
        }
      } catch (error) {
        ctx.logger.warn(
          `Failed to resolve missing entityStoreIds for conversation ${ctx.conversationId}: ${
            error instanceof Error ? error.message : String(error)
          }`
        );
      }
    }

    const translated = [];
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

        translated.push({
          type: SECURITY_ENTITY_ATTACHMENT_TYPE,
          attachmentId: candidate.entityStoreId,
          metadata,
        });
      }
    }

    return { attachments: translated, skipped };
  },
});
