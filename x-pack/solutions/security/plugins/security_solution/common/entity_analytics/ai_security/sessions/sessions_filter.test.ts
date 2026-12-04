/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AiAgentSessionSummary } from './session_summary';
import { assetFilterForRow, matchesSessionsFilter, selectSessions } from './sessions_filter';

const summary = (
  id: string,
  start: string,
  overrides: Partial<{ agent: string; email: string; host: string; user: string }> = {}
): AiAgentSessionSummary => ({
  '@timestamp': start,
  event: { start },
  gen_ai: { agent: { name: overrides.agent ?? 'claude_code' } },
  host: overrides.host ? { id: overrides.host, name: `${overrides.host}-name` } : undefined,
  user: overrides.user ? { name: overrides.user } : undefined,
  ai_agent_session: {
    id,
    kind: 'conversation',
    sources: ['claude_code'],
    requester_email: overrides.email,
  },
});

describe('matchesSessionsFilter', () => {
  const sessions = [
    summary('a', '2026-12-03T10:00:00Z', {
      email: 'Avery@Example.org',
      host: 'h1',
      user: 'ec2-user',
    }),
    summary('b', '2026-12-03T11:00:00Z', { agent: 'cursor', email: 'avery@example.org' }),
    summary('c', '2026-12-03T12:00:00Z', { email: 'other@example.org', host: 'h2' }),
  ];

  it('returns everything with no filter', () => {
    expect(sessions.every((item) => matchesSessionsFilter(item, undefined))).toBe(true);
    expect(sessions.every((item) => matchesSessionsFilter(item, {}))).toBe(true);
  });

  it('matches an account by tool and email without case', () => {
    const filter = { accounts: [{ tool: 'claude_code', email: 'AVERY@example.org' }] };
    expect(sessions.map((item) => matchesSessionsFilter(item, filter))).toEqual([
      true,
      false,
      false,
    ]);
  });

  it('matches an email of any tool', () => {
    expect(
      sessions.map((item) => matchesSessionsFilter(item, { emails: ['avery@example.org'] }))
    ).toEqual([true, true, false]);
  });

  it('takes a host or an OS user as alternatives to an account', () => {
    expect(
      sessions.map((item) => matchesSessionsFilter(item, { hostId: 'h2', userName: 'ec2-user' }))
    ).toEqual([true, false, true]);
  });

  it('keeps hosted agents, accounts and installations on the same machine separate', () => {
    const install = summary('a', '2026-12-03', { host: 'machine' });
    const account = summary('b', '2026-12-03', { host: 'machine', email: 'A@Example.org' });
    const otherUser = summary('c', '2026-12-03', { host: 'machine', user: 'alex' });
    const hosted = { ...account, gen_ai: { agent: { name: 'claude_code', id: 'agent' } } };
    const rows = [
      assetFilterForRow({
        kind: 'install',
        key: 'install|claude_code|machine|',
        toolName: 'claude_code',
        hostId: 'machine',
      }),
      assetFilterForRow({
        kind: 'account',
        key: 'account|claude_code|a@example.org',
        toolName: 'claude_code',
        accountEmail: 'a@example.org',
      }),
      assetFilterForRow({
        kind: 'hosted',
        key: 'hosted|claude_code|agent',
        toolName: 'claude_code',
        agentId: 'agent',
      }),
    ];
    expect(
      rows.map((row) =>
        [install, account, otherUser, hosted].filter((s) => matchesSessionsFilter(s, row))
      )
    ).toEqual([[install], [account], [hosted]]);
  });

  it('narrows the alternatives with an asset', () => {
    expect(
      sessions.map((item) =>
        matchesSessionsFilter(item, {
          emails: ['avery@example.org'],
          asset: { agentName: 'cursor' },
        })
      )
    ).toEqual([false, true, false]);
  });
});

describe('selectSessions', () => {
  it('keeps the window and sorts newest first', () => {
    const sessions = [
      summary('a', '2026-12-01T10:00:00Z'),
      summary('b', '2026-12-03T10:00:00Z'),
      summary('c', '2026-12-02T10:00:00Z'),
    ];
    expect(
      selectSessions(sessions, { from: '2026-12-02T00:00:00Z' }).map(
        ({ ai_agent_session: { id } }) => id
      )
    ).toEqual(['b', 'c']);
  });
});
