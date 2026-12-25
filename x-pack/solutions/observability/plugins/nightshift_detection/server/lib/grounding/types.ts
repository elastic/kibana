/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EvidenceLines } from '../strategies/known_failures/parse_evidence_query';

/** Where a read came from: what a ref set and a result's provenance name. */
export type ResolvedOrigin =
  | { type: 'evidence'; detection_id: string; evidence_id: string }
  | { type: 'source'; source_id: string };

/**
 * A scope turned into what a query needs. `lines` is a population of documents; `series` is an
 * evidence item whose query counts them per bucket, so its population is the lines it counted.
 */
export interface ResolvedScope extends EvidenceLines {
  origin: ResolvedOrigin;
  /**
   * For a series item, or a lines item planned with its series: the query whose buckets the digest
   * is computed from.
   */
  seriesQuery?: string;
  /** Where the level before the change ends: the digest's `before` reads the buckets earlier than it. */
  seriesSplitAt?: string;
}

/** Why a read was refused before any data request: each names what the agent can change. */
export type GroundingRefusal =
  | { status: 'no_case' }
  | { status: 'unknown_evidence'; evidence_id: string }
  | { status: 'unknown_source'; source_id: string }
  | { status: 'window_too_wide'; max_minutes: number }
  | { status: 'where_required' }
  /** `columns` lists the scope's column names, so the agent can pick a real one. */
  | { status: 'unknown_field'; field: string; columns: string[] }
  | { status: 'not_readable'; reason: string };

/** A read that failed, which the agent can retry. */
export interface GroundingError {
  status: 'error';
  reason: string;
}

/**
 * What a tool returns. `found` carries the data; `partial` says a remote cluster or linked project
 * was skipped, so the data is not complete. `empty` and `error` are results, never throws.
 */
export type GroundingOutcome<T> =
  | ({ status: 'found'; partial?: true } & T)
  | { status: 'empty'; partial?: true }
  | GroundingError
  | GroundingRefusal;

/** One kind of message in a scope. */
export interface LogPattern {
  ref: string;
  example?: string;
  context?: Record<string, string>;
  pattern: string;
  count: number;
  /** Absent when the indicator's projection hides `@timestamp`. */
  first_seen?: string;
  last_seen?: string;
}

/** Context belongs to this example only, not to every line in the pattern. */
export interface LogExample {
  ref: string;
  example: string;
  context?: Record<string, string>;
}

/** The column names of a scope that hold a value, grouped by their first dotted part. */
export interface ColumnGroup {
  /** `kubernetes` for `kubernetes.pod.name`; empty for a column with no dot. */
  prefix: string;
  /** Names with the prefix removed. */
  names: string[];
}

export interface SeriesBucket {
  period: string;
  matches: number;
}

/** The whole series of an item that counts per bucket, computed in code. */
export interface SeriesDigest {
  buckets: number;
  total: number;
  peak: SeriesBucket;
  first_non_zero?: string;
  last_non_zero?: string;
  /**
   * The level before the change: the buckets earlier than the item's split, with their lowest,
   * highest and median matches. Absent without a split, or when no bucket is earlier.
   */
  before?: SeriesLevel;
  /** The same level for the buckets from the split on. Absent without a split, or when none is. */
  after?: SeriesLevel;
}

/** The lowest, highest and median matches of a run of buckets. */
export interface SeriesLevel {
  buckets: number;
  lowest: number;
  highest: number;
  median: number;
}

/**
 * `ok`: the patterns are of the text field. `no_text_field`: the scope has no text column to group.
 * `unavailable`: grouping failed, so `examples` holds lines of the text field and `patterns` is empty.
 */
export type PatternsState = 'ok' | 'no_text_field' | 'unavailable';

/** What a summary says of the series it read, for an item with its own series query. */
export interface SeriesRead {
  /** The digest and the newest buckets that fit. */
  series?: { digest: SeriesDigest; buckets: SeriesBucket[]; buckets_omitted: number };
  /** Why there is no digest: the series query failed, while the lines were read. */
  series_error?: string;
}

export interface LogSummary extends SeriesRead {
  /** Lines in the scope. */
  total: number;
  /** Lines with no value in `field`, so in no pattern. */
  lines_without_field?: number;
  /** Absent when the indicator's projection hides `@timestamp`. */
  first_seen?: string;
  last_seen?: string;
  /** The text column the patterns group, when there is one. */
  field?: string;
  patterns_state: PatternsState;
  patterns: LogPattern[];
  patterns_omitted: number;
  examples?: LogExample[];
  columns: ColumnGroup[];
  columns_omitted: number;
  /** The query that ran, for a read of a source, so a ref can be traced. */
  query?: string;
}

/**
 * What a summary returns. The series is read next to the lines, so a window with no lines (a
 * drop to zero) and a lines read that failed keep it: the level before the change is still what
 * the reader needs.
 */
export type SummaryOutcome =
  | GroundingOutcome<LogSummary>
  | (({ status: 'empty'; partial?: true } | GroundingError) & SeriesRead);

export type SampledCell = string | number | boolean;

export interface SampledRow {
  ref: string;
  row: Record<string, SampledCell>;
}

export interface SampledRows {
  rows: SampledRow[];
  /** The preview omitted populated fields from one or more rows. */
  fields_omitted?: true;
  /** More rows matched than are returned. */
  truncated: boolean;
  query?: string;
}
