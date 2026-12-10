/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { PolicyFinding } from '../../../../../common/entity_analytics/ai_security/policies/policy_types';
import type { InventoryAlertSession } from '../../../../../common/entity_analytics/ai_security/groups/inventory_read';
import type { ReviewAlert } from '../sessions/build_session_list';
import { buildLeads, leadTitle, shortenCommand } from './where_to_investigate';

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
  }) as PolicyFinding;

const alertRow = (ruleName: string, severity: string, start: string, isMock = false) => {
  const alert: ReviewAlert = {
    id: `alert-${ruleName}-${start}`,
    timestamp: start,
    ancestry: [],
    sourceIds: [],
    ruleName,
    severity,
  };
  const session: InventoryAlertSession = {
    sessionId: ruleName + start,
    start,
    toolName: 'claude_code',
    hostName: 'ci-build-01',
    sources: ['claude_code'],
    kind: 'conversation',
    isMock,
  };
  return { alert, session };
};

const build = (
  findings: PolicyFinding[],
  rows: ReturnType<typeof alertRow>[] = [],
  extra: { includeMock?: boolean; inSession?: boolean } = {}
) =>
  buildLeads({
    findings,
    alerts: rows.map(({ alert }) => alert),
    alertSessions: Object.fromEntries(rows.map(({ alert, session }) => [alert.id, session])),
    groupsByKey: new Map(),
    includeMock: extra.includeMock ?? false,
    sessionForFinding: () => (extra.inSession ? rows[0].session : undefined),
  });

