/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { chunk } from 'lodash';
import { isNonLocalIndexName } from '@kbn/es-query';
import { ALERT_RULE_NAME, ALERT_RULE_UUID, ALERT_WORKFLOW_TAGS } from '@kbn/rule-data-utils';
import { SECURITY_ALERT_ATTACHMENT_TYPE } from '@kbn/cases-plugin/common';
import type {
  ChatAlertCandidate,
  ChatAlertFinalizer,
  ChatAttachmentItem,
  ChatAttachmentTranslationContext,
  ChatAttachmentTranslator,
} from '@kbn/cases-plugin/server';
import { SecurityAgentBuilderAttachments } from '../../../../common/constants';
import { getAlertsIndex } from '../../../../common/entity_analytics/utils';

const ALERT_LOOKUP_BATCH_SIZE = 200;

const firstString = (value: unknown): string | undefined => {
  if (typeof value === 'string' && value.trim().length > 0) {
    return value.trim();
  }
  if (Array.isArray(value) && typeof value[0] === 'string' && value[0].trim().length > 0) {
    return value[0].trim();
  }
  return undefined;
};

const getNestedValue = (obj: Record<string, unknown>, dottedKey: string): unknown => {
  if (dottedKey in obj) {
    return obj[dottedKey];
  }
  return dottedKey.split('.').reduce<unknown>((curr, part) => {
    if (curr && typeof curr === 'object' && part in (curr as Record<string, unknown>)) {
      return (curr as Record<string, unknown>)[part];
    }
    return undefined;
  }, obj);
};

const filterNonEmptyStrings = (value: unknown): string[] =>
  Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    : [];

/** Parses a `security.alert` JSON string payload into an alert candidate, or `null` if prose-only. */
export const parseSecurityAlertCandidate = (data: unknown): ChatAlertCandidate | null => {
  const alertStr = (data as { alert?: unknown } | undefined)?.alert;
  if (typeof alertStr !== 'string') {
    return null;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(alertStr);
  } catch {
    return null;
  }

  if (!parsed || typeof parsed !== 'object') {
    return null;
  }

  const record = parsed as Record<string, unknown>;
  const id = firstString(record._id);
  if (!id) {
    return null;
  }

  const index = firstString(record._index);
  if (index && isNonLocalIndexName(index)) {
    return null;
  }

  const ruleId =
    firstString(getNestedValue(record, ALERT_RULE_UUID)) ??
    firstString(getNestedValue(record, 'kibana.alert.rule.id'));
  const ruleName = firstString(getNestedValue(record, ALERT_RULE_NAME));

  return {
    id,
    ...(index ? { index } : {}),
    ...(ruleId || ruleName ? { rule: { id: ruleId ?? null, name: ruleName ?? null } } : {}),
  };
};

const resolveAlertsByTags = async (
  tags: readonly string[],
  alertsIndex: string,
  ctx: ChatAttachmentTranslationContext
): Promise<ChatAlertCandidate[]> => {
  try {
    const response = await ctx.esClient.search<Record<string, unknown>>({
      index: alertsIndex,
      ignore_unavailable: true,
      allow_no_indices: true,
      size: 1000,
      sort: [{ '@timestamp': { order: 'desc' } }],
      _source: [ALERT_RULE_UUID, ALERT_RULE_NAME],
      query: {
        bool: {
          filter: [{ terms: { [ALERT_WORKFLOW_TAGS]: [...tags] } }],
        },
      },
    });

    const tagCandidates: ChatAlertCandidate[] = [];
    for (const hit of response.hits.hits) {
      if (hit._id && hit._index && !isNonLocalIndexName(hit._index)) {
        const src = hit._source ?? {};
        const ruleId = firstString(getNestedValue(src, ALERT_RULE_UUID));
        const ruleName = firstString(getNestedValue(src, ALERT_RULE_NAME));
        tagCandidates.push({
          id: hit._id,
          index: hit._index,
          ...(ruleId || ruleName ? { rule: { id: ruleId ?? null, name: ruleName ?? null } } : {}),
        });
      }
    }
    return tagCandidates;
  } catch (error) {
    ctx.logger.warn(
      `Failed to resolve security.alerts tags [${tags.join(', ')}] in ${alertsIndex}: ${
        error instanceof Error ? error.message : String(error)
      }`
    );
    return [];
  }
};

