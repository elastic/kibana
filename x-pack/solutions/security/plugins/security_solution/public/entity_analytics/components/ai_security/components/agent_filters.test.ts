/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { WatchlistLookup } from '../hooks/use_watchlist_lookup';
import type { AgentStoreContext } from '../types';
import {
  AI_AGENT_TILE_IDS,
  filterBySearch,
  getAgentRiskSortValue,
  getSessionsSortValue,
  matchesTile,
  runsUnattended,
  type TileContext,
} from './agent_filters';
import {
  mockSessionStats as sessionStats,
  mockInventoryRow as row,
  mockPerson,
} from './test_utils';

const context: TileContext = {
  unsanctionedWatchlistId: 'unsanctioned-ai-agents-watchlist-id-gen-demo',
};

const storeContext = (overrides: Partial<AgentStoreContext>): AgentStoreContext => ({
  personWatchlistIds: [],
  computedAt: '2026-11-27T00:00:00.000Z',
  ...overrides,
});

const lookup: WatchlistLookup = (ids) =>
  ids.map((id) => ({ id, name: id === 'departing' ? 'Departing employees' : id }));

describe('matchesTile', () => {
  it('finds installs with open high or critical alerts from the last 7 days', () => {
    expect(
      matchesTile('suspiciousActivity', row({ entityId: 'a', recentSevereAlertCount: 1 }), context)
    ).toBe(true);
    expect(
      matchesTile(
        'suspiciousActivity',
        row({ entityId: 'b', alertCount: 5, recentSevereAlertCount: 0 }),
        context
      )
    ).toBe(false);
  });

  it('finds installs on the Unsanctioned watchlist by its ID', () => {
    expect(
      matchesTile(
        'unsanctioned',
        row({ entityId: 'a', watchlistIds: [context.unsanctionedWatchlistId] }),
        context
      )
    ).toBe(true);
    expect(
      matchesTile(
        'unsanctioned',
        row({ entityId: 'b', watchlistIds: ['unsanctioned-ai-agents-watchlist-id-default'] }),
        context
      )
    ).toBe(false);
  });

  it('finds installs acting for people on watchlists', () => {
    expect(
      matchesTile(
        'personWatchlists',
        row({ entityId: 'a', storeContext: storeContext({ personWatchlistIds: ['departing'] }) }),
        context
      )
    ).toBe(true);
    expect(matchesTile('personWatchlists', row({ entityId: 'b' }), context)).toBe(false);
  });

  it('has no tile for hosts, new installs or unattended runs, and the badge reads the profile', () => {
    expect(AI_AGENT_TILE_IDS).toEqual(['suspiciousActivity', 'unsanctioned', 'personWatchlists']);
    expect(
      runsUnattended(
        row({
          entityId: 'a',
          sessionStats: sessionStats({ sessions: 30, unattendedSessions: 30 }),
        })
      )
    ).toBe(true);
    expect(
      runsUnattended(
        row({
          entityId: 'b',
          sessionStats: sessionStats({ sessions: 5, unattendedSessions: 0 }),
        })
      )
    ).toBe(false);
    expect(runsUnattended(row({ entityId: 'c' }))).toBe(false);
  });
});

describe('getSessionsSortValue', () => {
  it('sorts an idle install above one the activity maintainer has not reached', () => {
    expect(getSessionsSortValue({ sessionStats: sessionStats({ sessions: 12 }) })).toBe(12);
    expect(getSessionsSortValue({ sessionStats: sessionStats({ sessions: 0 }) })).toBe(0);
    expect(getSessionsSortValue({ sessionStats: undefined })).toBe(-1);
  });
});

describe('getAgentRiskSortValue', () => {
  it('orders by score, then open alerts, then last seen, with no score below a score of 0', () => {
    const values = [
      getAgentRiskSortValue({ riskScore: 55.5, alertCount: 0, lastSeen: undefined }),
      getAgentRiskSortValue({ riskScore: 0, alertCount: 0, lastSeen: undefined }),
      getAgentRiskSortValue({
        riskScore: undefined,
        alertCount: 4,
        lastSeen: '2026-01-01T00:00:00.000Z',
      }),
      getAgentRiskSortValue({
        riskScore: undefined,
        alertCount: 0,
        lastSeen: '2026-11-26T00:00:00.000Z',
      }),
      getAgentRiskSortValue({
        riskScore: undefined,
        alertCount: 0,
        lastSeen: '2026-11-20T00:00:00.000Z',
      }),
    ];
    expect([...values].sort().reverse()).toEqual(values);
  });
});

describe('filterBySearch', () => {
  const avery = mockPerson({
    entityId: 'user:avery@okta',
    name: 'Avery Quinn',
    emails: ['avery@example.com'],
  });
  const rows = [
    row({
      entityId: 'avery-install',
      accountEmails: ['aquinn@example.com'],
      accounts: [{ person: avery, emails: ['aquinn@example.com'], hasAccountRow: true }],
    }),
    row({
      entityId: 'other',
      hostName: 'ci-build',
      watchlistIds: ['departing'],
      accounts: [{ emails: ['sam@example.com'], hasAccountRow: true }],
    }),
  ];
  const ids = (query: string) => filterBySearch(rows, query, lookup).map((r) => r.entityId);

  it("matches the person's name and every email of the account", () => {
    expect(ids('avery')).toEqual(['avery-install']);
    expect(ids('Quinn')).toEqual(['avery-install']);
    expect(ids('aquinn@example.com')).toEqual(['avery-install']);
    expect(ids('sam@')).toEqual(['other']);
  });

  it('matches host and watchlist names, and needs every word', () => {
    expect(ids('departing')).toEqual(['other']);
    expect(ids('ci-build sam')).toEqual(['other']);
    expect(ids('ci-build avery')).toEqual([]);
    expect(ids('  ')).toEqual(['avery-install', 'other']);
  });
});
