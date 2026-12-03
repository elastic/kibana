/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useMemo } from 'react';
import { getGroupAlertStats } from '../sessions/agent_alerts';
import { buildAgentGroups } from '../sessions/agent_groups';
import { getSessionsState, type SessionsState } from '../sessions/sessions_state';
import { useSessionAlerts } from '../sessions/use_session_alerts';
import type { AgentGroupRow } from '../types';
import { useSessionRecords, useSessionsEnabled } from './use_session_summaries';
import { getRequesterKey, useRequesterPeople } from './use_requester_people';

/**
 * The Agents tab's rows: sessions grouped by `getAgentGroup`, their alerts from each session's own
 * source, and, when Entity Store is installed, the person and their risk read through the requester's
 * user row. The store is read last and adds columns. It is never needed for a row to exist.
 */
export const useAgentGroups = () => {
  const sessions = useSessionRecords();
  const alerts = useSessionAlerts();
  const enabled = useSessionsEnabled();
  const state: SessionsState = getSessionsState({
    enabled,
    isLoading: sessions.isLoading,
    isError: sessions.isError,
    missing: sessions.data?.missing,
  });
  const alertStats = useMemo(
    () => getGroupAlertStats(sessions.data?.data ?? [], alerts.data ?? [], Date.now()),
    [sessions.data, alerts.data]
  );
  const base = useMemo(
    () => buildAgentGroups(sessions.data?.data ?? [], alertStats.counts),
    [sessions.data, alertStats.counts]
  );
  const people = useRequesterPeople(base);
  const rows = useMemo((): readonly AgentGroupRow[] => {
    const byAccount = people.data?.byAccount;
    if (!byAccount?.size) return base;
    return base.map((row) => {
      const found =
        row.accountEmail && byAccount.get(getRequesterKey(row.toolName, row.accountEmail));
      return found
        ? {
            ...row,
            person: found.person,
            personRisk: found.personRisk,
            accountEntityId: found.accountEntityId,
          }
        : row;
    });
  }, [base, people.data]);
  return {
    rows,
    detectionCounts: alertStats.detections,
    /** The space has an Entity Store index. */
    storeInstalled: people.data?.installed ?? false,
    sessionsState: state,
    isLoading: enabled && sessions.isLoading,
    isError: sessions.isError,
    alertsUnavailable: alerts.isError,
  };
};
