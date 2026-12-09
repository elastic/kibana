/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { PolicyFinding } from '../../../../../common/entity_analytics/ai_security/policies/policy_types';
import type { SessionListRow } from './build_session_list';
import type { FindingSummary } from './policy_finding_counts';
import { getRowDetection } from './row_detection';

const row = (detection?: Partial<NonNullable<SessionListRow['detection']>>): SessionListRow =>
  ({
    session: { id: 's1', kind: 'conversation', sources: ['claude_code'], agentName: 'claude_code' },
    detection: detection && {
      rule: 'Claude Code Telemetry: Prompt Injection Phrases',
      severity: 'medium',
      alertCount: 1,
      openAlerts: 1,
      ...detection,
    },
  }) as unknown as SessionListRow;

const summary = (overrides: Partial<PolicyFinding>, count = 1): FindingSummary => {
  const finding = {
    policyId: 'connector-action-not-approved',
    actionKey: 'k',
    source: 'chatgpt_enterprise',
    connectorAction: 'google_drive:write',
    stillMatches: true,
    ...overrides,
  } as PolicyFinding;
  return { count, newest: finding, top: finding, policies: new Set([finding.policyId]) };
};

describe('getRowDetection', () => {
  it("names a policy finding where it is a conversation's only detection, with its evidence and no more", () => {
    expect(getRowDetection(row({}), undefined)).toMatchObject({ kind: 'alert', more: 0 });
    expect(getRowDetection(row(), summary({}))).toEqual({
      kind: 'finding',
      name: 'Hosted agent connector action that is not approved',
      severity: 'medium',
      evidence: 'google_drive:write',
      alerts: 0,
      findings: 1,
      more: 0,
    });
  });

  it('names the alert when it is more severe, and counts both kinds in the more', () => {
    const top = getRowDetection(
      row({
        severity: 'critical',
        alertCount: 5,
        eventRuleName: 'Execution of a Downloaded Binary',
      }),
      summary({}, 1)
    );
    expect(top).toMatchObject({
      kind: 'alert',
      name: 'Execution of a Downloaded Binary',
      alerts: 5,
      findings: 1,
      more: 5,
    });
  });

  it('names the policy finding when it is as severe as the alert', () => {
    expect(getRowDetection(row({ severity: 'medium' }), summary({}))).toMatchObject({
      kind: 'finding',
      more: 1,
    });
  });

  it('is nothing for a conversation with neither', () => {
    expect(getRowDetection(row(), undefined)).toBeUndefined();
  });
});
