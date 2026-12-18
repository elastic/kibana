/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { castArray, chunk } from 'lodash';
import { SECURITY_ENTITY_ATTACHMENT_TYPE, trimAndTruncate } from '@kbn/cases-plugin/common';
import type {
  ChatAttachmentItem,
  ChatAttachmentTranslationContext,
  ChatAttachmentTranslator,
} from '@kbn/cases-plugin/server';
import { EntityType } from '@kbn/entity-store/common';
import { ENTITY_LATEST, getEntitiesAlias } from '@kbn/entity-store/server';
import { SecurityAgentBuilderAttachments } from '../../../../common/constants';
import {
  MAX_ENTITY_ATTACHMENT_ID_LENGTH,
  MAX_ENTITY_NAME_LENGTH,
  MAX_ENTITY_RISK_LEVEL_LENGTH,
  MAX_ENTITY_RISK_SCORE,
  MIN_ENTITY_RISK_SCORE,
  type EntityAttachmentMetadata,
} from '../../../../common/cases/attachments/entity';
import { ENTITY_STORE_INDEX_PATTERN } from '../../../../common/entity_analytics/entity_store/constants';

const ENTITY_RESOLUTION_BATCH_SIZE = 50;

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
  entityType: EntityAttachmentMetadata['entityType'];
  entityName: string;
  entityStoreId?: string;
  riskScore?: number;
  riskLevel?: string;
}

const isValidEntityType = (value: unknown): value is EntityAttachmentMetadata['entityType'] =>
  EntityType.safeParse(value).success;

const sanitizeEntityStoreId = (value: unknown): string | undefined => {
  if (typeof value !== 'string') {
    return undefined;
  }
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > MAX_ENTITY_ATTACHMENT_ID_LENGTH) {
    return undefined;
  }
  return trimmed;
};

const sanitizeRiskScore = (value: unknown): number | undefined => {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return undefined;
  }
  return Math.min(MAX_ENTITY_RISK_SCORE, Math.max(MIN_ENTITY_RISK_SCORE, value));
};

