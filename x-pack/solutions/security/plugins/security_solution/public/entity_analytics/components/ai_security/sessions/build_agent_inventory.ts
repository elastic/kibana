/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AgentRow, AgentInventoryRow, AgentSessionStats, SignedInAccount } from '../types';
import {
  getAccountEmail,
  getAgentIdentity,
  getSignedInAccounts,
  type AccountLookup,
} from '../utils';
import type { AgentAlertCounts } from './agent_alerts';

export type StoreAgentRow = AgentRow & { readonly accounts: readonly SignedInAccount[] };

const NO_ALERTS: AgentAlertCounts = { open: 0, recentSevere: 0 };

/** The row for an agent only the session summaries name. Its name is its account and tool, and nothing else is known about it. */
const toSummaryRow = (
  agentId: string,
  stats: AgentSessionStats,
  alerts: AgentAlertCounts
): AgentInventoryRow | undefined => {
  const identity = getAgentIdentity(agentId);
  if (!identity) return undefined;
  const email = identity.isAccountRow ? getAccountEmail(agentId) : undefined;
  return {
    ...identity,
    hasStoreRow: false,
    watchlistIds: [],
    accountEmails: email ? [email] : [],
    accountIds: [],
    dependsOnIds: [],
    dataSources: stats.sources,
    lastSeen: stats.lastSessionAt,
    alertCount: alerts.open,
    recentSevereAlertCount: alerts.recentSevere,
    sessionStats: stats,
    accounts: email ? [{ emails: [email], hasAccountRow: false }] : [],
  };
};

export interface AgentInventory {
  /** The agents the session summaries name, most recently active first. */
  readonly rows: readonly AgentInventoryRow[];
  /** Agents Entity Store holds that have no session in the window. They stay out of the list. */
  readonly storeOnlyCount: number;
}

/**
 * The Agents list. The base is the session summaries, one row per `gen_ai.agent.id`, so a space with
 * no Entity Store has the list. Where the store holds the same agent, its row adds the person, risk,
 * watchlists and criticality. A session with no agent ID (the vendor reported no account) is in no row.
 */
export const buildAgentInventory = ({
  stats,
  storeRows,
  alertCounts,
}: {
  readonly stats: ReadonlyMap<string, AgentSessionStats>;
  readonly storeRows: readonly StoreAgentRow[];
  readonly alertCounts: ReadonlyMap<string, AgentAlertCounts>;
}): AgentInventory => {
  const storeById = new Map(storeRows.map((row) => [row.entityId, row]));
  const rows = [...stats.entries()]
    .flatMap(([agentId, agentStats]): AgentInventoryRow[] => {
      const alerts = alertCounts.get(agentId) ?? NO_ALERTS;
      const stored = storeById.get(agentId);
      const row = stored
        ? ({
            ...stored,
            hasStoreRow: true,
            alertCount: alerts.open,
            recentSevereAlertCount: alerts.recentSevere,
            sessionStats: agentStats,
            dataSources: [...new Set([...stored.dataSources, ...agentStats.sources])],
          } satisfies AgentInventoryRow)
        : toSummaryRow(agentId, agentStats, alerts);
      return row ? [row] : [];
    })
    .sort((a, b) =>
      (b.sessionStats?.lastSessionAt ?? '').localeCompare(a.sessionStats?.lastSessionAt ?? '')
    );
  return { rows, storeOnlyCount: storeRows.filter(({ entityId }) => !stats.has(entityId)).length };
};

/**
 * Gives each agent the store has no row for the person its requester's user row resolves to. The
 * requester's user ID is `user:{email}@{tool}`, so no agent row is needed. An agent with a store row
 * keeps the people its row names.
 */
export const withRequesterAccounts = (
  rows: readonly AgentInventoryRow[],
  lookups: ReadonlyMap<string, AccountLookup>,
  getAccountId: (agentId: string) => string | undefined
): readonly AgentInventoryRow[] =>
  rows.map((row) => {
    const accountId = row.hasStoreRow ? undefined : getAccountId(row.entityId);
    const lookup = lookups.get(row.entityId);
    return accountId && lookup
      ? {
          ...row,
          accountIds: [accountId],
          accounts: getSignedInAccounts(
            { accountIds: [accountId], accountEmails: row.accountEmails },
            new Map([[accountId, lookup]])
          ),
        }
      : row;
  });
