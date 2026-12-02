/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { placeAlertsInSessions, type ReviewAlert } from './build_session_list';
import type { DetectionCount } from './build_detections';
import type { SessionRecord } from './session_records';

/** Open high or critical alerts from this many days count as suspicious activity, and the detections strip reads the same window. */
export const ALERT_WINDOW_DAYS = 7;

export interface AgentAlertCounts {
  readonly open: number;
  /** Open high or critical alerts from the last 7 days: the "Suspicious activity" signal. */
  readonly recentSevere: number;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Each agent's alerts, from the sessions the alerts landed in. The alert's own source decides the
 * session (see `placeAlertsInSessions`), and the session names the agent, so nothing here reads an
 * Entity Store stamp or row. A session with no agent contributes to no agent.
 */
export const getAgentAlertStats = (
  sessions: readonly SessionRecord[],
  alerts: readonly ReviewAlert[],
  now: number
): { counts: ReadonlyMap<string, AgentAlertCounts>; detections: DetectionCount[] } => {
  const placed = placeAlertsInSessions(sessions, alerts);
  const agentOf = new Map(
    sessions.flatMap(
      (session): Array<[string, string]> => (session.agentId ? [[session.id, session.agentId]] : [])
    )
  );
  const since = now - ALERT_WINDOW_DAYS * DAY_MS;
  const counts = new Map<string, AgentAlertCounts>();
  const detections = new Map<string, DetectionCount>();
  placed.forEach((sessionAlerts, sessionId) => {
    const agentId = agentOf.get(sessionId);
    if (!agentId) return;
    sessionAlerts
      .filter(({ workflowStatus }) => workflowStatus !== 'closed')
      .forEach((alert) => {
        const severe = ['high', 'critical'].includes((alert.severity ?? '').toLowerCase());
        const recent = new Date(alert.timestamp).getTime() >= since;
        const known = counts.get(agentId);
        counts.set(agentId, {
          open: (known?.open ?? 0) + 1,
          recentSevere: (known?.recentSevere ?? 0) + (severe && recent ? 1 : 0),
        });
        if (recent && alert.ruleName) {
          const key = `${agentId}|${alert.ruleName}|${alert.severity ?? ''}`;
          const detection = detections.get(key);
          detections.set(key, {
            agentId,
            rule: alert.ruleName,
            severity: alert.severity,
            alerts: (detection?.alerts ?? 0) + 1,
          });
        }
      });
  });
  return { counts, detections: [...detections.values()] };
};
