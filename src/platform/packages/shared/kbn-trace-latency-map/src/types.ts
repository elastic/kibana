/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ESQLSearchResponse } from '@kbn/es-types';

/** Runs an ES|QL query. Hosts decide how: search strategy, API route, test double. */
export type RunEsql = (
  query: string,
  options?: { signal?: AbortSignal }
) => Promise<ESQLSearchResponse>;

/** The traces the map reads. */
export interface TraceSource {
  /** Comma-separated index patterns. Classic APM, legacy APM and OTel traces when absent. */
  indexPattern?: string;
  /** Absolute ISO timestamps. */
  timeRange: { from: string; to: string };
  /** ES|QL boolean expressions over raw fields, applied to every span. */
  filters?: string[];
  /**
   * Whatever else the host's `runEsql` or `loader` applies to every query (its own filters,
   * variables), as an opaque key: a change loads the map again. Never read by the map.
   */
  contextKey?: string;
}

/**
 * Whether the map counts every span, traces, each at its root span, or transactions: the
 * requests of one service, as spans that its host has already narrowed to them.
 */
export type LatencyMapUnit = 'spans' | 'traces' | 'transactions';

/** Duration statistics of a time range, in nanoseconds. */
export interface DurationStats {
  min: number;
  p90: number;
  p95: number;
  p99: number;
  max: number;
  spans: number;
}

/**
 * A region of the map: a time window and a duration range, in nanoseconds. Always a
 * whole number of cells once committed, so what is highlighted is what the condition
 * selects.
 */
export interface LatencyMapSelection {
  /** Inclusive, ISO. */
  from: string;
  /** Exclusive, ISO. */
  to: string;
  /** Inclusive. */
  minDuration: number;
  /** Exclusive. */
  maxDuration: number;
  /** Only the failed spans of the region. */
  failedOnly?: boolean;
  /**
   * What the selection was made from, such as a slowest-spans shortcut. Shown with its bounds.
   * Not part of the ES|QL condition, so a selection read back from a query carries none, and
   * moving or resizing drops it: the bounds are then no longer what the label named.
   */
  label?: string;
}

/** The counts of one cell a host loaded: `xi` is its time column, `yi` its duration row, from 0. */
export interface LatencyMapCellCounts {
  xi: number;
  yi: number;
  spans: number;
  failed: number;
}

/** The columns and rows a host loader counts into. */
export interface LatencyMapCellsRequest {
  /**
   * Column `xi` covers `[fromMs + xi * binMs, fromMs + (xi + 1) * binMs)`, in epoch
   * milliseconds. `fromMs` is a multiple of `binMs`, so the columns are epoch-aligned.
   */
  timeGrid: { fromMs: number; binMs: number; bins: number };
  /**
   * Where each duration row starts, in nanoseconds, ascending: row `yi` covers
   * `[rowEdges[yi], rowEdges[yi + 1])`. The first row also takes anything faster, the last
   * anything slower.
   */
  rowEdges: number[];
}

/**
 * Loads the map's data in place of its own ES|QL queries, for a host whose data ES|QL cannot
 * bin, such as pre-aggregated duration histograms. The same two steps: the statistics set
 * the rows, then the counts per cell. The source is the one the host passed, unchanged; the
 * host reads the time range from it and applies its own filters, which it names in
 * `source.contextKey` so that a change loads the map again.
 */
export interface LatencyMapLoader {
  loadStats: (source: TraceSource, options: { signal: AbortSignal }) => Promise<DurationStats>;
  loadCells: (
    source: TraceSource,
    request: LatencyMapCellsRequest,
    options: { signal: AbortSignal }
  ) => Promise<LatencyMapCellCounts[]>;
}

/** A cell of the map with its counts. */
export interface LatencyMapCell extends LatencyMapSelection {
  spans: number;
  failed: number;
}
