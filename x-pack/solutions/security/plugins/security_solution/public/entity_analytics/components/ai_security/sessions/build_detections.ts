/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AgentInventoryRow } from '../types';
import { severityRank } from './build_session_list';

/** The strip shows at most this many rules. */
export const DETECTIONS_STRIP_MAX = 5;

export interface DetectionCount {
  readonly agentId: string;
  readonly rule: string;
  readonly severity?: string;
  readonly alerts: number;
}

/** One rule that fired in the window. */
export interface DetectionSummary {
  readonly rule: string;
  /** The highest severity the rule's alerts had. */
  readonly severity?: string;
  readonly alerts: number;
  /** The inventory rows the alerts are on, by row ID. */
  readonly rowIds: readonly string[];
}

export interface TopDetection {
  readonly rule: string;
  readonly severity?: string;
  /** Open alerts from this rule on the row. */
  readonly alerts: number;
}

export interface Detections {
  readonly strip: readonly DetectionSummary[];
  /** The most severe open detection of each row, by row ID. */
  readonly topByRow: ReadonlyMap<string, TopDetection>;
}

const compareSeverity = (
  a: { severity?: string; alerts: number },
  b: { severity?: string; alerts: number }
): number => severityRank(b.severity) - severityRank(a.severity) || b.alerts - a.alerts;

/**
 * Rolls per-agent counts up to the rows the page lists.
 */
export const buildDetections = (
  counts: readonly DetectionCount[],
  rows: readonly AgentInventoryRow[]
): Detections => {
  const rowOf = new Map<string, string>();
  rows.forEach((row) => {
    rowOf.set(row.entityId, row.entityId);
  });

  const byRule = new Map<string, { severity?: string; alerts: number; rowIds: Set<string> }>();
  const byRow = new Map<string, Map<string, TopDetection>>();
  counts.forEach(({ agentId, rule, severity, alerts }) => {
    const rowId = rowOf.get(agentId);
    if (!rowId) return;
    const summary = byRule.get(rule) ?? { alerts: 0, rowIds: new Set<string>() };
    byRule.set(rule, {
      severity:
        severityRank(severity) > severityRank(summary.severity) ? severity : summary.severity,
      alerts: summary.alerts + alerts,
      rowIds: summary.rowIds.add(rowId),
    });
    const rowRules = byRow.get(rowId) ?? new Map<string, TopDetection>();
    const known = rowRules.get(rule);
    rowRules.set(rule, {
      rule,
      severity:
        known && severityRank(known.severity) >= severityRank(severity) ? known.severity : severity,
      alerts: (known?.alerts ?? 0) + alerts,
    });
    byRow.set(rowId, rowRules);
  });

  const strip = [...byRule.entries()]
    .map(
      ([rule, { severity, alerts, rowIds }]): DetectionSummary => ({
        rule,
        severity,
        alerts,
        rowIds: [...rowIds],
      })
    )
    .sort((a, b) => compareSeverity(a, b) || a.rule.localeCompare(b.rule))
    .slice(0, DETECTIONS_STRIP_MAX);

  const topByRow = new Map<string, TopDetection>();
  byRow.forEach((rules, rowId) => {
    const [top] = [...rules.values()].sort(compareSeverity);
    if (top) topByRow.set(rowId, top);
  });
  return { strip, topByRow };
};
