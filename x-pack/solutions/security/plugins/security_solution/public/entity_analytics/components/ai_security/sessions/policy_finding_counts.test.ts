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
    ...overrides,
  } as PolicyFinding);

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

  it('places a process the tool started in the one session of that tool running on the host', () => {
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
    const child = finding({
      processEntityId: 'child',
      hostId: 'host-1',
      tool: 'cursor',
      time: '2026-12-03T09:45:45.000Z',
    });
    expect(findSessionOfFinding(child, [...records, running])?.id).toBe('cursor:proc-2');
    // A second session running then makes it ambiguous, so it is placed in neither.
    expect(
      findSessionOfFinding(child, [...records, running, { ...running, id: 'cursor:proc-3' }])
    ).toBeUndefined();
    expect(
      findSessionOfFinding({ ...child, time: '2026-12-03T11:00:00.000Z' }, [...records, running])
    ).toBeUndefined();
  });

  it('counts the findings of each session and of each inventory row, and drops one in no session', () => {
    const { bySession, byGroup } = countPolicyFindings(
      [
        finding({ actionKey: 'a', conversationId: 'conv-1' }),
        finding({ actionKey: 'b', conversationId: 'conv-1' }),
        finding({ actionKey: 'c', processEntityId: 'proc-1', hostId: 'host-1' }),
        finding({ actionKey: 'd', conversationId: 'gone' }),
      ],
      records
    );
    expect(Object.fromEntries(bySession)).toEqual({ 'claude_code:conv-1': 2, 'cursor:proc-1': 1 });
    expect(byGroup.get('account|claude_code|avery@example.org')).toBe(2);
    expect([...byGroup.values()].reduce((a, b) => a + b, 0)).toBe(3);
  });
});
