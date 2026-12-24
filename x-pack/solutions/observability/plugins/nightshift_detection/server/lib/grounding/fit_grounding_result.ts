/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { cutText } from '../../utils/string_utils';
import { GROUNDING_BOUNDS } from './grounding_limits';
import type {
  GroundingOutcome,
  LogSummary,
  SampledRow,
  SampledRows,
  SeriesBucket,
  SummaryOutcome,
} from './types';

const ELLIPSIS = '…';
const { min_cell_chars: minCellChars, min_patterns_before_trimming_columns: minPatterns } =
  GROUNDING_BOUNDS;

const sizeOf = (value: unknown): number => JSON.stringify(value).length;

/** Check the final tool payload, including refusals and metadata that cannot safely be truncated. */
export const fitGroundingResult = <T>(result: GroundingOutcome<T>): GroundingOutcome<T> => {
  if (sizeOf(result) <= GROUNDING_BOUNDS.max_result_chars) return result;
  if (result.status === 'unknown_field') {
    const columns = [...result.columns];
    while (columns.length && sizeOf({ ...result, columns }) > GROUNDING_BOUNDS.max_result_chars) {
      columns.pop();
    }
    if (sizeOf({ ...result, columns }) <= GROUNDING_BOUNDS.max_result_chars)
      return { ...result, columns };
  }
  return {
    status: 'error',
    reason: 'Result exceeds the character budget. Request fewer fields or a narrower scope.',
  };
};

const cutRow = ({ ref, row }: SampledRow, maxChars: number): SampledRow => ({
  ref,
  row: Object.fromEntries(
    Object.entries(row).map(([name, cell]) => [
      name,
      typeof cell === 'string' ? cutText(cell, maxChars, ELLIPSIS).text : cell,
    ])
  ),
});

/**
 * Cuts cells at `max_cell_chars`, then keeps rows (at most `max_sample_rows`, at least one) while
 * the serialized result fits `max_result_chars`. A single row that still does not fit has its
 * cells cut shorter. `truncated` says rows were left out.
 */
export const fitSampleToBudget = ({ rows, truncated, ...metadata }: SampledRows): SampledRows => {
  let cutRows = rows
    .slice(0, GROUNDING_BOUNDS.max_sample_rows)
    .map((row) => cutRow(row, GROUNDING_BOUNDS.max_cell_chars));
  // The envelope the tool adds around the rows counts too.
  const base = {
    status: 'found',
    partial: true,
    truncated: false,
    ...metadata,
  };
  const fits = (kept: number): boolean =>
    sizeOf({ ...base, rows: cutRows.slice(0, kept) }) <= GROUNDING_BOUNDS.max_result_chars;

  let kept = cutRows.length;
  while (kept > 1 && !fits(kept)) {
    kept -= 1;
  }
  let cellChars: number = GROUNDING_BOUNDS.max_cell_chars;
  while (cellChars > minCellChars && !fits(kept)) {
    cellChars = Math.max(minCellChars, Math.floor(cellChars / 2));
    cutRows = cutRows.map((row) => cutRow(row, cellChars));
  }
  return {
    rows: cutRows.slice(0, kept),
    truncated: truncated || kept < rows.length,
    ...metadata,
  };
};

/**
 * Cuts the series of a summary outcome that has no summary to cut (an empty window, a failed
 * read): buckets go oldest first until the result fits, and the digest always stays. Without it,
 * a long series would turn the outcome into a bare budget error, which loses the digest.
 */
export const fitOutcomeSeriesToBudget = (outcome: SummaryOutcome): SummaryOutcome => {
  if (!('series' in outcome) || outcome.series === undefined) return outcome;
  const { series } = outcome;
  const fitsWith = (buckets: SeriesBucket[]): boolean =>
    sizeOf({ ...outcome, series: { ...series, buckets } }) <= GROUNDING_BOUNDS.max_result_chars;
  let buckets = series.buckets;
  while (buckets.length > 0 && !fitsWith(buckets)) {
    buckets = buckets.slice(0, -1);
  }
  return {
    ...outcome,
    series: {
      ...series,
      buckets,
      buckets_omitted: series.buckets_omitted + series.buckets.length - buckets.length,
    },
  };
};

