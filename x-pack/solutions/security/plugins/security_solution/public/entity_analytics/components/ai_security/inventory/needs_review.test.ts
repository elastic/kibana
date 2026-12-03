/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { PolicyFinding } from '../../../../../common/entity_analytics/ai_security/policies/policy_types';
import type { SessionListRow } from '../sessions/build_session_list';
import { buildNeedsReview, NEEDS_REVIEW_MAX } from './needs_review';

const finding = (n: number): PolicyFinding =>
  ({
    policyId: 'claude-code-outside-domain',
    ruleId: 'r',
    actionKey: `c|${n}`,
    revision: 1,
    latestRevision: 1,
    evaluations: 1,
    source: 'claude_code',
    time: `2026-12-03T10:0${n}:00.000Z`,
    toolName: 'Bash',
    account: 'a@example.net',
  } as PolicyFinding);

const row = (severity: string, mock: boolean): SessionListRow =>
  ({
    session: { id: 's', start: '2026-12-03T09:00:00.000Z', isMock: mock },
    detection: {
      alertId: `alert-${severity}-${mock}`,
      rule: 'Rule',
      severity,
      openAlerts: 1,
      alertCount: 1,
    },
  } as unknown as SessionListRow);

describe('buildNeedsReview', () => {
  it('lists at most five, newest first', () => {
    const items = buildNeedsReview({
      findings: [1, 2, 3, 4, 5, 6, 7].map(finding),
      sessions: [],
      includeMock: false,
    });
    expect(items).toHaveLength(NEEDS_REVIEW_MAX);
    expect(items[0].key).toContain('c|7');
  });

  it('takes only open high or critical alerts, and leaves mock records out unless asked', () => {
    const sessions = [row('critical', false), row('low', false), row('high', true)];
    expect(buildNeedsReview({ findings: [], sessions, includeMock: false })).toHaveLength(1);
    expect(buildNeedsReview({ findings: [], sessions, includeMock: true })).toHaveLength(2);
  });

  it('says in plain words what a finding is', () => {
    const [item] = buildNeedsReview({ findings: [finding(1)], sessions: [], includeMock: false });
    expect(item.title).toBe(
      'Bash ran a tool call through a@example.net, outside the approved domains'
    );
  });
});