const translateAlertListAttachment = async (
  attachment: ChatAttachmentItem,
  alertsIndex: string,
  ctx: ChatAttachmentTranslationContext
): Promise<{ id: string; type: string; reason: string } | null> => {
  const data = attachment.data as { alertIds?: unknown; tags?: unknown } | undefined;
  const alertIds = filterNonEmptyStrings(data?.alertIds);
  const tags = filterNonEmptyStrings(data?.tags);

  if (alertIds.length === 0 && tags.length === 0) {
    return {
      id: attachment.id,
      type: attachment.type,
      reason: 'empty_alerts_payload',
    };
  }

  if (alertIds.length > 0) {
    ctx.addAlertCandidates(alertIds.map((id) => ({ id: id.trim() })));
  }

  if (tags.length > 0) {
    const tagCandidates = await resolveAlertsByTags(tags, alertsIndex, ctx);
    if (tagCandidates.length > 0) {
      ctx.addAlertCandidates(tagCandidates);
    }
  }

  return null;
};

export const securityAlertsChatTranslator: ChatAttachmentTranslator = {
  id: 'security_solution.alerts',
  supportedTypes: [SecurityAgentBuilderAttachments.alert, SecurityAgentBuilderAttachments.alerts],
  translate: async (attachments, ctx) => {
    const skipped: Array<{ id: string; type: string; reason: string }> = [];
    const alertsIndex = getAlertsIndex(ctx.spaceId);

    for (const attachment of attachments) {
      if (attachment.type === SecurityAgentBuilderAttachments.alert) {
        const candidate = parseSecurityAlertCandidate(attachment.data);
        if (!candidate) {
          skipped.push({
            id: attachment.id,
            type: attachment.type,
            reason: 'unparseable_or_non_local_alert',
          });
        } else {
          ctx.addAlertCandidates([candidate]);
        }
      } else if (attachment.type === SecurityAgentBuilderAttachments.alerts) {
        const skippedItem = await translateAlertListAttachment(attachment, alertsIndex, ctx);
        if (skippedItem) {
          skipped.push(skippedItem);
        }
      }
    }

    // Alert attachments are emitted in one deduplicated pass by `finalizeSecurityAlertCandidates`.
    return { attachments: [], skipped };
  },
};

interface MergedAlertMeta {
  index?: string;
  rule?: { id?: string | null; name?: string | null } | null;
  sourceAttachmentIds: Set<string>;
}

interface ResolvedAlertRecord {
  id: string;
  index: string;
  rule?: { id?: string | null; name?: string | null };
  sourceAttachmentIds: string[];
}

const mergeAlertCandidatesById = (
  candidates: readonly ChatAlertCandidate[]
): Map<string, MergedAlertMeta> => {
  const mergedById = new Map<string, MergedAlertMeta>();

  for (const candidate of candidates) {
    const id = candidate.id?.trim();
    if (id && (!candidate.index || !isNonLocalIndexName(candidate.index))) {
      const existing = mergedById.get(id);
      if (existing) {
        existing.index = existing.index ?? candidate.index;
        existing.rule = existing.rule ?? candidate.rule;
        if (candidate.sourceAttachmentId) {
          existing.sourceAttachmentIds.add(candidate.sourceAttachmentId);
        }
      } else {
        const sourceAttachmentIds = new Set<string>();
        if (candidate.sourceAttachmentId) {
          sourceAttachmentIds.add(candidate.sourceAttachmentId);
        }
        mergedById.set(id, {
          index: candidate.index,
          rule: candidate.rule,
          sourceAttachmentIds,
        });
      }
    }
  }

  return mergedById;
};

const collectAlertSearchIndices = (
  mergedById: ReadonlyMap<string, MergedAlertMeta>,
  spaceId: string
): string[] => {
  const searchIndices = new Set<string>([getAlertsIndex(spaceId)]);
  for (const entry of mergedById.values()) {
    if (entry.index && !isNonLocalIndexName(entry.index)) {
      searchIndices.add(entry.index);
    }
  }
  return [...searchIndices];
};

