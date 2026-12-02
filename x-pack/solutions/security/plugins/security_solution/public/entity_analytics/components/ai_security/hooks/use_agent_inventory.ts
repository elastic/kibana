/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useMemo } from 'react';
import { getAgentAlertStats } from '../sessions/agent_alerts';
import { buildAgentInventory } from '../sessions/build_agent_inventory';
import { getSessionsState, type SessionsState } from '../sessions/sessions_state';
import { useSessionAlerts } from '../sessions/use_session_alerts';
import type { AgentSessionStats } from '../types';
import { useStoreAgents } from './use_ai_agents';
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
    return buildAgentInventory({
      stats: stats.data?.data ?? NO_STATS,
      storeRows,
      alertCounts: alertStats.counts,
    });
  }, [enabled, store.data, stats.data, alertStats.counts]);
  return {
    rows: inventory.rows,
    storeOnlyCount: inventory.storeOnlyCount,
    detectionCounts: alertStats.detections,
    /** Entity Store is installed in the space. Risk, watchlists and the person need it. */
    storeInstalled: store.data?.installed ?? false,
    sessionsState: state,
    isLoading: store.isLoading || (enabled && (stats.isLoading || sessions.isLoading)),
    isError: store.isError,
    alertsUnavailable: alerts.isError,
  };
};
