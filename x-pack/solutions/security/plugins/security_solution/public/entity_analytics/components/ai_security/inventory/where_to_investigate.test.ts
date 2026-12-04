/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { PolicyFinding } from '../../../../../common/entity_analytics/ai_security/policies/policy_types';
import type { SessionListRow } from '../sessions/build_session_list';
import { buildLeads, leadTitle } from './where_to_investigate';

const finding = (overrides: Partial<PolicyFinding> & { actionKey: string }): PolicyFinding =>
  ({
    policyId: 'tool-not-approved',
    ruleId: 'r',
    revision: 1,
    latestRevision: 1,
    evaluations: 1,
    groupHash: `g-${overrides.actionKey}`,
    stillMatches: true,
    source: 'endpoint',
    tool: 'cursor',
    hostName: 'mac-1',
    time: '2026-12-03T10:00:00.000Z',
    ...overrides,
  } as PolicyFinding);

const alertRow = (rule: string, severity: string, start: string, isMock = false): SessionListRow =>
  ({
    session: { id: rule + start, start, agentName: 'claude_code', hostName: 'ci-build-01', isMock },
    detection: { alertId: `alert-${rule}-${start}`, rule, severity, openAlerts: 1, alertCount: 1 },
  } as unknown as SessionListRow);

const build = (
  findings: PolicyFinding[],
  sessions: SessionListRow[] = [],
  extra: { includeMock?: boolean; inSession?: boolean } = {}
) =>
  buildLeads({
    findings,
    sessions,
    groupsByKey: new Map(),
    includeMock: extra.includeMock ?? false,
    findingSessions: () => (extra.inSession ? sessions[0] : undefined),
  });

describe('buildLeads', () => {
  it('puts the highest severity first and the newest first within a severity', () => {
    const leads = build(
      [
        finding({ actionKey: 'low-new', time: '2026-12-03T12:00:00.000Z' }),
        finding({
          actionKey: 'med-old',
          policyId: 'launch-outside-domain',
          time: '2026-12-03T09:00:00.000Z',
        }),
      ],
      [alertRow('Rule A', 'critical', '2026-12-03T08:00:00.000Z')]
    );
    expect(leads.map(({ severity }) => severity)).toEqual(['critical', 'medium', 'low']);
  });

  it('is one lead with both reasons when two policies matched one action', () => {
    const leads = build([
      finding({ actionKey: 'launch|1', policyId: 'tool-not-approved' }),
      finding({ actionKey: 'launch|1', policyId: 'launch-outside-domain' }),
    ]);
    expect(leads).toHaveLength(1);
    expect(leads[0].reasons.map(({ kind }) => kind)).toEqual(['policy', 'policy']);
    // The more severe reason names the lead.
    expect(leadTitle(leads[0])).toContain('outside the approved domains');
    expect(leads[0].severity).toBe('medium');
  });

  it('never leads with a finding that no longer matches, and counts only what still matches', () => {
    const leads = build([
      finding({ actionKey: 'gone', stillMatches: false }),
      finding({ actionKey: 'a' }),
      finding({ actionKey: 'b' }),
    ]);
    expect(leads.map(({ key }) => key).sort()).toEqual(['finding|a', 'finding|b']);
    expect(leads[0].reasons[0].matches).toBe(2);
  });

  it('prefers a rule not yet shown, then fills from repeats, up to four', () => {
    const leads = build(
      [],
      [
        alertRow('Rule A', 'high', '2026-12-03T10:05:00.000Z'),
        alertRow('Rule A', 'high', '2026-12-03T10:04:00.000Z'),
        alertRow('Rule A', 'high', '2026-12-03T10:03:00.000Z'),
        alertRow('Rule B', 'high', '2026-12-03T10:02:00.000Z'),
        alertRow('Rule C', 'high', '2026-12-03T10:01:00.000Z'),
      ]
    );
    expect(leads.map(({ reasons }) => reasons[0].name)).toEqual([
      'Rule A',
      'Rule B',
      'Rule C',
      'Rule A',
    ]);
  });

  it('opens a finding in the finding view when it is in no session, and leaves mock rows out unless asked', () => {
    expect(build([finding({ actionKey: 'x' })])[0].target.kind).toBe('finding');
    const rows = [alertRow('Rule A', 'high', '2026-12-03T10:00:00.000Z', true)];
    expect(
      build([finding({ actionKey: 'x' })], rows, { inSession: true, includeMock: true })[0].target
        .kind
    ).toBe('session');
    expect(build([], rows)).toEqual([]);
    expect(build([], rows, { includeMock: true })).toHaveLength(1);
  });
});
