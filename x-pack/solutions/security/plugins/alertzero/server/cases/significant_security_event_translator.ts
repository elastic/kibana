/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isNonLocalIndexName } from '@kbn/es-query';
import { SECURITY_EVENT_ATTACHMENT_TYPE } from '@kbn/cases-plugin/common';
import type { ChatAttachmentTranslator } from '@kbn/cases-plugin/server';

const SIGNIFICANT_SECURITY_EVENT_AB_TYPE = 'security.significant_security_event';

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

/**
 * Translates AlertZero `security.significant_security_event` attachments into Cases alert
 * candidates (`security.alert`) and verified local event attachments (`security.event`).
 */
export const significantSecurityEventChatTranslator: ChatAttachmentTranslator = {
  id: 'alertzero.significant_security_event',
  supportedTypes: [SIGNIFICANT_SECURITY_EVENT_AB_TYPE],
  translate: async (attachments, ctx) => {
    const eventCandidates = new Map<string, { id: string; index: string }>();

    for (const attachment of attachments) {
      const payload = attachment.data as SsePayload | undefined;
      if (!payload || typeof payload !== 'object') {
        continue;
      }

      if (Array.isArray(payload.alerts)) {
        const alertCandidates = [];
        for (const rawAlert of payload.alerts as SseAlertRef[]) {
          const id = typeof rawAlert?.alert_id === 'string' ? rawAlert.alert_id.trim() : '';
          const index = typeof rawAlert?.index === 'string' ? rawAlert.index.trim() : '';
          if (!id || (index && isNonLocalIndexName(index))) {
            continue;
          }
          alertCandidates.push({ id, ...(index ? { index } : {}) });
        }
        if (alertCandidates.length > 0) {
          ctx.addAlertCandidates(alertCandidates);
        }
      }

      if (Array.isArray(payload.events)) {
        for (const rawEvent of payload.events as SseEventRef[]) {
          const id = typeof rawEvent?.event_id === 'string' ? rawEvent.event_id.trim() : '';
          const index =
            typeof rawEvent?.source_index === 'string' ? rawEvent.source_index.trim() : '';
          if (!id || !index || isNonLocalIndexName(index)) {
            continue;
          }
          eventCandidates.set(`${index}::${id}`, { id, index });
        }
      }
    }

    if (eventCandidates.size === 0) {
      return { attachments: [] };
    }

    // Verify local event documents exist and are readable by the current user so Cases'
    // `ensureDocumentsExist` check does not fail the entire bulk_create.
    const eventsByIndex = new Map<string, string[]>();
    for (const { id, index } of eventCandidates.values()) {
      const ids = eventsByIndex.get(index);
      if (ids) {
        ids.push(id);
      } else {
        eventsByIndex.set(index, [id]);
      }
    }

    const verifiedIds: string[] = [];
    const verifiedIndices: string[] = [];

    for (const [index, ids] of eventsByIndex.entries()) {
      try {
        const response = await ctx.esClient.search({
          index,
          ignore_unavailable: true,
          allow_no_indices: true,
          size: ids.length,
          _source: false,
          query: { ids: { values: ids } },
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
