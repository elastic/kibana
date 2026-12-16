/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  DASHBOARD_ATTACHMENT_TYPE,
  DASHBOARD_SO_TYPE,
  DISCOVER_SESSION_ATTACHMENT_TYPE,
  DISCOVER_SESSION_SO_TYPE,
  MAX_TITLE_LENGTH,
} from '../../../common/constants';
import type {
  ChatAttachmentTranslator,
  ChatAttachmentTranslatorRegistry,
} from '../chat_attachment_translator_registry';
import type {
  SkippedChatAttachment,
  TranslatedCaseAttachment,
} from '../../../common/types/api/chat_translation';
import { investigationSubjectChatTranslator } from './investigation_subject_translator';
import { significantSecurityEventChatTranslator } from './significant_security_event_translator';

const DISCOVER_SESSION_AB_TYPE = 'discover.session';
const DASHBOARD_STATE_AB_TYPE = 'platform.dashboard.dashboard_state';

const extractSavedObjectRef = (
  data: unknown,
  candidateIdKeys: readonly string[]
): { id: string; title: string } | null => {
  if (!data || typeof data !== 'object') {
    return null;
  }
  const record = data as Record<string, unknown>;
  let id: string | undefined;
  for (const key of candidateIdKeys) {
    const val = record[key];
    if (typeof val === 'string' && val.trim().length > 0) {
      id = val.trim();
      break;
    }
  }
  if (!id) {
    return null;
  }
  const rawTitle = typeof record.title === 'string' ? record.title.trim() : '';
  const title = rawTitle ? rawTitle.slice(0, MAX_TITLE_LENGTH) : id.slice(0, MAX_TITLE_LENGTH);
  return { id, title };
};

export const platformChatAttachmentsTranslator: ChatAttachmentTranslator = {
  id: 'cases.platform',
  supportedTypes: [DISCOVER_SESSION_AB_TYPE, DASHBOARD_STATE_AB_TYPE],
  translate: async (attachments) => {
    const translated: TranslatedCaseAttachment[] = [];
    const skipped: SkippedChatAttachment[] = [];
    const seenKeys = new Set<string>();

    for (const attachment of attachments) {
      if (attachment.type === DISCOVER_SESSION_AB_TYPE) {
        const ref = extractSavedObjectRef(attachment.data, ['savedSearchId', 'searchId', 'id']);
        if (!ref) {
          skipped.push({
            id: attachment.id,
            type: attachment.type,
            reason: 'missing_saved_object_id',
          });
        } else {
          const key = `${DISCOVER_SESSION_ATTACHMENT_TYPE}:${ref.id}`;
          if (!seenKeys.has(key)) {
            seenKeys.add(key);
            translated.push({
              type: DISCOVER_SESSION_ATTACHMENT_TYPE,
              attachmentId: ref.id,
              metadata: { title: ref.title, soType: DISCOVER_SESSION_SO_TYPE },
            });
          }
        }
      } else if (attachment.type === DASHBOARD_STATE_AB_TYPE) {
        const ref = extractSavedObjectRef(attachment.data, ['dashboardId', 'id']);
        if (!ref) {
          skipped.push({
            id: attachment.id,
            type: attachment.type,
            reason: 'missing_saved_object_id',
          });
        } else {
          const key = `${DASHBOARD_ATTACHMENT_TYPE}:${ref.id}`;
          if (!seenKeys.has(key)) {
            seenKeys.add(key);
            translated.push({
              type: DASHBOARD_ATTACHMENT_TYPE,
              attachmentId: ref.id,
              metadata: { title: ref.title, soType: DASHBOARD_SO_TYPE },
            });
          }
        }
      }
    }

    return { attachments: translated, skipped };
  },
};

export const registerPlatformChatAttachmentTranslators = (
  registry: ChatAttachmentTranslatorRegistry
): void => {
  registry.registerTranslator(platformChatAttachmentsTranslator);
  registry.registerTranslator(investigationSubjectChatTranslator);
  registry.registerTranslator(significantSecurityEventChatTranslator);
};
