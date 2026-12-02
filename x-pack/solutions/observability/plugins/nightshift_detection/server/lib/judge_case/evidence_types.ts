/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** The most rows of a query's result that are kept; the judge reads a sample, not the whole result. */
export const EVIDENCE_MAX_ROWS = 5;

/** The longest a cell is kept, in UTF-16 code units, so one log line cannot fill the judge's case. */
export const EVIDENCE_MAX_CELL_LENGTH = 500;

/** How long one evidence query may run, in milliseconds, before it is reported as timed out. */
export const EVIDENCE_TIMEOUT_MS = 20_000;

/** The longest error message that is kept, in UTF-16 code units. */
export const EVIDENCE_MAX_MESSAGE_LENGTH = 500;

/**
 * Why an evidence query gave no result. Closed so the judge's case and the activity log can tell the
 * three apart without parsing a message.
 * - `query_failed`: the query is not valid ES|QL, Elasticsearch rejected it, a shard failed, the
 *   response was partial (a skipped cluster or project), or it was missing its `columns` or
 *   `values`. A shard failure is an error, never a result with fewer rows.
 * - `timeout`: the query ran longer than its timeout or the client's request timeout.
 * - `aborted`: the caller's signal fired, for example because the run ended.
 */
export const EVIDENCE_ERROR_REASONS = ['query_failed', 'timeout', 'aborted'] as const;

export type EvidenceErrorReason = (typeof EVIDENCE_ERROR_REASONS)[number];

/**
 * One value of a kept row. A value that is not one of these (an array of values, an object) is
 * serialized to a string, so the judge reads text.
 */
export type EvidenceCell = string | number | boolean | null;

/**
 * A kept row, keyed by column name. It holds every column with a value in at least one kept row;
 * ES|QL never returns two columns with the same name.
 */
export type EvidenceRow = Record<string, EvidenceCell>;

/** One unbroken stretch of rows above zero, as the dates of the rows read. */
export interface SeriesRange {
  /** The date of the first row of the range, in ISO 8601. */
  from: string;
  /** The date of the last row of the range. */
  to: string;
  /** The highest value in the range, the first when tied, and the date of its row. */
  peak_value: number;
  peak_at: string;
}

/**
 * What the rows of a result say as a series: a date column and one numeric column, no negative
 * value, equally spaced dates and no repeated date, over every row the query returned (at most
 * {@link COMPUTED_SERIES_MAX_ROWS}), sorted by the date column. The fields sit flat on the item.
 * Each describes the rows read between `from` and `to`, not the incident's onset.
 */
export interface SeriesFields {
  /** The earliest date of the rows read, in ISO 8601. */
  from: string;
  /** The latest date of the rows read, in ISO 8601. */
  to: string;
  /**
   * The unbroken stretches of rows above zero, in time order; `[]` when no row is above zero. At
   * most `SERIES_MAX_RANGES`: the most recent when there are more.
   */
  nonzero_row_ranges: SeriesRange[];
  /** How many older ranges were left out; present only when above 0. */
  ranges_omitted?: number;
  /**
   * The value of the newest row read, `null` when that row has no value; its time is the window's
   * end less one bucket, which the query and `as_of` give.
   */
  last_row_value: number | null;
}

/** What a result that is not a series has of the series fields: none. */
interface NoSeries {
  nonzero_row_ranges?: undefined;
}

/**
 * The query returned rows. The reader holds the first {@link EVIDENCE_MAX_ROWS} of them, for the
 * judge's tool; the judge's case lists them without their values. A result that is a series also
 * has the {@link SeriesFields}.
 */
export type FoundEvidence = {
  result: 'found';
  /** At most {@link EVIDENCE_MAX_ROWS} rows, the first ones the query returned. */
  rows: EvidenceRow[];
  /** The rows the query returned, up to {@link COMPUTED_SERIES_MAX_ROWS}; the series fields cover them. */
  rows_read: number;
  /**
   * The query returned more rows than `rows` holds. It is asked for {@link COMPUTED_SERIES_MAX_ROWS}
   * and one more, so this says only that there were more, not how many.
   */
  rows_truncated: boolean;
  /** A cell of `rows` was cut at {@link EVIDENCE_MAX_CELL_LENGTH} code units, so a value in `rows` is clipped. */
  cells_truncated: boolean;
} & (SeriesFields | NoSeries);

/**
 * The query ran and returned nothing to read: no rows, or one row whose every cell was null (an
 * aggregate over no matches, which a single matched row with no value cannot be told apart from).
 * Not a refutation: the window may have passed, the data may not have arrived yet, or the query may
 * not match what the rule counted, so the judge reads it as no evidence. More rows with no value
 * are `found`, with empty rows. On a `no_data` signal the same result is consistent with the
 * silence the strategy saw, though still not a confirmation: data may arrive after the window.
 */
export interface EmptyEvidence {
  result: 'empty';
}

/** The query could not be answered. */
export interface ErroredEvidence {
  result: 'error';
  reason: EvidenceErrorReason;
  /**
   * What went wrong, for the activity log and the judge's case; at most
   * {@link EVIDENCE_MAX_MESSAGE_LENGTH} code units.
   */
  message: string;
}

/** What running one evidence query gave. */
export type EvidenceResult = FoundEvidence | EmptyEvidence | ErroredEvidence;

/**
 * The query was not run because the run had already started its maximum number of evidence
 * queries (`query_cap`), so there is nothing to read, and it is no evidence either way.
 */
export interface SkippedEvidence {
  result: 'skipped';
  reason: 'query_cap';
}

/**
 * What reading one evidence query for a run gave: a result of {@link runEvidence}, or a skip. The
 * case's own `case_budget` skip is set when it drops an item to fit, and is not a read result.
 */
export type ReadEvidenceResult = EvidenceResult | SkippedEvidence;
