/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import dateMath from '@kbn/datemath';
import type { InvestigationSummary } from '@kbn/agentic-investigations-plugin/common';
import type { ServiceRecord } from '@kbn/nightshift-investigations-plugin/common';
import { serviceState } from '../ownership/ownership_model';

/** What the heatmap's rows are. None of them needs tags. */
export type HeatmapRows = 'severity' | 'service' | 'trigger';

export const HEATMAP_SEVERITY_ROWS = ['critical', 'high', 'medium', 'low', 'none'] as const;
export type HeatmapSeverity = (typeof HEATMAP_SEVERITY_ROWS)[number];

/** Rows beyond this many collapse into "Other", so a busy week stays readable. */
export const MAX_HEATMAP_ROWS = 12;
export const OTHER_ROW = 'Other';
export const NO_SERVICE_ROW = '(no service)';

const HOUR = 3_600_000;

export interface HeatmapCell {
  rowKey: string;
  start: number;
  end: number;
  count: number;
  /** The highest severity among the investigations in this cell. */
  topSeverity?: HeatmapSeverity;
  bySeverity: Record<HeatmapSeverity, number>;
}

export interface HeatmapRow {
  key: string;
  total: number;
  topSeverity?: HeatmapSeverity;
}

export interface HeatmapSeries {
  rows: HeatmapRow[];
  /** `rows.length` arrays of `buckets.length` cells. */
  cells: HeatmapCell[][];
  buckets: Array<{ start: number; end: number }>;
  bucketMs: number;
  maxCount: number;
  total: number;
  /** The busiest cell, for the summary line. */
  busiest?: HeatmapCell;
  /** With a fixed set of rows: how many there are in all, of which `rows` is one window. */
  totalRows?: number;
}

const emptySeverity = (): Record<HeatmapSeverity, number> => ({
  critical: 0,
  high: 0,
  medium: 0,
  low: 0,
  none: 0,
});

export const severityOf = (investigation: InvestigationSummary): HeatmapSeverity =>
  investigation.metadata.severity ?? 'none';

const SEVERITY_ORDER = new Map(HEATMAP_SEVERITY_ROWS.map((severity, index) => [severity, index]));

const higher = (a: HeatmapSeverity | undefined, b: HeatmapSeverity): HeatmapSeverity =>
  a === undefined || SEVERITY_ORDER.get(b)! < SEVERITY_ORDER.get(a)! ? b : a;

/**
 * Services an investigation concerns: the alert's own `service.name:<x>` rule tag, and the
 * services the agent recorded as impacted. Prose entity names ("kube-dns and cluster nodes") are
 * not services.
 */
export const servicesOf = (investigation: InvestigationSummary): string[] => {
  const names = new Set<string>();
  for (const subject of investigation.subjects) {
    for (const tag of subject.snapshot?.rule_tags ?? []) {
      const match = /^service\.name:(.+)$/.exec(tag);
      if (match) {
        names.add(match[1].trim().toLowerCase());
      }
    }
  }
  for (const entity of investigation.impact?.entities ?? []) {
    const name = (entity.name ?? entity.id).trim().toLowerCase();
    if (/^[a-z0-9][a-z0-9._-]*$/.test(name)) {
      names.add(name);
    }
  }
  return names.size > 0 ? [...names].sort() : [NO_SERVICE_ROW];
};

/** What started the investigation: the alert rule, or how a person started it. */
export const triggerOf = (investigation: InvestigationSummary): string => {
  const [first] = investigation.subjects;
  if (!first) {
    return 'Manual';
  }
  switch (first.type) {
    case 'alert':
      return first.snapshot?.rule_category || first.snapshot?.rule_name || 'Alert';
    case 'slack_thread':
      return 'Slack thread';
    case 'significant_event':
      return 'Significant event';
    default:
      return 'Manual';
  }
};

const rowKeysOf = (investigation: InvestigationSummary, rows: HeatmapRows): string[] => {
  switch (rows) {
    case 'severity':
      return [severityOf(investigation)];
    case 'service':
      return servicesOf(investigation);
    case 'trigger':
      return [triggerOf(investigation)];
  }
};

/** Hourly up to a day and a half, six-hourly up to two weeks, daily beyond. */
export const bucketMsFor = (spanMs: number): number =>
  spanMs <= 36 * HOUR ? HOUR : spanMs <= 14 * 24 * HOUR ? 6 * HOUR : 24 * HOUR;

