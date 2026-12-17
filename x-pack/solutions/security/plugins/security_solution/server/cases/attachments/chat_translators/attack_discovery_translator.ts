/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isNonLocalIndexName } from '@kbn/es-query';
import {
  ATTACK_DISCOVERY_ADHOC_ALERTS_COMMON_INDEX_PREFIX,
  ATTACK_DISCOVERY_ALERTS_COMMON_INDEX_PREFIX,
  getOriginalAlertIds,
  replaceAnonymizedValuesWithOriginalValues,
  type Replacements,
} from '@kbn/elastic-assistant-common';
import { SECURITY_ATTACK_ATTACHMENT_TYPE } from '@kbn/cases-plugin/common';
import type {
  ChatAttachmentItem,
  ChatAttachmentTranslationContext,
  ChatAttachmentTranslator,
} from '@kbn/cases-plugin/server';
import { SecurityAgentBuilderAttachments } from '../../../../common/constants';
import {
  MAX_ATTACK_ATTACHMENT_ID_LENGTH,
  MAX_ATTACK_DETAILS_MARKDOWN_LENGTH,
  MAX_ATTACK_ENTITY_SUMMARY_MARKDOWN_LENGTH,
  MAX_ATTACK_INDEX_LENGTH,
  MAX_ATTACK_MITRE_ATTACK_TACTICS,
  MAX_ATTACK_MITRE_ATTACK_TACTIC_LENGTH,
  MAX_ATTACK_SUMMARY_MARKDOWN_LENGTH,
  MAX_ATTACK_TIMESTAMP_LENGTH,
  MAX_ATTACK_TITLE_LENGTH,
  type AttackAttachmentMetadata,
} from '../../../../common/cases/attachments/attack';

interface AttackDiscoveryAttachmentData {
  id: string;
  title: string;
  alert_ids?: string[];
  summary_markdown?: string;
  details_markdown?: string;
  entity_summary_markdown?: string;
  mitre_attack_tactics?: string[];
  timestamp?: string;
  replacements?: Replacements;
}

interface ParsedAttackAttachment {
  attachmentId: string;
  data: AttackDiscoveryAttachmentData;
}

interface ResolvedAttackIndex {
  index: string;
  riskScore?: number;
}

const truncate = (value: string, maxLength: number): string =>
  value.length <= maxLength ? value : value.slice(0, maxLength);

const sanitizeAttackRiskScore = (value: unknown): number | undefined => {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    return undefined;
  }
  return Math.round(value);
};

const snapshotText = (
  value: string | undefined,
  replacements: Replacements | undefined,
  maxLength: number
): string | undefined =>
  typeof value === 'string'
    ? truncate(
        replaceAnonymizedValuesWithOriginalValues({ messageContent: value, replacements }),
        maxLength
      )
    : undefined;

const getAttackIndices = (spaceId: string): string[] => [
  `${ATTACK_DISCOVERY_ALERTS_COMMON_INDEX_PREFIX}-${spaceId}`,
  `${ATTACK_DISCOVERY_ADHOC_ALERTS_COMMON_INDEX_PREFIX}-${spaceId}`,
];

const parseAttackAttachments = (attachments: readonly ChatAttachmentItem[]) => {
  const parsedAttacks: ParsedAttackAttachment[] = [];
  const skipped: Array<{ id: string; type: string; reason: string }> = [];

  for (const attachment of attachments) {
    const data = attachment.data as Partial<AttackDiscoveryAttachmentData> | undefined;
    const trimmedId = typeof data?.id === 'string' ? data.id.trim() : '';
    if (
      !data ||
      !trimmedId ||
      trimmedId.length > MAX_ATTACK_ATTACHMENT_ID_LENGTH ||
      typeof data.title !== 'string'
    ) {
      skipped.push({
        id: attachment.id,
        type: attachment.type,
        reason: 'invalid_attack_payload',
      });
    } else {
      parsedAttacks.push({
        attachmentId: attachment.id,
        data: {
          ...(data as AttackDiscoveryAttachmentData),
          id: trimmedId,
        },
      });
    }
  }

  return { parsedAttacks, skipped };
};

const resolveAttackIndices = async (
  parsedAttacks: readonly ParsedAttackAttachment[],
  ctx: ChatAttachmentTranslationContext
): Promise<Map<string, ResolvedAttackIndex>> => {
  const indexByAttackId = new Map<string, ResolvedAttackIndex>();
  try {
    const response = await ctx.esClient.search<Record<string, unknown>>({
      index: getAttackIndices(ctx.spaceId),
      ignore_unavailable: true,
      allow_no_indices: true,
      size: parsedAttacks.length,
      _source: ['kibana.alert.risk_score'],
      query: {
        ids: { values: parsedAttacks.map(({ data }) => data.id) },
      },
    });

    for (const hit of response.hits.hits) {
      if (
        hit._id &&
        hit._index &&
        hit._index.length <= MAX_ATTACK_INDEX_LENGTH &&
        !isNonLocalIndexName(hit._index)
      ) {
        const kibana = (hit._source?.kibana as { alert?: { risk_score?: unknown } } | undefined)
          ?.alert;
        const riskScore = sanitizeAttackRiskScore(kibana?.risk_score);
        indexByAttackId.set(hit._id, { index: hit._index, riskScore });
      }
    }
  } catch (error) {
    ctx.logger.warn(
      `Failed to resolve attack discovery indices for conversation ${ctx.conversationId}: ${
        error instanceof Error ? error.message : String(error)
      }`
    );
  }
  return indexByAttackId;
};

