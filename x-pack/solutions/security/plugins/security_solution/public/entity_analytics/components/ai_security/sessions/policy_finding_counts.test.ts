/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { PolicyFinding } from '../../../../../common/entity_analytics/ai_security/policies/policy_types';
import { countPolicyFindings, findSessionOfFinding } from './policy_finding_counts';
import type { SessionRecord } from './session_records';

const session = (overrides: Partial<SessionRecord> & { id: string }): SessionRecord => ({
  kind: 'conversation',
  sources: ['claude_code'],
  start: '2026-12-01T10:00:00.000Z',
  agentName: 'claude_code',
  requesterEmail: 'avery@example.org',
  ...overrides,
});

const finding = (overrides: Partial<PolicyFinding>): PolicyFinding =>
  ({
    policyId: 'tool-not-approved',
    actionKey: 'k',
    revision: 1,
    groupHash: 'g',
    stillMatches: true,
    ...overrides,
  }) as PolicyFinding;

const records = [
  session({ id: 'claude_code:conv-1', vendorSessionId: 'conv-1' }),
  session({
    id: 'cursor:proc-1',
    kind: 'endpoint_launch',
    sources: ['endpoint'],
    agentName: 'cursor',
    requesterEmail: undefined,
    hostId: 'host-1',
    userName: 'ec2-user',
    processEntityId: 'proc-1',
  }),
];

const sessionForFinding = ({ conversationId, processEntityId, hostId }: PolicyFinding) => {
  if (conversationId === 'conv-1') {
    return { sessionId: 'claude_code:conv-1', assetKey: 'account|claude_code|avery@example.org' };
  }
  if (processEntityId === 'proc-1' && hostId === 'host-1') {
    return { sessionId: 'cursor:proc-1', assetKey: 'install|cursor|host-1|ec2-user' };
  }
};

describe('policy findings in sessions', () => {
  it('finds a conversation by its ID and a launch by its host and process', () => {
    expect(findSessionOfFinding(finding({ conversationId: 'conv-1' }), records)?.id).toBe(
      'claude_code:conv-1'
    );
    expect(
      findSessionOfFinding(finding({ processEntityId: 'proc-1', hostId: 'host-1' }), records)?.id
    ).toBe('cursor:proc-1');
    expect(
      findSessionOfFinding(finding({ processEntityId: 'proc-1', hostId: 'host-2' }), records)
    ).toBeUndefined();
  });

  it('leaves a finding with no conversation and no launch process in no session, whatever ran then', () => {
    const running = session({
      id: 'cursor:proc-2',
      kind: 'endpoint_launch',
      sources: ['endpoint'],
      agentName: 'cursor',
      hostId: 'host-1',
      processEntityId: 'proc-2',
      start: '2026-12-03T09:45:42.000Z',
      end: '2026-12-03T09:45:51.000Z',
    });
    const other = finding({
      processEntityId: 'not-a-launch',
      hostId: 'host-1',
      tool: 'cursor',
      time: '2026-12-03T09:45:45.000Z',
    });
    expect(findSessionOfFinding(other, [...records, running])).toBeUndefined();
    expect(countPolicyFindings([other], sessionForFinding).byGroup.size).toBe(0);
  });

  it('counts the findings of each session and of each inventory row, and drops one in no session', () => {
    const { bySession, byGroup } = countPolicyFindings(
      [
        finding({ actionKey: 'a', conversationId: 'conv-1' }),
        finding({ actionKey: 'b', conversationId: 'conv-1' }),
        finding({ actionKey: 'c', processEntityId: 'proc-1', hostId: 'host-1' }),
        finding({ actionKey: 'd', conversationId: 'gone' }),
      ],
      sessionForFinding
    );
    expect(Object.fromEntries([...bySession].map(([id, { count }]) => [id, count]))).toEqual({
      'claude_code:conv-1': 2,
      'cursor:proc-1': 1,
    });
    expect(byGroup.get('account|claude_code|avery@example.org')?.count).toBe(2);
    expect(byGroup.get('install|cursor|host-1|ec2-user')?.count).toBe(1);
    expect(byGroup.size).toBe(2);
  });

  it('counts a finding only while it still matches', () => {
    const { bySession, byGroup } = countPolicyFindings(
      [
        finding({ actionKey: 'a', conversationId: 'conv-1' }),
        finding({ actionKey: 'b', conversationId: 'conv-1', stillMatches: false }),
      ],
      sessionForFinding
    );
    expect(bySession.get('claude_code:conv-1')?.count).toBe(1);
    expect(byGroup.get('account|claude_code|avery@example.org')?.count).toBe(1);
  });

  it('names the newest finding of a session', () => {
    const { bySession } = countPolicyFindings(
      [
        finding({ actionKey: 'old', conversationId: 'conv-1', time: '2026-12-03T10:00:00.000Z' }),
        finding({
          actionKey: 'new',
          policyId: 'claude-code-outside-domain',
          conversationId: 'conv-1',
          time: '2026-12-03T10:05:00.000Z',
        }),
      ],
      sessionForFinding
    );
    expect(bySession.get('claude_code:conv-1')?.newest.actionKey).toBe('new');
  });

  it('names the most severe finding of a session as its top, the newest of equals', () => {
    const { bySession } = countPolicyFindings(
      [
        finding({
          actionKey: 'low',
          policyId: 'tool-not-approved',
          conversationId: 'conv-1',
          time: '2026-12-03T10:09:00.000Z',
        }),
        finding({
          actionKey: 'severe-old',
          policyId: 'permission-prompts-off-outside-host',
          conversationId: 'conv-1',
          time: '2026-12-03T10:00:00.000Z',
        }),
        finding({
          actionKey: 'severe-new',
          policyId: 'permission-prompts-off-outside-host',
          conversationId: 'conv-1',
          time: '2026-12-03T10:05:00.000Z',
        }),
      ],
      sessionForFinding
    );
    const summary = bySession.get('claude_code:conv-1');
    expect(summary?.top.actionKey).toBe('severe-new');
    expect(summary?.newest.actionKey).toBe('low');
  });
});