const sanitizeRiskLevel = (value: unknown): string | undefined => {
  if (typeof value !== 'string') {
    return undefined;
  }
  const trimmed = value.trim();
  return trimAndTruncate(trimmed, MAX_ENTITY_RISK_LEVEL_LENGTH);
};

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
  const rawName = item.identifier.trim();
  if (!rawName) {
    return null;
  }
  return {
    attachmentId,
    entityType: item.identifierType,
    entityName: rawName,
    entityStoreId: sanitizeEntityStoreId(item.entityStoreId),
    riskScore: sanitizeRiskScore(item.riskStats?.calculated_score_norm),
    riskLevel: sanitizeRiskLevel(item.riskStats?.calculated_level),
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

const entityLookupKey = (entityType: string, entityName: string): string =>
  `${entityType}::${entityName}`;

/**
 * Per-type field that holds the identifier of a legacy attachment (same mapping as the chat entity
 * renderer): a local user's `entity.name` is a `user.name@host.name` composite, so `entity.name`
 * cannot be used here.
 */
const getIdentityField = (
  entityType: string
): 'host.name' | 'user.name' | 'service.name' | 'entity.id' => {
  switch (entityType) {
    case 'host':
      return 'host.name';
    case 'user':
      return 'user.name';
    case 'service':
      return 'service.name';
    default:
      return 'entity.id';
  }
};

interface EntityResolutionSource {
  entity?: { id?: string; type?: string };
  // Identity fields can be multi-valued (e.g. a renamed host keeps its old names).
  host?: { name?: string | string[] };
  user?: { name?: string | string[] };
  service?: { name?: string | string[] };
}

/** The identifier(s) a stored entity is looked up by, mirroring {@link getIdentityField}. */
const getStoredIdentity = (source: EntityResolutionSource): string | string[] | undefined => {
  switch (source.entity?.type) {
    case 'host':
      return source.host?.name;
    case 'user':
      return source.user?.name;
    case 'service':
      return source.service?.name;
    default:
      // For generic entities the identifier is the entity id itself.
      return source.entity?.id;
  }
};

const buildEntityResolutionQuery = (batch: readonly EntityCandidate[]) => ({
  bool: {
    should: batch.map((candidate) => ({
      bool: {
        filter: [
          { term: { 'entity.type': candidate.entityType } },
          { term: { [getIdentityField(candidate.entityType)]: candidate.entityName } },
        ],
      },
    })),
    minimum_should_match: 1,
  },
});

const addResolvedEntityIds = (
  resolvedMap: Map<string, string>,
  source: EntityResolutionSource | undefined
): void => {
  const entityType = source?.entity?.type;
  const validId = sanitizeEntityStoreId(source?.entity?.id);
  if (source && validId && entityType) {
    for (const name of castArray(getStoredIdentity(source) ?? [])) {
      resolvedMap.set(entityLookupKey(entityType, name), validId);
    }
  }
};

const resolveMissingEntityStoreIds = async (
  candidates: readonly EntityCandidate[],
  ctx: ChatAttachmentTranslationContext
): Promise<Map<string, string>> => {
  const resolvedMap = new Map<string, string>();
  const unresolvedByKey = new Map<string, EntityCandidate>();

  for (const candidate of candidates) {
    if (!candidate.entityStoreId) {
      unresolvedByKey.set(entityLookupKey(candidate.entityType, candidate.entityName), candidate);
    }
  }

  for (const batch of chunk([...unresolvedByKey.values()], ENTITY_RESOLUTION_BATCH_SIZE)) {
    try {
      const response = await ctx.esClient.search<EntityResolutionSource>({
        // Latest-entities alias of the current space only: `.entities.*` also matches other
        // spaces and history indices, and the current user's ES client does not enforce Spaces.
        index: getEntitiesAlias(ENTITY_LATEST, ctx.spaceId),
        ignore_unavailable: true,
        allow_no_indices: true,
        size: batch.length,
        _source: ['entity.id', 'entity.type', 'host.name', 'user.name', 'service.name'],
        query: buildEntityResolutionQuery(batch),
      });

      for (const hit of response.hits.hits) {
        addResolvedEntityIds(resolvedMap, hit._source);
      }
    } catch (error) {
      ctx.logger.warn(
        `Failed to resolve missing entityStoreIds for conversation ${ctx.conversationId}: ${
          error instanceof Error ? error.message : String(error)
        }`
      );
    }
  }

  return resolvedMap;
};

const buildEntityAttachments = (
  candidates: readonly EntityCandidate[],
  resolvedIds: ReadonlyMap<string, string>
) => {
  const attachments = [];
  const skipped: Array<{ id: string; type: string; reason: string }> = [];
  const seenEntityStoreIds = new Set<string>();

  for (const candidate of candidates) {
    const entityStoreId =
      candidate.entityStoreId ??
      resolvedIds.get(entityLookupKey(candidate.entityType, candidate.entityName));

    if (!entityStoreId) {
      skipped.push({
        id: candidate.attachmentId,
        type: SecurityAgentBuilderAttachments.entity,
        reason: 'missing_entity_store_id',
      });
    } else if (!seenEntityStoreIds.has(entityStoreId)) {
      seenEntityStoreIds.add(entityStoreId);

      const metadata: EntityAttachmentMetadata = {
        entityName:
          trimAndTruncate(candidate.entityName, MAX_ENTITY_NAME_LENGTH) ?? candidate.entityName,
        entityType: candidate.entityType,
        index: ENTITY_STORE_INDEX_PATTERN,
        ...(candidate.riskScore != null ? { riskScore: candidate.riskScore } : {}),
        ...(candidate.riskLevel != null ? { riskLevel: candidate.riskLevel } : {}),
      };

      attachments.push({
        type: SECURITY_ENTITY_ATTACHMENT_TYPE,
        attachmentId: entityStoreId,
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
    const resolvedIds = await resolveMissingEntityStoreIds(candidates, ctx);
    const built = buildEntityAttachments(candidates, resolvedIds);

    return {
      attachments: built.attachments,
      skipped: [...skipped, ...built.skipped],
    };
  },
});
