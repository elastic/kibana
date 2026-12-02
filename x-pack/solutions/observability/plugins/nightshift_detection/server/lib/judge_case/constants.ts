/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** The evidence id of the signal's own evidence, always the first item of a case. */
export const SIGNAL_EVIDENCE_ID = 'E1';

/**
 * The most rows of a `computed` query's result that are read to build its series fields; a result over it is no series. The
 * longest series Known failures sends is a lasting rise's evidence: 60 minutes before the change
 * plus the 360-minute window, in 1-minute buckets, so at most 420 rows. 500 leaves room above it.
 */
export const COMPUTED_SERIES_MAX_ROWS = 500;

/** The most `nonzero_row_ranges` a series item lists; a series with more keeps the most recent and counts the rest. */
export const SERIES_MAX_RANGES = 10;

/**
 * Every bound of the judge's case, in one place until a settings store exists. The numbers are
 * starting points, not measured values.
 */
export const JUDGE_CASE_SETTINGS = {
  /** Distinct evidence queries one run starts; a query past it is skipped, so one run cannot flood Elasticsearch. */
  max_evidence_queries_per_run: 40,
  /** Characters of the serialized evidence of one case; over it, members are dropped from the last. */
  max_evidence_chars: 60_000,
  /** Candidate events kept in a join case; the rest are counted in `omitted`. */
  max_candidates: 3,
  /** Members of one event whose evidence is read, so a large event does not fill the case. */
  members_per_event: 2,
  /**
   * Rows the case keeps of a member's `computed` evidence that is not a series: it is context for
   * a join, so it needs fewer than the signal's own. A series item holds flat series fields and no rows. A
   * `documents` member is listed uncut; its rows are not in the case.
   */
  member_computed_rows: 2,
  /** Reasons kept per candidate. */
  max_reasons: 5,
  /** Longest free-text string the caller gave (titles, summaries, reasons), in UTF-16 code units. */
  text_max_length: 1_000,
} as const;
