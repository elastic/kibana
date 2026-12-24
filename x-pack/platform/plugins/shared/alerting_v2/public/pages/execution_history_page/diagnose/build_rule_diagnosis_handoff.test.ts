/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getUniversalAlertingFailureDiagnosisSkillBadge } from '@kbn/alerting-v2-constants';
import { RULE_ATTACHMENT_TYPE } from '@kbn/alerting-v2-schemas';
import type { RuleExecutionView, RuleResponse } from '@kbn/alerting-v2-schemas';
import {
  DIAGNOSIS_ERROR_MAX_CHARS,
  buildRuleDiagnosisHandoff,
} from './build_rule_diagnosis_handoff';

const createExecution = (overrides: Partial<RuleExecutionView> = {}): RuleExecutionView => ({
  id: 'exec-1',
  started_at: '2026-11-24T19:18:27.907Z',
  ended_at: '2026-11-24T19:34:40.000Z',
  outcome: 'failure',
  reason: undefined,
  rule: { id: 'rule-1', version: 3 },
  timings: { duration_ms: 972000, scheduled_delay_ms: 10 },
  error: { message: 'verification_exception: Unknown column [host.name]' },
  ...overrides,
});

const rule: RuleResponse = {
  id: 'rule-1',
  kind: 'alert',
  version: 3,
  metadata: { name: 'High CPU Usage' },
  time_field: '@timestamp',
  schedule: { every: '1m', lookback: '5m' },
  query: { base: 'FROM logs-* | LIMIT 10' },
  recovery: { strategy: 'no_breach' },
  no_data: { strategy: 'ignore' },
  grouping: { fields: [] },
  enabled: true,
  created_by: { profile_uid: 'elastic_profile_uid' },
  created_at: '2026-01-01T00:00:00.000Z',
  updated_by: { profile_uid: 'elastic_profile_uid' },
  updated_at: '2026-01-01T00:00:00.000Z',
};

const hasContent = (data: unknown): data is { content: string } =>
  typeof data === 'object' &&
  data !== null &&
  'content' in data &&
  typeof data.content === 'string';

describe('buildRuleDiagnosisHandoff', () => {
  it('starts the prompt with the diagnosis skill badge', () => {
    const { initialMessage } = buildRuleDiagnosisHandoff({
      execution: createExecution(),
      ruleName: 'High CPU Usage',
      rule,
    });

    expect(initialMessage.startsWith(getUniversalAlertingFailureDiagnosisSkillBadge())).toBe(true);
    expect(initialMessage).toContain('High CPU Usage');
    expect(initialMessage).toContain('attached rule definition');
  });

  it('attaches the saved rule by reference alongside the execution text items', () => {
    const { attachments, sessionTag } = buildRuleDiagnosisHandoff({
      execution: createExecution(),
      ruleName: 'High CPU Usage',
      rule,
    });

    expect(sessionTag).toBe('rule-execution-diagnose:exec-1');
    expect(attachments).toHaveLength(1);
    const [group] = attachments;
    expect(group.items.map((item) => item.id)).toEqual([
      'rule:rule-1',
      'rule-diagnose-error-exec-1',
      'rule-diagnose-details-exec-1',
      'rule-diagnose-ids-exec-1',
    ]);
    expect(group.items[0]).toMatchObject({ type: RULE_ATTACHMENT_TYPE, origin: 'rule-1' });
  });

  it('omits the rule attachment and its prompt clause when the rule is unreadable', () => {
    const { attachments, initialMessage } = buildRuleDiagnosisHandoff({
      execution: createExecution(),
      ruleName: 'rule-1',
      rule: null,
    });

    expect(attachments[0].items.map((item) => item.id)).not.toContain('rule:rule-1');
    expect(initialMessage).not.toContain('attached rule definition');
  });

  it('truncates oversized error text with a marker', () => {
    const { attachments } = buildRuleDiagnosisHandoff({
      execution: createExecution({
        error: { message: 'x'.repeat(DIAGNOSIS_ERROR_MAX_CHARS * 2) },
      }),
      ruleName: 'High CPU Usage',
      rule,
    });

    const errorItem = attachments[0].items.find((item) => item.id === 'rule-diagnose-error-exec-1');
    const data = errorItem?.data;
    if (!hasContent(data)) {
      throw new Error('expected the error attachment to carry text content');
    }
    expect(data.content).toHaveLength(DIAGNOSIS_ERROR_MAX_CHARS);
    expect(data.content).toContain('[truncated');
  });
});