const buildAttackMetadata = (
  data: AttackDiscoveryAttachmentData,
  resolved: ResolvedAttackIndex,
  alertCount: number
): AttackAttachmentMetadata => {
  const summaryMarkdown = snapshotText(
    data.summary_markdown,
    data.replacements,
    MAX_ATTACK_SUMMARY_MARKDOWN_LENGTH
  );
  const detailsMarkdown = snapshotText(
    data.details_markdown,
    data.replacements,
    MAX_ATTACK_DETAILS_MARKDOWN_LENGTH
  );
  const entitySummaryMarkdown = snapshotText(
    data.entity_summary_markdown,
    data.replacements,
    MAX_ATTACK_ENTITY_SUMMARY_MARKDOWN_LENGTH
  );

  return {
    title: truncate(
      replaceAnonymizedValuesWithOriginalValues({
        messageContent: data.title,
        replacements: data.replacements,
      }),
      MAX_ATTACK_TITLE_LENGTH
    ),
    alertCount,
    index: resolved.index,
    ...(summaryMarkdown != null ? { summaryMarkdown } : {}),
    ...(detailsMarkdown != null ? { detailsMarkdown } : {}),
    ...(entitySummaryMarkdown != null ? { entitySummaryMarkdown } : {}),
    ...(Array.isArray(data.mitre_attack_tactics)
      ? {
          mitreAttackTactics: data.mitre_attack_tactics
            .filter((tactic): tactic is string => typeof tactic === 'string')
            .slice(0, MAX_ATTACK_MITRE_ATTACK_TACTICS)
            .map((tactic) => truncate(tactic, MAX_ATTACK_MITRE_ATTACK_TACTIC_LENGTH)),
        }
      : {}),
    ...(typeof data.timestamp === 'string'
      ? { timestamp: truncate(data.timestamp, MAX_ATTACK_TIMESTAMP_LENGTH) }
      : {}),
    ...(resolved.riskScore != null ? { riskScore: resolved.riskScore } : {}),
  };
};

export const createAttackDiscoveryChatTranslator = ({
  attackAttachmentsEnabled,
}: {
  attackAttachmentsEnabled: boolean;
}): ChatAttachmentTranslator => ({
  id: 'security_solution.attack_discovery',
  supportedTypes: [SecurityAgentBuilderAttachments.attackDiscovery],
  translate: async (attachments, ctx) => {
    const { parsedAttacks, skipped } = parseAttackAttachments(attachments);
    if (parsedAttacks.length === 0) {
      return { attachments: [], skipped };
    }

    const indexByAttackId = attackAttachmentsEnabled
      ? await resolveAttackIndices(parsedAttacks, ctx)
      : new Map<string, ResolvedAttackIndex>();

    const translated = [];
    const seenAttackIds = new Set<string>();

    for (const { attachmentId, data } of parsedAttacks) {
      const originalAlertIds = [
        ...new Set(
          getOriginalAlertIds({
            alertIds: Array.isArray(data.alert_ids) ? data.alert_ids : [],
            replacements: data.replacements,
          })
        ),
      ];

      const resolved = attackAttachmentsEnabled ? indexByAttackId.get(data.id) : undefined;
      const shouldAttachAttack = Boolean(resolved && !seenAttackIds.has(data.id));

      if (shouldAttachAttack && resolved) {
        seenAttackIds.add(data.id);
        translated.push({
          type: SECURITY_ATTACK_ATTACHMENT_TYPE,
          attachmentId: data.id,
          metadata: buildAttackMetadata(data, resolved, originalAlertIds.length),
        });
      } else if (!attackAttachmentsEnabled) {
        skipped.push({
          id: attachmentId,
          type: SecurityAgentBuilderAttachments.attackDiscovery,
          reason: 'attack_attachments_disabled_alerts_extrapolated',
        });
      } else if (!resolved) {
        skipped.push({
          id: attachmentId,
          type: SecurityAgentBuilderAttachments.attackDiscovery,
          reason: 'attack_index_not_found_alerts_extrapolated',
        });
      }

      if (originalAlertIds.length > 0) {
        ctx.addAlertCandidates(
          originalAlertIds.map((alertId) => ({
            id: alertId,
            ...(shouldAttachAttack ? { sourceAttachmentId: data.id } : {}),
          }))
        );
      }
    }

    return { attachments: translated, skipped };
  },
});