/**
 * Counts investigations by when they were opened, per row and time bucket. An investigation with
 * several services counts once in each service row, so a service row total can add up to more
 * than the investigations shown.
 */
export const buildHeatmapSeries = ({
  investigations,
  rangeFrom,
  rangeTo,
  rows,
  fixedRows,
  now = new Date(),
}: {
  investigations: InvestigationSummary[];
  rangeFrom: string;
  rangeTo: string;
  rows: HeatmapRows;
  /**
   * Service rows that are listed whether or not they have investigations (a team's known and
   * confirmed services). Only these are rows: others are left out, not folded into "Other". They
   * are ranked by how many investigations they have, then how severe, and `window` picks a page.
   */
  fixedRows?: { keys: readonly string[]; offset: number; limit: number };
  now?: Date;
}): HeatmapSeries => {
  const from = dateMath.parse(rangeFrom, { forceNow: now })?.valueOf();
  const to = dateMath.parse(rangeTo, { roundUp: true, forceNow: now })?.valueOf();
  if (from === undefined || to === undefined || !(to > from)) {
    return { rows: [], cells: [], buckets: [], bucketMs: HOUR, maxCount: 0, total: 0 };
  }

  const bucketMs = bucketMsFor(to - from);
  // Buckets end on bucket boundaries (UTC), so "now" is the right edge of the last cell.
  const firstStart = Math.floor(from / bucketMs) * bucketMs;
  const buckets: Array<{ start: number; end: number }> = [];
  for (let start = firstStart; start < to; start += bucketMs) {
    buckets.push({ start, end: start + bucketMs });
  }

  const perRow = new Map<string, Map<number, HeatmapCell>>();
  const totals = new Map<string, number>();
  let total = 0;
  for (const investigation of investigations) {
    const opened = Date.parse(investigation.created_at);
    if (!Number.isFinite(opened) || opened < from || opened > to) {
      continue;
    }
    total += 1;
    const bucketIndex = Math.min(
      buckets.length - 1,
      Math.max(0, Math.floor((opened - firstStart) / bucketMs))
    );
    const severity = severityOf(investigation);
    for (const key of rowKeysOf(investigation, rows)) {
      totals.set(key, (totals.get(key) ?? 0) + 1);
      const row = perRow.get(key) ?? new Map<number, HeatmapCell>();
      perRow.set(key, row);
      const cell = row.get(bucketIndex) ?? {
        rowKey: key,
        start: buckets[bucketIndex].start,
        end: buckets[bucketIndex].end,
        count: 0,
        bySeverity: emptySeverity(),
      };
      cell.count += 1;
      cell.bySeverity[severity] += 1;
      cell.topSeverity = higher(cell.topSeverity, severity);
      row.set(bucketIndex, cell);
    }
  }

  let rowKeys: string[];
  let totalRows: number | undefined;
  if (fixedRows) {
    const worst = (key: string): number => {
      let top: HeatmapSeverity | undefined;
      for (const cell of perRow.get(key)?.values() ?? []) {
        if (cell.topSeverity) {
          top = higher(top, cell.topSeverity);
        }
      }
      return top === undefined ? HEATMAP_SEVERITY_ROWS.length : SEVERITY_ORDER.get(top)!;
    };
    const ranked = [...new Set(fixedRows.keys)].sort(
      (a, b) =>
        (totals.get(b) ?? 0) - (totals.get(a) ?? 0) || worst(a) - worst(b) || a.localeCompare(b)
    );
    totalRows = ranked.length;
    rowKeys = ranked.slice(fixedRows.offset, fixedRows.offset + fixedRows.limit);
  } else if (rows === 'severity') {
    // Always the full scale, so an empty severity is visible as empty.
    rowKeys = [...HEATMAP_SEVERITY_ROWS];
  } else {
    // The worst severity a row has seen: with services as rows, the service in trouble comes first.
    const worstOf = (key: string): number => {
      let worst: HeatmapSeverity | undefined;
      for (const cell of perRow.get(key)?.values() ?? []) {
        if (cell.topSeverity) {
          worst = higher(worst, cell.topSeverity);
        }
      }
      return worst === undefined ? HEATMAP_SEVERITY_ROWS.length : SEVERITY_ORDER.get(worst)!;
    };
    const ranked = [...totals.entries()].sort(
      (a, b) =>
        // Keep the "(no service)" row last: it says where tagging is missing, not where it is busy.
        Number(a[0] === NO_SERVICE_ROW) - Number(b[0] === NO_SERVICE_ROW) ||
        (rows === 'service' ? worstOf(a[0]) - worstOf(b[0]) : 0) ||
        b[1] - a[1] ||
        a[0].localeCompare(b[0])
    );
    rowKeys = ranked.slice(0, MAX_HEATMAP_ROWS).map(([key]) => key);
    if (ranked.length > MAX_HEATMAP_ROWS) {
      rowKeys[MAX_HEATMAP_ROWS - 1] = OTHER_ROW;
    }
  }

  // Rows folded into "Other" are merged into it cell by cell.
  const shown = new Set(rowKeys);
  const merged = new Map<string, Map<number, HeatmapCell>>();
  for (const [key, row] of perRow) {
    if (fixedRows && !shown.has(key)) {
      continue;
    }
    const target = shown.has(key) ? key : OTHER_ROW;
    const into = merged.get(target) ?? new Map<number, HeatmapCell>();
    merged.set(target, into);
    for (const [index, cell] of row) {
      const existing = into.get(index);
      if (!existing) {
        into.set(index, { ...cell, rowKey: target, bySeverity: { ...cell.bySeverity } });
        continue;
      }
      existing.count += cell.count;
      for (const severity of HEATMAP_SEVERITY_ROWS) {
        existing.bySeverity[severity] += cell.bySeverity[severity];
        if (cell.bySeverity[severity] > 0) {
          existing.topSeverity = higher(existing.topSeverity, severity);
        }
      }
    }
  }

  let maxCount = 0;
  let busiest: HeatmapCell | undefined;
  const cells = rowKeys.map((key) =>
    buckets.map((bucket, index) => {
      const cell = merged.get(key)?.get(index) ?? {
        rowKey: key,
        start: bucket.start,
        end: bucket.end,
        count: 0,
        bySeverity: emptySeverity(),
      };
      if (cell.count > maxCount) {
        maxCount = cell.count;
        busiest = cell;
      }
      return cell;
    })
  );

  const heatmapRows = rowKeys.map((key, rowIndex): HeatmapRow => {
    let topSeverity: HeatmapSeverity | undefined;
    for (const cell of cells[rowIndex]) {
      if (cell.topSeverity) {
        topSeverity = higher(topSeverity, cell.topSeverity);
      }
    }
    return {
      key,
      total: cells[rowIndex].reduce((sum, cell) => sum + cell.count, 0),
      topSeverity,
    };
  });

  return {
    rows: heatmapRows,
    cells,
    buckets,
    bucketMs,
    maxCount,
    total,
    busiest,
    ...(totalRows !== undefined ? { totalRows } : {}),
  };
};

