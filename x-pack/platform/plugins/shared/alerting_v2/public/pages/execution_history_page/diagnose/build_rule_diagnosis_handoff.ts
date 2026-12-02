/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { AttachmentType } from '@kbn/agent-builder-common/attachments';
import type { AttachmentGroup, AttachmentInput } from '@kbn/agent-builder-common/attachments';
import { getUniversalAlertingFailureDiagnosisSkillBadge } from '@kbn/alerting-v2-constants';
import { RULE_ATTACHMENT_TYPE } from '@kbn/alerting-v2-schemas';
import type { RuleExecutionView, RuleResponse } from '@kbn/alerting-v2-schemas';
import { i18n } from '@kbn/i18n';

/** Upper bound for the error text sent to the agent; longer messages are cut with a marker. */
export const DIAGNOSIS_ERROR_MAX_CHARS = 32_000;

export interface RuleDiagnosisHandoff {
  conversationTitle: string;
  initialMessage: string;
  sessionTag: string;
  attachments: AttachmentGroup[];
}

interface BuildRuleDiagnosisHandoffParams {
  execution: RuleExecutionView;
  ruleName: string;
  /** Absent when the saved rule can't be read (deleted, or no access). */
  rule?: RuleResponse | null;
}

const truncate = (text: string, maxChars: number): string => {
  if (text.length <= maxChars) {
    return text;
  }
  const marker = `…[truncated, ${maxChars} of ${text.length} chars]`;
  return `${text.slice(0, Math.max(0, maxChars - marker.length))}${marker}`;
};

const textAttachment = (id: string, description: string, content: string): AttachmentInput => ({
  id,
  type: AttachmentType.text,
  description,
  data: { content },
});

/**
 * Builds the Agent Builder handoff for a failed rule execution: a visible prompt that starts with
 * the diagnosis skill badge, plus one attachment group with the saved rule (by reference, when
 * readable) and the execution error, details and ids as text.
 */
export const buildRuleDiagnosisHandoff = ({
  execution,
  ruleName,
  rule,
}: BuildRuleDiagnosisHandoffParams): RuleDiagnosisHandoff => {
  const { id: executionId, started_at: startedAt, timings, error } = execution;
  const ruleId = execution.rule.id;

  const items: AttachmentInput[] = [];
  if (rule != null) {
    const ruleAttachment: AttachmentInput = {
      id: `rule:${ruleId}`,
      type: RULE_ATTACHMENT_TYPE,
      origin: ruleId,
      data: rule,
    };
    items.push(ruleAttachment);
  }
  items.push(
    textAttachment(
      `rule-diagnose-error-${executionId}`,
      i18n.translate('xpack.alertingV2.executionHistory.rulesTab.diagnose.error', {
        defaultMessage: 'Execution error',
      }),
      truncate(error?.message ?? 'Unknown error', DIAGNOSIS_ERROR_MAX_CHARS)
    ),
    textAttachment(
      `rule-diagnose-details-${executionId}`,
      i18n.translate('xpack.alertingV2.executionHistory.rulesTab.diagnose.details', {
        defaultMessage: 'Execution details',
      }),
      JSON.stringify(
        {
          outcome: execution.outcome,
          reason: execution.reason ?? null,
          started_at: startedAt,
          ended_at: execution.ended_at,
          duration_ms: timings.duration_ms,
          scheduled_delay_ms: timings.scheduled_delay_ms,
          rule_version: execution.rule.version ?? null,
        },
        null,
        2
      )
    ),
    textAttachment(
      `rule-diagnose-ids-${executionId}`,
      i18n.translate('xpack.alertingV2.executionHistory.rulesTab.diagnose.ids', {
        defaultMessage: 'Rule / execution IDs',
      }),
      JSON.stringify({ ruleId, ruleName, executionId }, null, 2)
    )
  );

  const message =
    rule != null
      ? i18n.translate('xpack.alertingV2.executionHistory.rulesTab.diagnose.promptWithRule', {
          defaultMessage:
            'Diagnose why the rule {ruleName} failed. Use the attached rule definition and the failed execution (error, reason, and timings). Explain the most likely root cause in plain language, then suggest how to fix it. If the fix involves changing the rule, show the corrected rule.',
          values: { ruleName },
        })
      : i18n.translate('xpack.alertingV2.executionHistory.rulesTab.diagnose.prompt', {
          defaultMessage:
            'Diagnose why the rule {ruleName} failed. Use the attached failed execution (error, reason, and timings). Explain the most likely root cause in plain language, then suggest how to fix it.',
          values: { ruleName },
        });

  return {
    conversationTitle: i18n.translate(
      'xpack.alertingV2.executionHistory.rulesTab.diagnose.conversationTitle',
      {
        defaultMessage: 'Diagnose: {ruleName} — {startedAt}',
        values: { ruleName, startedAt },
      }
    ),
    initialMessage: `${getUniversalAlertingFailureDiagnosisSkillBadge()} ${message}`,
    sessionTag: `rule-execution-diagnose:${executionId}`,
    attachments: [
      {
        type: 'group',
        id: `rule-diagnose-${executionId}`,
        label: i18n.translate('xpack.alertingV2.executionHistory.rulesTab.diagnose.groupLabel', {
          defaultMessage: 'Rule execution failure context',
        }),
        items,
      },
    ],
  };
};
