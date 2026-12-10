/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { buildAgentGroups } from './agent_groups';
import type { SessionRecord } from './session_records';

const session = (overrides: Partial<SessionRecord> & { id: string }): SessionRecord => ({
  kind: 'conversation',
  sources: ['claude_code'],
  start: '2026-12-01T10:00:00.000Z',
  agentName: 'claude_code',
  requesterEmail: 'avery@example.org',
  ...overrides,
});

describe('buildAgentGroups', () => {
  it('counts each kind of session on its own and never adds them together', () => {
    const [group] = buildAgentGroups(
      [
        session({ id: 'a' }),
        session({ id: 'b' }),
        session({ id: 'c', kind: 'endpoint_launch', sources: ['endpoint'] }),
      ],
      new Map()
    );
    expect(group.counts).toEqual({ conversation: 2, endpoint_launch: 1 });
    expect([...group.sources].sort()).toEqual(['claude_code', 'endpoint']);
  });

  it('groups by account and tool, and leaves a session tied to nothing out of the inventory', () => {
    const groups = buildAgentGroups(
      [
        session({ id: 'a' }),
        session({ id: 'b', agentName: 'cursor' }),
        session({ id: 'c', requesterEmail: undefined }),
      ],
      new Map()
    );
    expect(groups.map(({ key }) => key).sort()).toEqual([
      'account|claude_code|avery@example.org',
      'account|cursor|avery@example.org',
    ]);
  });

  it('marks a grouping mock only when every one of its sessions is', () => {
    const [mockOnly] = buildAgentGroups([session({ id: 'a', isMock: true })], new Map());
    const [mixed] = buildAgentGroups(
      [session({ id: 'a', isMock: true }), session({ id: 'b' })],
      new Map()
    );
    expect(mockOnly.mockOnly).toBe(true);
    expect(mixed.mockOnly).toBe(false);
  });

  it('takes the alert counts it is given, by grouping key', () => {
    const [group] = buildAgentGroups(
      [session({ id: 'a' })],
      new Map([['account|claude_code|avery@example.org', { open: 3, recentSevere: 1 }]])
    );
    expect(group).toMatchObject({ openAlerts: 3, recentSevereAlerts: 1 });
  });
});
