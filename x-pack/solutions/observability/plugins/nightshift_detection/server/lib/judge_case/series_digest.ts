/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SERIES_MAX_RANGES } from './constants';
import type { EvidenceRow, SeriesFields, SeriesRange, SeriesSkipReason } from './evidence_types';

/** A date as ES|QL serializes it. */
const ISO_DATE = /^\d{4}-\d{2}-\d{2}T/;

/** A row of the series: its date and measure. */
interface Point {
  period: string;
  time: number;
  value: number;
}

/** A stretch of rows above zero while it is read: its first and last row and its highest. */
interface RangeInProgress {
  start: Point;
  end: Point;
  peak: Point;
}

const toRange = ({ start, end, peak }: RangeInProgress): SeriesRange => ({
  from: start.period,
  to: end.period,
  peak_value: peak.value,
  peak_at: peak.period,
});

export type SeriesDigestOutcome = SeriesFields | { skipped: SeriesSkipReason };

export interface DigestSeriesParams {
  /** The rows the query returned, up to the cap, in any order. */
  rows: EvidenceRow[];
  /** The query returned more rows than `rows` holds. */
  overCap: boolean;
}

const hasValue = (value: unknown): boolean => value !== null && value !== undefined;

const isDateColumn = (rows: EvidenceRow[], column: string): boolean => {
  const values = rows.map((row) => row[column]).filter(hasValue);
  return (
    values.length > 0 &&
    values.every(
      (value) =>
        typeof value === 'string' && ISO_DATE.test(value) && !Number.isNaN(Date.parse(value))
    )
  );
};

const isNumericColumn = (rows: EvidenceRow[], column: string): boolean => {
  const values = rows.map((row) => row[column]).filter(hasValue);
  return values.length > 0 && values.every((value) => typeof value === 'number');
};

/**
 * Reads the rows of a `computed` result as a series: the first date column orders them, the only
 * other numeric column is the measure. A row with no date or no value is skipped and does not break
 * a range; only a row at zero does. A range is an unbroken stretch of rows above zero; the
 * {@link SERIES_MAX_RANGES} most recent are kept, in time order. It skips a result that is not a
 * series: no date column or several, no or several numeric columns, a negative value (which a count
 * never has), two rows in one period, periods of unequal length, or more rows than the cap.
 */
export const digestSeries = ({ rows, overCap }: DigestSeriesParams): SeriesDigestOutcome => {
  // A digest over the start of a longer series would say the wrong peak and the wrong last bucket.
  if (overCap) {
    return { skipped: 'series_over_cap' };
  }
  const columns = [...new Set(rows.flatMap((row) => Object.keys(row)))];
  const dateColumns = columns.filter((column) => isDateColumn(rows, column));
  const [dateColumn] = dateColumns;
  if (dateColumn === undefined) {
    return { skipped: 'no_date_column' };
  }
  const numericColumns = columns.filter(
    (column) => column !== dateColumn && isNumericColumn(rows, column)
  );
  if (numericColumns.length === 0) {
    return { skipped: 'no_numeric_column' };
  }
  if (numericColumns.length > 1) {
    return { skipped: 'several_numeric_columns' };
  }
  if (dateColumns.length > 1) {
    return { skipped: 'several_date_columns' };
  }
  const [measure] = numericColumns;

  const points = rows
    .flatMap((row): Point[] => {
      const period = row[dateColumn];
      const value = row[measure];
      return typeof period === 'string' && typeof value === 'number'
        ? [{ period, time: Date.parse(period), value }]
        : [];
    })
    .sort((a, b) => a.time - b.time);
  // Dates and numbers exist, but never on the same row: nothing to measure.
  if (points.length === 0) {
    return { skipped: 'no_numeric_column' };
  }
  if (points.some(({ value }) => value < 0)) {
    return { skipped: 'negative_values' };
  }
  const gaps = points.slice(1).map(({ time }, index) => time - points[index].time);
  if (gaps.includes(0)) {
    return { skipped: 'repeated_periods' };
  }
  if (gaps.some((gap) => gap !== gaps[0])) {
    return { skipped: 'uneven_periods' };
  }

  const ranges: RangeInProgress[] = [];
  let current: RangeInProgress | undefined;
  for (const point of points) {
    if (point.value <= 0) {
      current = undefined;
      continue;
    }
    if (!current) {
      current = { start: point, end: point, peak: point };
      ranges.push(current);
      continue;
    }
    current.end = point;
    if (point.value > current.peak.value) {
      current.peak = point;
    }
  }
  const omitted = Math.max(0, ranges.length - SERIES_MAX_RANGES);
  const last = points[points.length - 1];

  return {
    from: points[0].period,
    to: last.period,
    nonzero_row_ranges: ranges.slice(omitted).map(toRange),
    ...(omitted > 0 ? { ranges_omitted: omitted } : {}),
    last_row_value: last.value,
  };
};
