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

export interface ReachPopulation {
  source_id: string;
  from: string;
  to: string;
  where: ResolvedPair[];
}

/**
 * A scope turned into what a query needs. `lines` is a population of documents; `series` is an
 * evidence item whose query counts them per bucket, so its population is the lines it counted.
 */
export interface ResolvedScope extends EvidenceLines {
  origin: ResolvedOrigin;
  /**
   * The query whose buckets the digest is computed from: the item's own query for a series item,
   * or the planned series query when one is set, including a lines item that fell back to a count
   * query.
   */
  seriesQuery?: string;
  /** Where the level before the change ends: the digest's `before` reads the buckets earlier than it. */
  seriesSplitAt?: string;
  /**
   * For an item planned with a history, whether its evidence is lines or a count query: the matches
   * per hour before the change, and the query for the source's first line.
   */
  history?: { query: string; dataStartQuery: string; onDemand?: true };
  /** For a source scope: the pairs that mark a failing row, counted with the total. */
  failing?: ResolvedPair[];
  reachPopulation?: ReachPopulation;
}

/**
 * How a pair matches its column: `value` a whole value in a text or boolean column; `equals` any
 * other column; `phrase` words in order in analyzed text; `substring` characters in a keyword.
 */
export type PairMatch = 'value' | 'equals' | 'phrase' | 'substring';

/** A `where` or `failing` pair with how its column is matched. */
export interface ResolvedPair {
  field: string;
  value: string | number | boolean;
  match: PairMatch;
}

/** Why a read was refused before any data request: each names what the agent can change. */
export type GroundingRefusal =
  | { status: 'no_case' }
  | { status: 'unknown_evidence'; evidence_id: string }
  | { status: 'unknown_source'; source_id: string }
  | {
      status: 'window_too_wide';
      max_minutes: number;
      suggested_window: { from: string; to: string };
    }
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

/**
 * The matches per hour over whole hours before the change, so an existing level reads as chronic.
 * Hours before the source's data start are not counted.
 */
export interface HistoryDigest {
  /** Whole hours read, after the hours before the data start are dropped. */
  hours: number;
  hours_with_matches: number;
  first_non_zero?: string;
  last_non_zero?: string;
  /** The lowest, highest and median matches per hour. */
  level: Omit<SeriesLevel, 'buckets'>;
  /** The first line of the source in the history window, whatever it matches. */
  data_start: string;
}

/** Why the history is not measured; the agent states it and does not guess a normal level. */
export type HistoryNotMeasuredReason =
  | 'no_plan'
  /** The one reason a shorter range may settle. */
  | 'timed_out'
  | 'read_failed'
  | 'data_start_unavailable'
  | 'not_enough_history';

/** What a summary says of the history it read, for an item planned with one. */
export interface HistoryRead {
  history?:
    | { digest: HistoryDigest }
    | { not_measured: true; reason: HistoryNotMeasuredReason; message?: string };
}

/** The result of reading an evidence item's history alone. */
export type EvidenceHistoryOutcome =
  | ({ status: 'found' } & Required<HistoryRead>)
  | { status: 'not_readable'; reason: string };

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

/** The matches from a change to the end of its series. */
export interface SinceChange {
  matches: number;
  minutes: number;
  /** `matches` per hour, to compare with the hourly history. */
  per_hour: number;
  /** Matches in the preceding 60 minutes for a change lasting at least an hour. */
  before_per_hour?: number;
  /** For shorter changes, matches over the same number of preceding minutes. */
  before_same_minutes?: number;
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
export interface SeriesRead extends HistoryRead {
  /**
   * The digest only. `window_end` is where the query read to; `since_change` runs from the
   * change to it.
   */
  series?: {
    digest: SeriesDigest;
    /** Absent for a series of under two buckets, whose spacing is unknown. */
    window_end?: string;
    since_change?: SinceChange;
  };
  /** Why there is no digest: the series query failed, while the lines were read. */
  series_error?: string;
}

export interface LogSummary extends SeriesRead {
  /** Lines in the scope. */
  total: number;
  /**
   * Lines matching the `failing` pairs, counted in the same read as `total`. Absent without the
   * pairs or when `total` is 0.
   */
  failing?: number;
  /** Reference to the read that measured both `failing` and `total`. */
  reach_ref?: string;
  /**
   * The query that read `failing` and `total`, for a read of a source whose `query` is the grouping
   * read instead, so `reach_ref` can be traced.
   */
  reach_query?: string;
  /** Source, window and filters that define the denominator. */
  reach_population?: ReachPopulation;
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
  queries_omitted?: true;
}

/**
 * What a summary returns. The series is read next to the lines, so a window with no lines (a
 * drop to zero) and a lines read that failed keep it: the level before the change is still what
 * the reader needs.
 */
export type SummaryOutcome =
  | GroundingOutcome<LogSummary>
  | (({ status: 'empty' } | GroundingError) & SeriesRead & { partial?: true });

export type SampledCell = string | number | boolean;

export interface SampledRow {
  ref: string;
  row: Record<string, SampledCell>;
}

export interface SampledRows {
  field_types?: Record<string, string>;
  rows: SampledRow[];
  /** The preview omitted populated fields from one or more rows. */
  fields_omitted?: true;
  /** Requested names that are not columns of the scope; the rows hold the other names. */
  unknown_fields?: string[];
  /** More rows matched than are returned. */
  truncated: boolean;
  query?: string;
  /** The second query when both ends required separate reads. */
  oldest_query?: string;
  /** The oldest-first query failed. The returned rows came from the newest-first query. */
  oldest_read_failed?: true;
  /** The response budget left out `query` or `oldest_query`; the rows' refs still come from them. */
  queries_omitted?: true;
}
