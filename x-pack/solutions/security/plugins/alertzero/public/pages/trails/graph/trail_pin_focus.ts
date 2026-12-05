/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Trail, TrailAlertRef, TrailNode } from '@kbn/alertzero-common';
import { isGroupNode } from '../trail_shared';

// Reads the alert list defensively: a group the server shaped differently lists no alerts.
const readAlerts = (node: TrailNode): TrailAlertRef[] => {
  const alerts: unknown = isGroupNode(node) ? node.details?.alerts : undefined;
  return Array.isArray(alerts) ? alerts : [];
};

/** True when a classification or decision node of the trail lists the alert. */
const listsAlert = (trail: Trail, alertId: string | undefined): boolean =>
  alertId !== undefined &&
  trail.nodes.some((node) => readAlerts(node).some(({ id }) => id === alertId));

/**
 * The trail with `alertId` as its one focus alert: `focusAlertId` is the alert and only its refs are
 * marked `isFocus`, so everything that follows the focus (the initial view, the focus cycle, the row
 * styling, the Summary's first group) follows the alert. The trail itself when no group lists the alert.
 */
export const withFocusAlert = (trail: Trail, alertId: string | undefined): Trail => {
  if (alertId === undefined || !listsAlert(trail, alertId)) return trail;

  const refocus = (alerts: TrailAlertRef[]): TrailAlertRef[] =>
    alerts.map((alert) => ({ ...alert, isFocus: alert.id === alertId }));

  return {
    ...trail,
    focusAlertId: alertId,
    nodes: trail.nodes.map((node): TrailNode => {
      if (node.type === 'classification') {
        return { ...node, details: { ...node.details, alerts: refocus(readAlerts(node)) } };
      }
      if (node.type === 'triage_decision') {
        return { ...node, details: { ...node.details, alerts: refocus(readAlerts(node)) } };
      }
      return node;
    }),
  };
};

/**
 * The trail with no focus alert: `focusAlertId` is gone and no alert ref is marked `isFocus`, for a
 * trail opened from a proposal, where the server's focus alert (the first alert) is only the lookup
 * key and must not be highlighted or drive the initial view. The trail itself when it has none.
 */
export const withoutFocusAlert = (trail: Trail): Trail => {
  const isMarked = (node: TrailNode): boolean => readAlerts(node).some(({ isFocus }) => isFocus);
  if (trail.focusAlertId === undefined && !trail.nodes.some(isMarked)) return trail;

  const unfocus = (alerts: TrailAlertRef[]): TrailAlertRef[] =>
    alerts.map((alert) => ({ ...alert, isFocus: false }));
  const { focusAlertId, ...rest } = trail;

  return {
    ...rest,
    nodes: trail.nodes.map((node): TrailNode => {
      if (node.type === 'classification') {
        return { ...node, details: { ...node.details, alerts: unfocus(readAlerts(node)) } };
      }
      if (node.type === 'triage_decision') {
        return { ...node, details: { ...node.details, alerts: unfocus(readAlerts(node)) } };
      }
      return node;
    }),
  };
};
