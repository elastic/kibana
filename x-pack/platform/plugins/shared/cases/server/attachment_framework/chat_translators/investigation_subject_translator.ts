/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ChatAttachmentTranslator } from '../chat_attachment_translator_registry';

const INVESTIGATION_SUBJECT_AB_TYPE = 'investigation_subject';

interface InvestigationSubjectPayload {
  subjectType?: unknown;
  subjectId?: unknown;
  snapshot?: {
    rule_id?: unknown;
    rule_name?: unknown;
  };
}

/**
 * Extrapolates alert-type `investigation_subject` attachments into Cases alert candidates so the
 * triggering alert is attached alongside any `security.alert` / `security.alerts` attachments.
 */
export const investigationSubjectChatTranslator: ChatAttachmentTranslator = {
  id: 'cases.investigation_subject',
  supportedTypes: [INVESTIGATION_SUBJECT_AB_TYPE],
  translate: async (attachments, ctx) => {
    const candidates = [];

    for (const attachment of attachments) {
      const subject = attachment.data as InvestigationSubjectPayload | undefined;
      if (subject?.subjectType === 'alert' && typeof subject.subjectId === 'string') {
        const id = subject.subjectId.trim();
        if (id) {
          const ruleId =
            typeof subject.snapshot?.rule_id === 'string' ? subject.snapshot.rule_id : null;
          const ruleName =
            typeof subject.snapshot?.rule_name === 'string' ? subject.snapshot.rule_name : null;
          candidates.push({
            id,
            ...(ruleId || ruleName ? { rule: { id: ruleId, name: ruleName } } : {}),
          });
        }
      }
    }

    if (candidates.length > 0) {
      ctx.addAlertCandidates(candidates);
    }

    return { attachments: [] };
  },
};
