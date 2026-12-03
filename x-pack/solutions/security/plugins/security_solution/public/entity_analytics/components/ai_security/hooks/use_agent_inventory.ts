/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useMemo } from 'react';
import { getAgentAlertStats } from '../sessions/agent_alerts';
import { buildAgentInventory, withRequesterAccounts } from '../sessions/build_agent_inventory';
import { getSessionsState, type SessionsState } from '../sessions/sessions_state';
import { useSessionAlerts } from '../sessions/use_session_alerts';
import type { AgentSessionStats } from '../types';
import { useRequesterAccounts, useStoreAgents } from './use_ai_agents';
import { getRequesterAccountId } from '../utils';
import {
  useAgentSessionStats,
  useSessionRecords,
  useSessionsEnabled,
} from './use_session_summaries';

const NO_STATS: ReadonlyMap<string, AgentSessionStats> = new Map();

/**
 * What the Agents tab shows. The session summaries are the base: one row per agent they name, with
 * its alerts found from the sessions the alerts are in. Entity Store, where it is installed, adds
 * its row for the same agent. With the sessions setting off the page has no base, so it falls back
 * to the store's rows alone, as an earlier version did.
 */
export const useAgentInventory = () => {
  const store = useStoreAgents();
  const stats = useAgentSessionStats();
  const sessions = useSessionRecords();
  const alerts = useSessionAlerts();
  const enabled = useSessionsEnabled();
  const state: SessionsState = getSessionsState({
    enabled,
    isLoading: stats.isLoading,
    isError: stats.isError,
    missing: stats.data?.missing,
  });
  const alertStats = useMemo(
    () => getAgentAlertStats(sessions.data?.data ?? [], alerts.data ?? [], Date.now()),
    [sessions.data, alerts.data]
  );
  // The requester's own user row, for agents the store has no row for. It is how a person is found
  // when the store holds users and no agents.
  const summaryAgentIds = useMemo(() => [...(stats.data?.data.keys() ?? [])], [stats.data]);
  const requesters = useRequesterAccounts(summaryAgentIds);
  const inventory = useMemo(() => {
    const storeRows = store.data?.rows ?? [];
    if (!enabled) {
      return {
        rows: storeRows.map((row) => ({
          ...row,
          hasStoreRow: true,
          alertCount: 0,
          recentSevereAlertCount: 0,
        })),
        storeOnlyCount: 0,
      };
    }
    const built = buildAgentInventory({
      stats: stats.data?.data ?? NO_STATS,
      storeRows,
      alertCounts: alertStats.counts,
    });
    const lookups = requesters.data?.byAgentId;
    if (!lookups?.size) return built;
    return { ...built, rows: withRequesterAccounts(built.rows, lookups, getRequesterAccountId) };
  }, [enabled, store.data, stats.data, alertStats.counts, requesters.data]);
  return {
    rows: inventory.rows,
    storeOnlyCount: inventory.storeOnlyCount,
    detectionCounts: alertStats.detections,
    /** The space has an Entity Store index. */
    storeInstalled: store.data?.installed ?? false,
    /**
     * The store holds agent rows. Agent risk and watchlists exist only then, so a store with users
     * and no agents shows neither.
     */
    storeHasAgents: (store.data?.rows.length ?? 0) > 0,
    sessionsState: state,
    isLoading: store.isLoading || (enabled && (stats.isLoading || sessions.isLoading)),
    isError: store.isError,
    alertsUnavailable: alerts.isError,
  };
};
