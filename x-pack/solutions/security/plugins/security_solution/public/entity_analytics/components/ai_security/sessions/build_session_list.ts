/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { RunAlertRecord } from '../activity/types';
import { rankSessionAlerts } from '../activity/notable_session';
import type { SessionRecord } from './session_records';

const SEVERITY_ORDER: Readonly<Record<string, number>> = {
  low: 1,
  medium: 2,
  high: 3,
  critical: 4,
};
export const severityRank = (severity: string | undefined): number =>
  (severity && SEVERITY_ORDER[severity.toLowerCase()]) || 0;

/** An alert, with the places its source says which session it is in. */
export interface ReviewAlert extends RunAlertRecord {
  /** The source documents of the alert (`kibana.alert.ancestors.id`). */
  readonly sourceIds: readonly string[];
  /** What matched, from the alert's source event or process. */
  readonly evidence?: string;
  /** The session ID in the alert's own source, or failing that in the source event it was built from. */
  readonly sessionId?: string;
  /**
   * The detection the alert's own event names (`rule.name`), as Elastic Defend's behaviour rules do. The Security rule
   * that raised the alert can be a wide one that says nothing about what happened.
   */
  readonly eventRuleName?: string;
  readonly processName?: string;
  readonly userName?: string;
  /** The alert was built from a generated document (`tags` has `poc-mock`). */
  readonly isMock?: boolean;
}

/** The riskiest alert that fired in a session. */
export interface SessionDetection {
  /** The alert this detection shows: opening the session selects the action it fired on. */
  readonly alertId?: string;
  readonly rule: string;
  /** The detection the alert's own event names, when it does. */
  readonly eventRuleName?: string;
  readonly severity?: string;
  /** The highest severity among the session's open alerts. Absent when none is open. */
  readonly openSeverity?: string;
  readonly evidence?: string;
  readonly riskScore?: number;
  /** Alerts that fired in the session, open or not. */
  readonly alertCount: number;
  readonly openAlerts: number;
}

export interface SessionListRow {
  readonly session: SessionRecord;
  readonly detection?: SessionDetection;
}

const isOpen = ({ workflowStatus }: RunAlertRecord): boolean => workflowStatus !== 'closed';

/**
 * Ties each alert to a session. An alert reaches its session by the session ID in its source, or,
 * where the session has none, by the launch process in its ancestry. An alert in no session is left out.
 */
export const placeAlertsInSessions = (
  sessions: readonly SessionRecord[],
  alerts: readonly ReviewAlert[]
): Map<string, ReviewAlert[]> => {
  const byId = new Map(
    sessions.flatMap(
      (session): Array<[string, SessionRecord]> =>
        session.vendorSessionId ? [[session.vendorSessionId, session]] : []
    )
  );
  const byProcess = new Map(
    sessions.flatMap(
      (session): Array<[string, SessionRecord]> =>
        session.processEntityId ? [[session.processEntityId, session]] : []
    )
  );
  const alertsBySession = new Map<string, ReviewAlert[]>();
  alerts.forEach((alert) => {
    const session =
      (alert.sessionId && byId.get(alert.sessionId)) ||
      [alert.processEntityId, alert.parentEntityId, ...alert.ancestry]
        .map((id) => (id ? byProcess.get(id) : undefined))
        .find((found) => !!found);
    if (session) {
      alertsBySession.set(session.id, [...(alertsBySession.get(session.id) ?? []), alert]);
    }
  });
  return alertsBySession;
};

/** Every session, with the ones an alert fired in first. */
export const buildSessionList = (
  sessions: readonly SessionRecord[],
  alerts: readonly ReviewAlert[]
): SessionListRow[] => {
  const alertsBySession = placeAlertsInSessions(sessions, alerts);

  const rows = sessions.map((session): SessionListRow => {
    const found = alertsBySession.get(session.id) ?? [];
    const ranked = rankSessionAlerts(
      found.map(({ id }) => id),
      found
    ).alerts;
    const open = ranked.filter(isOpen);
    const top = (open.length > 0 ? open : ranked)[0];
    return {
      session,
      detection: top && {
        alertId: top.id,
        rule: top.ruleName ?? '',
        eventRuleName: found.find(({ id }) => id === top.id)?.eventRuleName,
        severity: top.severity,
        openSeverity: open
          .map(({ severity }) => severity)
          .sort((a, b) => severityRank(b) - severityRank(a))[0],
        evidence: found.find(({ id }) => id === top.id)?.evidence,
        riskScore: top.riskScore,
        alertCount: ranked.length,
        openAlerts: open.length,
      },
    };
  });

  return rows.sort(
    (a, b) =>
      Number((b.detection?.openAlerts ?? 0) > 0) - Number((a.detection?.openAlerts ?? 0) > 0) ||
      severityRank(b.detection?.severity) - severityRank(a.detection?.severity) ||
      b.session.start.localeCompare(a.session.start)
  );
};
