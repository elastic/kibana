/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { chunk } from 'lodash';
import { isNonLocalIndexName } from '@kbn/es-query';
import { SECURITY_EVENT_ATTACHMENT_TYPE } from '@kbn/cases-plugin/common';
import type {
  ChatAlertCandidate,
  ChatAttachmentTranslationContext,
  ChatAttachmentTranslator,
} from '@kbn/cases-plugin/server';
import { SecurityAgentBuilderAttachments } from '../../../../common/constants';

const EVENT_VERIFICATION_BATCH_SIZE = 200;

interface SseAlertRef {
  alert_id?: unknown;
  index?: unknown;
}

interface SseEventRef {
  event_id?: unknown;
  source_index?: unknown;
}

interface SsePayload {
  alerts?: unknown;
  events?: unknown;
}

interface EventCandidate {
  id: string;
  index: string;
}

const extractSseAlertCandidates = (rawAlerts: readonly SseAlertRef[]): ChatAlertCandidate[] => {
  const candidates: ChatAlertCandidate[] = [];
  for (const rawAlert of rawAlerts) {
    const id = typeof rawAlert?.alert_id === 'string' ? rawAlert.alert_id.trim() : '';
    const index = typeof rawAlert?.index === 'string' ? rawAlert.index.trim() : '';
    if (id && (!index || !isNonLocalIndexName(index))) {
      candidates.push({ id, ...(index ? { index } : {}) });
    }
  }
  return candidates;
};

const collectSseEventCandidates = (
  rawEvents: readonly SseEventRef[],
  eventCandidates: Map<string, EventCandidate>
): void => {
  for (const rawEvent of rawEvents) {
    const id = typeof rawEvent?.event_id === 'string' ? rawEvent.event_id.trim() : '';
    const index = typeof rawEvent?.source_index === 'string' ? rawEvent.source_index.trim() : '';
    if (id && index && !isNonLocalIndexName(index)) {
      eventCandidates.set(`${index}::${id}`, { id, index });
    }
  }
};

const groupEventIdsByIndex = (
  eventCandidates: ReadonlyMap<string, EventCandidate>
): Map<string, string[]> => {
  const eventsByIndex = new Map<string, string[]>();
  for (const { id, index } of eventCandidates.values()) {
    const ids = eventsByIndex.get(index);
    if (ids) {
      ids.push(id);
    } else {
      eventsByIndex.set(index, [id]);
    }
  }
  return eventsByIndex;
};

const verifyLocalEventCandidates = async (
  eventCandidates: ReadonlyMap<string, EventCandidate>,
  ctx: ChatAttachmentTranslationContext
): Promise<{ verifiedIds: string[]; verifiedIndices: string[] }> => {
  const eventsByIndex = groupEventIdsByIndex(eventCandidates);
  const verifiedIds: string[] = [];
  const verifiedIndices: string[] = [];

  for (const [index, ids] of eventsByIndex.entries()) {
    for (const batch of chunk(ids, EVENT_VERIFICATION_BATCH_SIZE)) {
      try {
        const response = await ctx.esClient.search({
          index,
          ignore_unavailable: true,
          allow_no_indices: true,
          size: batch.length,
          _source: false,
          query: { ids: { values: batch } },
        });
        for (const hit of response.hits.hits) {
          if (hit._id && hit._index && !isNonLocalIndexName(hit._index)) {
            verifiedIds.push(hit._id);
            verifiedIndices.push(hit._index);
          }
        }
      } catch (error) {
        ctx.logger.warn(
          `Failed to verify SSE events in ${index} for conversation ${ctx.conversationId}: ${
            error instanceof Error ? error.message : String(error)
          }`
        );
      }
    }
  }

  return { verifiedIds, verifiedIndices };
};

/**
 * Translates `security.significant_security_event` attachments into Cases alert candidates
 * (`security.alert`) and verified local event attachments (`security.event`).
 */
export const significantSecurityEventChatTranslator: ChatAttachmentTranslator = {
  id: 'security_solution.significant_security_event',
  supportedTypes: [SecurityAgentBuilderAttachments.significantSecurityEvent],
  translate: async (attachments, ctx) => {
    const eventCandidates = new Map<string, EventCandidate>();

    for (const attachment of attachments) {
      const payload = attachment.data as SsePayload | undefined;
      if (payload && typeof payload === 'object') {
        if (Array.isArray(payload.alerts)) {
          const alertCandidates = extractSseAlertCandidates(payload.alerts as SseAlertRef[]);
          if (alertCandidates.length > 0) {
            ctx.addAlertCandidates(alertCandidates);
          }
        }

        if (Array.isArray(payload.events)) {
          collectSseEventCandidates(payload.events as SseEventRef[], eventCandidates);
        }
      }
    }

    if (eventCandidates.size === 0) {
      return { attachments: [] };
    }

    // Verify local event documents exist and are readable by the current user so Cases'
    // `ensureDocumentsExist` check does not fail the entire bulk_create.
    const { verifiedIds, verifiedIndices } = await verifyLocalEventCandidates(eventCandidates, ctx);
    if (verifiedIds.length === 0) {
      return { attachments: [] };
    }

    return {
      attachments: [
        {
          type: SECURITY_EVENT_ATTACHMENT_TYPE,
          attachmentId: verifiedIds,
          metadata: { index: verifiedIndices },
        },
      ],
    };
  },
};