describe('buildLeads', () => {
  it("titles an alert by the detection its own event names, else the rule's short name, and a finding by its policy", () => {
    const named = alertRow(
      'Elastic Defend Alerts from GenAI Utility or Descendant',
      'critical',
      '2026-12-03T08:00:00.000Z'
    );
    named.alert = {
      ...named.alert,
      eventRuleName: 'Execution of a Downloaded Binary from the Downloads Directory',
      evidence: '/home/ec2-user/Downloads/agent-kit/bin/build-helper --fix-release',
    } as ReviewAlert;
    const telemetry = alertRow(
      'Claude Code Telemetry: Destructive AWS CLI Command',
      'high',
      '2026-12-03T09:00:00.000Z'
    );
    const leads = build(
      [
        finding({
          actionKey: 'call',
          source: 'claude_code',
          toolName: 'Bash',
          account: 'shyanne.doyle.home@example.net',
          policyId: 'claude-code-outside-domain',
        }),
      ],
      [named, telemetry]
    );
    const byKey = (key: string) => leads.find((lead) => lead.key === key);
    expect(byKey(`alert|${named.alert.id}`)?.title).toBe(
      'Execution of a Downloaded Binary from the Downloads Directory'
    );
    expect(byKey(`alert|${telemetry.alert.id}`)?.title).toBe('Destructive AWS CLI Command');
    expect(byKey('finding|call')?.title).toContain('outside the approved domains');
  });

  it("puts the evidence third: the command, or the tool's name for a call with none", () => {
    const named = alertRow('Rule A', 'critical', '2026-12-03T08:00:00.000Z');
    named.alert = {
      ...named.alert,
      evidence: 'aws s3 rm s3://release-artifacts --recursive',
    } as ReviewAlert;
    const leads = build(
      [
        finding({
          actionKey: 'call',
          source: 'claude_code',
          toolName: 'Bash',
          account: 'a@example.net',
          policyId: 'claude-code-outside-domain',
        }),
      ],
      [named]
    );
    expect(leads.find((lead) => lead.key === `alert|${named.alert.id}`)?.evidence).toEqual({
      text: 'aws s3 rm s3://release-artifacts --recursive',
      isCommand: true,
    });
    expect(leads.find((lead) => lead.key === 'finding|call')?.evidence).toEqual({
      text: 'Bash',
      isCommand: false,
    });
  });

  it('names the user with their risk when the account is linked, else the recorded account', () => {
    const linked = alertRow('Rule A', 'critical', '2026-12-03T08:00:00.000Z');
    const unlinked = finding({
      actionKey: 'x',
      source: 'claude_code',
      toolName: 'Bash',
      account: 'Chad.Rau@Example.ORG',
      tool: 'claude_code',
      policyId: 'claude-code-outside-domain',
    });
    const groups = new Map([
      [
        'account|claude_code|chad.rau@example.org',
        { person: { name: 'Chad Rau' }, personRisk: { score: 41.2 } },
      ],
    ]);
    const leads = buildLeads({
      findings: [unlinked],
      alerts: [linked.alert],
      alertSessions: {
        [linked.alert.id]: { ...linked.session, requesterEmail: 'someone@example.net' },
      },
      groupsByKey: groups as never,
      includeMock: false,
      sessionForFinding: () => undefined,
    });
    expect(leads.find((lead) => lead.key === 'finding|x')?.who).toEqual({
      name: 'Chad Rau',
      isUser: true,
      risk: 41.2,
    });
    expect(leads.find((lead) => lead.key.startsWith('alert|'))?.who).toEqual({
      name: 'someone@example.net',
      isUser: false,
    });
  });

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

  it("shows a launch's command line, shortened as an alert's is, and the program where there is none", () => {
    const [withCommand] = build([
      finding({
        actionKey: 'launch|cmd',
        policyId: 'permission-prompts-off-outside-host',
        source: 'endpoint',
        executable: '/home/ec2-user/.local/share/claude/versions/2.1.332',
        commandLine: '/home/ec2-user/.local/bin/claude --dangerously-skip-permissions -p fix',
      }),
    ]);
    expect(withCommand.evidence).toEqual({
      text: shortenCommand(
        '/home/ec2-user/.local/bin/claude --dangerously-skip-permissions -p fix'
      ),
      isCommand: true,
    });
    expect(withCommand.evidence?.text).toContain('--dangerously-skip-permissions');
    const [withProgram] = build([
      finding({
        actionKey: 'launch|exe',
        policyId: 'launch-outside-domain',
        source: 'endpoint',
        executable: '/home/ec2-user/.local/share/claude/versions/2.1.332',
      }),
    ]);
    expect(withProgram.evidence?.text).toBe(
      shortenCommand('/home/ec2-user/.local/share/claude/versions/2.1.332')
    );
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
    const matched = finding({ actionKey: 'x' });
    expect(
      build([matched], rows, { inSession: true, includeMock: true }).find(
        ({ key }) => key === 'finding|x'
      )?.target
    ).toEqual({ kind: 'finding', finding: matched });
    expect(build([], rows)).toEqual([]);
    expect(build([], rows, { includeMock: true })).toHaveLength(1);
  });

  it('takes the highest-risk open alert in a session and leaves unplaced alerts out', () => {
    const winner = alertRow('Winner', 'high', '2026-12-03T10:00:00.000Z');
    const closed = alertRow('Closed', 'critical', '2026-12-03T10:00:00.000Z');
    const other = alertRow('Other', 'medium', '2026-12-03T10:00:00.000Z');
    const unplaced = alertRow('Unplaced', 'critical', '2026-12-03T10:00:00.000Z');
    const leads = buildLeads({
      findings: [],
      alerts: [
        { ...winner.alert, riskScore: 71 },
        { ...closed.alert, riskScore: 99, workflowStatus: 'closed' },
        { ...other.alert, riskScore: 45 },
        unplaced.alert,
      ],
      alertSessions: {
        [winner.alert.id]: winner.session,
        [closed.alert.id]: winner.session,
        [other.alert.id]: winner.session,
      },
      groupsByKey: new Map(),
      includeMock: false,
      sessionForFinding: () => undefined,
    });
    expect(leads.map(({ key }) => key)).toEqual([`alert|${winner.alert.id}`]);
    expect(leads[0].target).toMatchObject({
      kind: 'session',
      row: { detection: { alertId: winner.alert.id, alertCount: 3, openAlerts: 2 } },
    });
  });
});

describe('shortenCommand', () => {
  it('drops the directory of the program and keeps its arguments', () => {
    expect(
      shortenCommand('/home/ec2-user/Downloads/agent-kit/bin/build-helper --fix-release')
    ).toBe('build-helper --fix-release');
    expect(shortenCommand('aws s3 rm s3://release-artifacts --recursive')).toBe(
      'aws s3 rm s3://release-artifacts --recursive'
    );
    expect(shortenCommand('cat /home/ec2-user/.aws/credentials')).toBe(
      'cat /home/ec2-user/.aws/credentials'
    );
    expect(shortenCommand('/usr/bin/cursor')).toBe('cursor');
  });
});
