/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { placeAlertsInSessions, type ReviewAlert } from './build_session_list';
import type { DetectionCount } from './build_detections';
import { getSessionGroup } from './agent_groups';
import type { SessionRecord } from './session_records';

/** Open high or critical alerts from this many days count as suspicious activity, and the detections strip reads the same window. */
export const ALERT_WINDOW_DAYS = 30;

export interface GroupAlertCounts {
  readonly open: number;
  /** Open high or critical alerts from the last 30 days: the "Suspicious activity" signal. */
  readonly recentSevere: number;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Each grouping's alerts, from the sessions the alerts landed in. The alert's own source decides the
 * session (see `placeAlertsInSessions`) and the session decides the grouping, so nothing here reads an
 * Entity Store stamp or row. A session in no grouping contributes to none.
 */
export const getGroupAlertStats = (
  sessions: readonly SessionRecord[],
  alerts: readonly ReviewAlert[],
  now: number
): { counts: ReadonlyMap<string, GroupAlertCounts>; detections: DetectionCount[] } => {
  const placed = placeAlertsInSessions(sessions, alerts);
  const groupOf = new Map(
    sessions.flatMap((session): Array<[string, string]> => {
      const group = getSessionGroup(session);
      return group ? [[session.id, group.key]] : [];
    })
  );
  const since = now - ALERT_WINDOW_DAYS * DAY_MS;
  const counts = new Map<string, GroupAlertCounts>();
  const detections = new Map<string, DetectionCount>();
  placed.forEach((sessionAlerts, sessionId) => {
    const groupKey = groupOf.get(sessionId);
    if (!groupKey) return;
    sessionAlerts
      .filter(({ workflowStatus }) => workflowStatus !== 'closed')
      .forEach((alert) => {
        const severe = ['high', 'critical'].includes((alert.severity ?? '').toLowerCase());
        const recent = new Date(alert.timestamp).getTime() >= since;
        const known = counts.get(groupKey);
        counts.set(groupKey, {
          open: (known?.open ?? 0) + 1,
          recentSevere: (known?.recentSevere ?? 0) + (severe && recent ? 1 : 0),
        });
        if (recent && alert.ruleName) {
          const key = `${groupKey}|${alert.ruleName}|${alert.severity ?? ''}`;
          const detection = detections.get(key);
          detections.set(key, {
            groupKey,
            rule: alert.ruleName,
            severity: alert.severity,
            alerts: (detection?.alerts ?? 0) + 1,
          });
        }
      });
  });
  return { counts, detections: [...detections.values()] };
};
