/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  buildAgentInventory,
  withRequesterAccounts,
  type StoreAgentRow,
} from './build_agent_inventory';
import { getRequesterAccountId } from '../utils';
import type { AgentSessionStats } from '../types';

const stats = (overrides: Partial<AgentSessionStats> = {}): AgentSessionStats => ({
  sessions: 3,
  launches: 1,
  sources: ['claude_code'],
  unattendedSessions: 0,
  lastSessionAt: '2026-12-02T10:00:00.000Z',
  machines: [],
  ...overrides,
});

const storeRow = (entityId: string): StoreAgentRow => ({
  entityId,
  agentName: 'claude_code',
  hostId: '',
  userName: '',
  isAccountRow: true,
  watchlistIds: ['w1'],
  accountEmails: ['avery@example.org'],
  accountIds: ['user:avery@example.org@claude_code'],
  dependsOnIds: [],
  dataSources: ['claude_code'],
  riskScore: 61.2,
  accounts: [{ emails: ['avery@example.org'], hasAccountRow: true }],
});

describe('buildAgentInventory', () => {
  const avery = 'ai_agent:avery@example.org@claude_code';
  const jo = 'ai_agent:jo@example.org@claude_code';

  it('lists the agents the summaries name with no store, named by account and tool', () => {
    const { rows, storeOnlyCount } = buildAgentInventory({
      stats: new Map([[avery, stats()]]),
      storeRows: [],
      alertCounts: new Map([[avery, { open: 2, recentSevere: 1 }]]),
    });
    expect(storeOnlyCount).toBe(0);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      entityId: avery,
      agentName: 'claude_code',
      isAccountRow: true,
      hasStoreRow: false,
      accountEmails: ['avery@example.org'],
      alertCount: 2,
      recentSevereAlertCount: 1,
      watchlistIds: [],
    });
    expect(rows[0].riskScore).toBeUndefined();
    expect(rows[0].sessionStats?.sessions).toBe(3);
  });

  it("adds the store row's risk and watchlists where it holds the agent, and counts rows with no session", () => {
    const { rows, storeOnlyCount } = buildAgentInventory({
      stats: new Map([[avery, stats()]]),
      storeRows: [storeRow(avery), storeRow(jo)],
      alertCounts: new Map(),
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      hasStoreRow: true,
      riskScore: 61.2,
      watchlistIds: ['w1'],
      alertCount: 0,
    });
    expect(storeOnlyCount).toBe(1);
  });

  it('lists an install by its machine and orders the agents by their last session', () => {
    const install = 'ai_agent:cursor@host-1@ec2-user@local';
    const { rows } = buildAgentInventory({
      stats: new Map([
        [avery, stats({ lastSessionAt: '2026-12-01T10:00:00.000Z' })],
        [install, stats({ sources: ['endpoint'], lastSessionAt: '2026-12-02T10:00:00.000Z' })],
      ]),
      storeRows: [],
      alertCounts: new Map(),
    });
    expect(rows.map(({ entityId }) => entityId)).toEqual([install, avery]);
    expect(rows[0]).toMatchObject({ agentName: 'cursor', hostId: 'host-1', userName: 'ec2-user' });
  });
});

describe('withRequesterAccounts', () => {
  const avery = 'ai_agent:avery@example.org@claude_code';
  const person = {
    entityId: 'user:avery@example.org@okta',
    name: 'Avery Quinn',
    emails: [],
    watchlistIds: [],
  };

  it("finds the person from the requester's user row for an agent the store has no row for", () => {
    const { rows } = buildAgentInventory({
      stats: new Map([[avery, stats()]]),
      storeRows: [],
      alertCounts: new Map(),
    });
    const [row] = withRequesterAccounts(
      rows,
      new Map([[avery, { hasRow: true, person, personRisk: 57 }]]),
      getRequesterAccountId
    );
    expect(row.accountIds).toEqual(['user:avery@example.org@claude_code']);
    expect(row.accounts).toEqual([{ person, emails: ['avery@example.org'], hasAccountRow: true }]);
  });

  it('leaves an agent with a store row, and one with no account row, as they are', () => {
    const { rows } = buildAgentInventory({
      stats: new Map([[avery, stats()]]),
      storeRows: [storeRow(avery)],
      alertCounts: new Map(),
    });
    expect(
      withRequesterAccounts(
        rows,
        new Map([[avery, { hasRow: true, person }]]),
        getRequesterAccountId
      )
    ).toEqual(rows);
    const { rows: summaryRows } = buildAgentInventory({
      stats: new Map([[avery, stats()]]),
      storeRows: [],
      alertCounts: new Map(),
    });
    expect(withRequesterAccounts(summaryRows, new Map(), getRequesterAccountId)).toEqual(
      summaryRows
    );
  });

  it('makes the account ID from an account agent ID, and none from an install', () => {
    expect(getRequesterAccountId(avery)).toBe('user:avery@example.org@claude_code');
    expect(getRequesterAccountId('ai_agent:claude_code@host-1@ec2-user@local')).toBeUndefined();
  });
});