/** Whether an investigation belongs to a clicked cell. */
export const matchesHeatmapCell = (
  investigation: InvestigationSummary,
  cell: { rows: HeatmapRows; rowKey: string; start: number; end: number },
  knownRowKeys: ReadonlySet<string>
): boolean => {
  const opened = Date.parse(investigation.created_at);
  if (!(opened >= cell.start && opened < cell.end)) {
    return false;
  }
  return rowKeysOf(investigation, cell.rows).some((key) =>
    cell.rowKey === OTHER_ROW ? !knownRowKeys.has(key) || key === OTHER_ROW : key === cell.rowKey
  );
};

/**
 * The service rows for a chosen team: its known and confirmed services (a suggestion is only a
 * guess), plus any known or confirmed service the team's investigations mention, so a service
 * shows even when it has none.
 */
export const teamServiceRowKeys = ({
  services,
  teams,
  investigations,
}: {
  services: readonly ServiceRecord[];
  teams: readonly string[];
  investigations: readonly InvestigationSummary[];
}): string[] => {
  const keep = new Set<string>();
  const trusted = new Set<string>();
  for (const service of services) {
    const state = serviceState(service);
    if (service.no_record || (state !== 'confirmed' && state !== 'known')) {
      continue;
    }
    const name = service.name.trim().toLowerCase();
    trusted.add(name);
    if (service.owner && teams.includes(service.owner.team)) {
      keep.add(name);
    }
  }
  for (const investigation of investigations) {
    for (const name of servicesOf(investigation)) {
      if (trusted.has(name)) {
        keep.add(name);
      }
    }
  }
  return [...keep];
};