const withinBudget = (summary: LogSummary): boolean =>
  sizeOf({ status: 'found', partial: true, ...summary }) <= GROUNDING_BOUNDS.max_result_chars;

/**
 * Cuts a summary to `max_result_chars`: patterns beyond the top ten, then pattern and example text
 * cut short, then series buckets (newest kept), then patterns beyond the top three, then the
 * examples' context when column names alone cannot make room, then column names (the last groups
 * first), then the rest of the patterns but one, recording the patterns, buckets and names left
 * out. The counts, the span and the series digest always stay.
 */
export const fitSummaryToBudget = (summary: LogSummary): LogSummary => {
  const topPatterns = summary.patterns.slice(0, GROUNDING_BOUNDS.max_patterns);
  const fitted: LogSummary = {
    ...summary,
    patterns: topPatterns.map(({ example, ...pattern }) => ({
      ...pattern,
      pattern: cutText(pattern.pattern, GROUNDING_BOUNDS.max_pattern_chars, ELLIPSIS).text,
      ...(example === undefined
        ? {}
        : { example: cutText(example, GROUNDING_BOUNDS.max_example_chars, ELLIPSIS).text }),
    })),
    patterns_omitted: summary.patterns_omitted + summary.patterns.length - topPatterns.length,
    ...(summary.examples
      ? {
          examples: summary.examples.map(({ example, ...metadata }) => ({
            ...metadata,
            example: cutText(example, GROUNDING_BOUNDS.max_example_chars, ELLIPSIS).text,
          })),
        }
      : {}),
  };

  const { series } = fitted;
  if (series) {
    let buckets = series.buckets;
    while (buckets.length > 0 && !withinBudget({ ...fitted, series: { ...series, buckets } })) {
      buckets = buckets.slice(0, -1);
    }
    fitted.series = {
      ...series,
      buckets,
      buckets_omitted: series.buckets_omitted + series.buckets.length - buckets.length,
    };
  }

  // Column names are what a follow-up sample picks its fields from, so patterns past the top few
  // go first; only then names, and last the top patterns.
  while (fitted.patterns.length > minPatterns && !withinBudget(fitted)) {
    fitted.patterns = fitted.patterns.slice(0, -1);
    fitted.patterns_omitted += 1;
  }

  // When dropping every name would not be enough, the examples' context goes first, whole: two
  // distinct requests could share a shortened identifier.
  const columnCount = fitted.columns.reduce((count, { names }) => count + names.length, 0);
  const withoutColumns = {
    ...fitted,
    columns: [],
    columns_omitted: fitted.columns_omitted + columnCount,
  };
  if (!withinBudget(withoutColumns)) {
    fitted.patterns = fitted.patterns.map(({ context, ...pattern }) => pattern);
    if (fitted.examples) {
      fitted.examples = fitted.examples.map(({ context, ...example }) => example);
    }
  }

  let columns = fitted.columns.map((group) => ({ ...group, names: [...group.names] }));
  let columnsOmitted = fitted.columns_omitted;
  while (
    columns.length > 0 &&
    !withinBudget({ ...fitted, columns, columns_omitted: columnsOmitted })
  ) {
    const last = columns[columns.length - 1];
    last.names.pop();
    columnsOmitted += 1;
    if (last.names.length === 0) columns = columns.slice(0, -1);
  }
  fitted.columns = columns;
  fitted.columns_omitted = columnsOmitted;

  while (fitted.patterns.length > 1 && !withinBudget(fitted)) {
    fitted.patterns = fitted.patterns.slice(0, -1);
    fitted.patterns_omitted += 1;
  }
  return fitted;
};
