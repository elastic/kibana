/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useMemo } from 'react';
import { placeAlertsInSessions } from '../sessions/build_session_list';
import { useSessionAlerts } from '../sessions/use_session_alerts';
import type { AgentAlert } from '../types';
import { useAgentSessionRecords } from './use_session_summaries';

/**
 * The agent's open alerts, found from the sessions they landed in. An alert's own source names its
 * session and the session names the agent, so this works in a space with no Entity Store.
 */
export const useAiAgentAlerts = (agentId: string) => {
  const records = useAgentSessionRecords(agentId);
  const alerts = useSessionAlerts();
  const data = useMemo((): { alerts: AgentAlert[]; unavailable: boolean } => {
    const placed = placeAlertsInSessions(records.data?.data ?? [], alerts.data ?? []);
    return {
      unavailable: alerts.isError,
      alerts: [...placed.values()]
        .flat()
        .filter(({ workflowStatus }) => workflowStatus !== 'closed')
        .map(
          (alert): AgentAlert => ({
            id: alert.id,
            index: alert.index ?? '',
            timestamp: alert.timestamp,
            ruleName: alert.ruleName,
            severity: alert.severity,
            status: alert.workflowStatus,
            riskScore: alert.riskScore,
            processName: alert.processName,
            userName: alert.userName,
            isMock: !!alert.isMock,
          })
        )
        .sort((a, b) => b.timestamp.localeCompare(a.timestamp)),
    };
  }, [records.data, alerts.data, alerts.isError]);
  return { data, isLoading: records.isLoading || alerts.isLoading };
};
