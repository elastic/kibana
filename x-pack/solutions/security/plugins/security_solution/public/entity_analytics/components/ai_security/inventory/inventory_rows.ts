/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  INVENTORY_MAX_ALERTS,
  INVENTORY_MAX_ANCESTORS,
  INVENTORY_MAX_FINDINGS,
  type InventoryReadRequest,
  type InventoryReadResponse,
} from '../../../../../common/entity_analytics/ai_security/groups/inventory_read';
import type { PolicyFinding } from '../../../../../common/entity_analytics/ai_security/policies/policy_types';
import { ALERT_WINDOW_DAYS, type GroupAlertCounts } from '../sessions/agent_alerts';
import type { DetectionCount } from '../sessions/build_detections';
import type { ReviewAlert } from '../sessions/build_session_list';
import type { AgentGroupRow } from '../types';

const DAY_MS = 24 * 60 * 60 * 1000;

/** Alerts in the order in which the list encounters their sessions. */
export const placeInventoryAlerts = (
  alerts: readonly ReviewAlert[],
  sessions: InventoryReadResponse['alerts'] | undefined
): Map<string, ReviewAlert[]> => {
  const placed = new Map<string, ReviewAlert[]>();
  for (const alert of alerts) {
    const sessionId = sessions?.[alert.id]?.sessionId;
    if (!sessionId) continue;
    const group = placed.get(sessionId);
    if (group) group.push(alert);
    else placed.set(sessionId, [alert]);
  }
  return placed;
};

export const getInventoryAlertStats = (
  alerts: readonly ReviewAlert[],
  sessions: InventoryReadResponse['alerts'] | undefined,
  now: number
) => {
  const counts = new Map<string, GroupAlertCounts>();
  const detections = new Map<string, DetectionCount>();
  const since = now - ALERT_WINDOW_DAYS * DAY_MS;
  for (const alert of [...placeInventoryAlerts(alerts, sessions).values()].flat()) {
    const groupKey = sessions?.[alert.id]?.assetKey;
    if (!groupKey || alert.workflowStatus === 'closed') continue;
    const severe = ['high', 'critical'].includes((alert.severity ?? '').toLowerCase());
    const recent = Date.parse(alert.timestamp) >= since;
    const known = counts.get(groupKey);
    counts.set(groupKey, {
      open: (known?.open ?? 0) + 1,
      recentSevere: (known?.recentSevere ?? 0) + (severe && recent ? 1 : 0),
    });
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
  return { counts, detections: [...detections.values()] };
};

const validId = (id: string | undefined) => id === undefined || (id.length > 0 && id.length <= 512);

export const buildInventoryRequest = (
  alerts: readonly ReviewAlert[],
  findings: readonly PolicyFinding[]
): { body: InventoryReadRequest; partial: boolean } => {
  // Count UTF-8 JSON bytes so long process ancestries also fit the default 1 MiB HTTP body limit.
  const encoder = new TextEncoder();
  let remainingBytes = 1024 * 1024 - JSON.stringify({ alerts: [], findings: [] }).length;
  const fitsRequest = (
    ref: InventoryReadRequest['alerts'][number] | InventoryReadRequest['findings'][number]
  ) => {
    const bytes = encoder.encode(JSON.stringify(ref)).byteLength + 1;
    if (bytes > remainingBytes) return false;
    remainingBytes -= bytes;
    return true;
  };
  const alertRefs = alerts
    .filter(({ id, sessionId, processEntityId, parentEntityId }) =>
      [id, sessionId, processEntityId, parentEntityId].every(validId)
    )
    .slice(0, INVENTORY_MAX_ALERTS)
    .map(({ id: alertId, sessionId, processEntityId, parentEntityId, ancestry }) => ({
      alertId,
      sessionId,
      processEntityId,
      parentEntityId,
      ancestry: ancestry.filter(validId).slice(0, INVENTORY_MAX_ANCESTORS),
    }))
    .filter(fitsRequest);
  // A finding can carry several policies, all referring to the same action.
  const findingRefs = new Map<string, InventoryReadRequest['findings'][number]>();
  let partial =
    alertRefs.length < alerts.length ||
    alerts.some(
      ({ ancestry }) => ancestry.length > INVENTORY_MAX_ANCESTORS || !ancestry.every(validId)
    );
  for (const { actionKey, conversationId, processEntityId, hostId } of findings) {
    if (findingRefs.has(actionKey)) continue;
    if (
      findingRefs.size >= INVENTORY_MAX_FINDINGS ||
      actionKey.length === 0 ||
      actionKey.length > 1400 ||
      ![conversationId, processEntityId, hostId].every(validId)
    ) {
      partial = true;
      continue;
    }
    if (conversationId || processEntityId) {
      const reference = { actionKey, conversationId, processEntityId, hostId };
      if (fitsRequest(reference)) findingRefs.set(actionKey, reference);
      else partial = true;
    }
  }
  return { body: { alerts: alertRefs, findings: [...findingRefs.values()] }, partial };
};

export const buildInventoryRows = (
  groups: InventoryReadResponse['groups'] | undefined,
  alertCounts: ReadonlyMap<string, GroupAlertCounts>
): AgentGroupRow[] =>
  Object.values(groups ?? {}).map((group) => {
    const stats = alertCounts.get(group.key);
    return { ...group, openAlerts: stats?.open ?? 0, recentSevereAlerts: stats?.recentSevere ?? 0 };
  });
