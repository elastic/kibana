/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ChatAttachmentTranslator } from '@kbn/cases-plugin/server';
import { SUBJECT_ATTACHMENT_TYPE } from '../../common/subjects/constants';
import type { InvestigationSubject } from '../../common/subjects/subject';

/**
 * Extrapolates alert-type `investigation_subject` attachments into Cases alert candidates so the
 * triggering alert is attached alongside any `security.alert` / `security.alerts` attachments.
 */
export const investigationSubjectChatTranslator: ChatAttachmentTranslator = {
  id: 'agentic_investigations.subject',
  supportedTypes: [SUBJECT_ATTACHMENT_TYPE],
  translate: async (attachments, ctx) => {
    const candidates = [];

    for (const attachment of attachments) {
      const subject = attachment.data as Partial<InvestigationSubject> | undefined;
      if (subject?.subjectType !== 'alert' || typeof subject.subjectId !== 'string') {
        continue;
      }
      const id = subject.subjectId.trim();
      if (!id) {
        continue;
      }
      const ruleId = subject.snapshot?.rule_id ?? null;
      const ruleName = subject.snapshot?.rule_name ?? null;
      candidates.push({
        id,
        ...(ruleId || ruleName ? { rule: { id: ruleId, name: ruleName } } : {}),
      });
    }

    if (candidates.length > 0) {
      ctx.addAlertCandidates(candidates);
    }

    return { attachments: [] };
  },
};