const fetchResolvedAlertBatch = async ({
  idBatch,
  searchIndices,
  mergedById,
  resolvedById,
  ctx,
}: {
  idBatch: readonly string[];
  searchIndices: readonly string[];
  mergedById: ReadonlyMap<string, MergedAlertMeta>;
  resolvedById: Map<string, ResolvedAlertRecord>;
  ctx: Parameters<ChatAlertFinalizer>[1];
}): Promise<void> => {
  try {
    const response = await ctx.esClient.search<Record<string, unknown>>({
      index: [...searchIndices],
      ignore_unavailable: true,
      allow_no_indices: true,
      size: idBatch.length,
      _source: [ALERT_RULE_UUID, ALERT_RULE_NAME],
      query: { ids: { values: [...idBatch] } },
    });

    for (const hit of response.hits.hits) {
      if (hit._id && hit._index && !isNonLocalIndexName(hit._index) && !resolvedById.has(hit._id)) {
        const meta = mergedById.get(hit._id);
        const src = hit._source ?? {};
        const ruleId = firstString(getNestedValue(src, ALERT_RULE_UUID)) ?? meta?.rule?.id ?? null;
        const ruleName =
          firstString(getNestedValue(src, ALERT_RULE_NAME)) ?? meta?.rule?.name ?? null;

        resolvedById.set(hit._id, {
          id: hit._id,
          index: hit._index,
          ...(ruleId || ruleName ? { rule: { id: ruleId, name: ruleName } } : {}),
          sourceAttachmentIds: meta ? [...meta.sourceAttachmentIds] : [],
        });
      }
    }
  } catch (error) {
    ctx.logger.warn(
      `Failed to resolve alert batch (${idBatch.length} ids) for conversation ${ctx.conversationId}: ${
        error instanceof Error ? error.message : String(error)
      }`
    );
  }
};

const groupResolvedAlerts = (records: readonly ResolvedAlertRecord[]) => {
  // Group by (rule.id, rule.name, sorted sourceAttachmentIds) so each emitted `security.alert`
  // attachment carries an accurate rule label and source link while keeping bulk_create small.
  const groups = new Map<string, ResolvedAlertRecord[]>();
  for (const record of records) {
    const sourceKey = [...record.sourceAttachmentIds].sort().join(',');
    const groupKey = `${record.rule?.id ?? ''}::${record.rule?.name ?? ''}::${sourceKey}`;
    const bucket = groups.get(groupKey);
    if (bucket) {
      bucket.push(record);
    } else {
      groups.set(groupKey, [record]);
    }
  }

  return [...groups.values()].map((groupRecords) => {
    const first = groupRecords[0];
    return {
      type: SECURITY_ALERT_ATTACHMENT_TYPE,
      attachmentId: groupRecords.map((record) => record.id),
      metadata: {
        index: groupRecords.map((record) => record.index),
        ...(first.rule ? { rule: first.rule } : {}),
        ...(first.sourceAttachmentIds.length > 0
          ? { sourceAttachmentIds: first.sourceAttachmentIds }
          : {}),
      },
    };
  });
};

/**
 * Deduplicates alert candidates collected across all translators, verifies local existence and
 * current-user readability via ES `ids` search, resolves concrete `_index` and rule metadata,
 * and builds rule/source-grouped `security.alert` unified attachments.
 */
export const finalizeSecurityAlertCandidates: ChatAlertFinalizer = async (candidates, ctx) => {
  const mergedById = mergeAlertCandidatesById(candidates);
  if (mergedById.size === 0) {
    return { attachments: [], truncatedCount: 0 };
  }

  const searchIndices = collectAlertSearchIndices(mergedById, ctx.spaceId);
  const resolvedById = new Map<string, ResolvedAlertRecord>();
  const allIds = [...mergedById.keys()];

  for (const idBatch of chunk(allIds, ALERT_LOOKUP_BATCH_SIZE)) {
    await fetchResolvedAlertBatch({ idBatch, searchIndices, mergedById, resolvedById, ctx });
  }

  const orderedResolved = allIds
    .map((id) => resolvedById.get(id))
    .filter((record): record is ResolvedAlertRecord => record !== undefined);

  const truncatedCount = Math.max(0, orderedResolved.length - ctx.maxAlerts);
  const withinBudget = orderedResolved.slice(0, ctx.maxAlerts);

  return {
    attachments: groupResolvedAlerts(withinBudget),
    truncatedCount,
  };
};
