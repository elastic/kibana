/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  type InventoryAlertSession,
  type InventoryReadResponse,
  type PlacedSessions,
} from '../../../../../common/entity_analytics/ai_security/groups/inventory_read';
import { getEvidenceAsset } from '../../../../../common/entity_analytics/ai_security/groups/asset_evidence';
import type { PolicyFinding } from '../../../../../common/entity_analytics/ai_security/policies/policy_types';
import { ALERT_WINDOW_DAYS, type GroupAlertCounts } from '../sessions/agent_alerts';
import type { DetectionCount } from '../sessions/build_detections';
import { severityRank, type ReviewAlert } from '../sessions/build_session_list';
import { getShortRuleName } from '../components/detection_badge';
import type { AgentGroupRow } from '../types';

const DAY_MS = 24 * 60 * 60 * 1000;

/** Alerts in the order in which the list encounters their sessions. */
export const placeInventoryAlerts = (
  alerts: readonly ReviewAlert[],
  sessions: PlacedSessions | undefined
): Map<string, ReviewAlert[]> => {
  const placed = new Map<string, ReviewAlert[]>();
  for (const alert of alerts) {
    const sessionId = sessions?.[alert.id]?.sessionId;
    const group = sessionId ? placed.get(sessionId) : undefined;
    if (group) group.push(alert);
    else if (sessionId) placed.set(sessionId, [alert]);
  }
  return placed;
};

/** The open alert of an inventory row a cell names: the most severe, the newest of them, under the name a lead gives it. */
export interface TopAlert {
  readonly name: string;
  readonly severity?: string;
}

export const getInventoryAlertStats = (
  alerts: readonly ReviewAlert[],
  sessions: PlacedSessions | undefined,
  now: number
) => {
  const counts = new Map<string, GroupAlertCounts>();
  const detections = new Map<string, DetectionCount>();
  const topAlerts = new Map<string, TopAlert & { timestamp: string }>();
  const since = now - ALERT_WINDOW_DAYS * DAY_MS;
  const open = [...placeInventoryAlerts(alerts, sessions).values()]
    .flat()
    .filter(({ id, workflowStatus }) => !!sessions?.[id]?.assetKey && workflowStatus !== 'closed');
  for (const alert of open) {
    const groupKey = sessions?.[alert.id]?.assetKey ?? '';
    const severe = ['high', 'critical'].includes((alert.severity ?? '').toLowerCase());
    const recent = Date.parse(alert.timestamp) >= since;
    const known = counts.get(groupKey);
    counts.set(groupKey, {
      open: (known?.open ?? 0) + 1,
      recentSevere: (known?.recentSevere ?? 0) + (severe && recent ? 1 : 0),
    });
    if (recent) {
      const top = topAlerts.get(groupKey);
      const better =
        !top ||
        severityRank(alert.severity) > severityRank(top.severity) ||
        (severityRank(alert.severity) === severityRank(top.severity) &&
          alert.timestamp > top.timestamp);
      if (better) {
        topAlerts.set(groupKey, {
          name: alert.eventRuleName ?? getShortRuleName(alert.ruleName ?? ''),
          severity: alert.severity,
          timestamp: alert.timestamp,
        });
      }
    }
    if (recent && alert.ruleName) {
      const key = `${groupKey}|${alert.ruleName}|${alert.severity ?? ''}`;
      detections.set(key, {
        groupKey,
        rule: alert.ruleName,
        severity: alert.severity,
        alerts: (detections.get(key)?.alerts ?? 0) + 1,
      });
    }
  }
  return { counts, detections: [...detections.values()], topAlerts };
};

/**
 * Join the page's own alerts and findings to the sessions the inventory read returned, by the identities their
 * sources recorded. Nothing about the evidence goes to the server.
 */
export const placeEvidence = (
  read: Pick<InventoryReadResponse, 'sessions' | 'conversations' | 'processes'> | undefined,
  alerts: readonly ReviewAlert[],
  findings: readonly PolicyFinding[]
): { alerts: PlacedSessions; findings: PlacedSessions } => {
  if (!read) return { alerts: {}, findings: {} };
  const lookup = (ids: Readonly<Record<string, string>>) =>
    ({
      get: (id: string) => {
        const sessionId = Object.hasOwn(ids, id) ? ids[id] : undefined;
        return sessionId !== undefined && Object.hasOwn(read.sessions, sessionId)
          ? read.sessions[sessionId]
          : undefined;
      },
    }) as ReadonlyMap<string, InventoryAlertSession>;
  const index = { byConversation: lookup(read.conversations), byProcess: lookup(read.processes) };
  const placedAlerts: Record<string, InventoryAlertSession | undefined> = {};
  for (const alert of alerts) {
    const match = getEvidenceAsset(alert, index);
    if (match) placedAlerts[alert.id] = match;
  }
  const placedFindings: Record<string, InventoryAlertSession | undefined> = {};
  for (const finding of findings) {
    // A finding can carry several policies for one action. The first is the one that places it.
    const match = Object.hasOwn(placedFindings, finding.actionKey)
      ? undefined
      : getEvidenceAsset(finding, index);
    if (match) placedFindings[finding.actionKey] = match;
  }
  return { alerts: placedAlerts, findings: placedFindings };
};

export const buildInventoryRows = (
  groups: InventoryReadResponse['groups'] | undefined,
  alertCounts: ReadonlyMap<string, GroupAlertCounts>
): AgentGroupRow[] =>
  Object.values(groups ?? {}).map((group) => {
    const stats = alertCounts.get(group.key);
    return { ...group, openAlerts: stats?.open ?? 0, recentSevereAlerts: stats?.recentSevere ?? 0 };
  });
