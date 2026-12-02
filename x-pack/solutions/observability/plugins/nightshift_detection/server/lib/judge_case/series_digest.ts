/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ESQL_NUMBER_TYPES } from '@kbn/esql-language';
import { SERIES_MAX_RANGES } from './constants';
import type { EvidenceRow, SeriesFields, SeriesRange } from './evidence_types';

/** `@kbn/esql-language` has no list of date types. */
const DATE_TYPES: readonly string[] = ['date', 'date_nanos'];
/** The numeric types without the counters: a counter is a running total, not a count per bucket. */
const NUMERIC_TYPES: readonly string[] = ESQL_NUMBER_TYPES.filter(
  (type) => !type.startsWith('counter_')
);

/** A row of the series: its date and measure, which is `null` when the row has no value. */
interface Point {
  period: string;
  time: number;
  value: number | null;
}

/** A row with a value. */
interface ValuedPoint extends Point {
  value: number;
}

/** A stretch of rows above zero while it is read: its first and last row and its highest. */
interface RangeInProgress {
  start: ValuedPoint;
  end: ValuedPoint;
  peak: ValuedPoint;
}

const toRange = ({ start, end, peak }: RangeInProgress): SeriesRange => ({
  from: start.period,
  to: end.period,
  peak_value: peak.value,
  peak_at: peak.period,
});

export interface DigestSeriesParams {
  /** Every row the query returned, in any order; the caller does not call this for a cut result. */
  rows: EvidenceRow[];
  /** The ES|QL type of each column of the result, by name. */
  columnTypes: ReadonlyMap<string, string | undefined>;
}

const hasType = (types: readonly string[], type: string | undefined): boolean =>
  type !== undefined && types.includes(type);

/**
 * Reads the rows of a result as a series, finding its columns by their ES|QL type, not their
 * values: the only date column (`date` or `date_nanos`) orders the rows, the only other numeric
 * column (`long`, `integer`, `double` or `unsigned_long`) is the measure. A row with no date is
 * skipped. A row with no value is a row of the series whose value is unknown, so like a row at zero
 * it ends a range. A range is an unbroken stretch of rows above zero; the
 * {@link SERIES_MAX_RANGES} most recent are kept, in time order. It returns `undefined` for a
 * result that is not a series: no date column or several, no or several numeric columns, a
 * negative value (which a count never has), a multivalued date or value cell, no row with a value, two rows in one period, or periods
 * of unequal length. A result cut at the row cap is no series, and the caller does not digest it:
 * a digest over the start of a longer series would say the wrong peak and the wrong last bucket.
 */
export const digestSeries = ({
  rows,
  columnTypes,
}: DigestSeriesParams): SeriesFields | undefined => {
  const columns = [...new Set(rows.flatMap((row) => Object.keys(row)))];
  const dateColumns = columns.filter((column) => hasType(DATE_TYPES, columnTypes.get(column)));
  const [dateColumn] = dateColumns;
  if (dateColumn === undefined) {
    return undefined;
  }
  const numericColumns = columns.filter(
    (column) => column !== dateColumn && hasType(NUMERIC_TYPES, columnTypes.get(column))
  );
  if (numericColumns.length !== 1 || dateColumns.length > 1) {
    return undefined;
  }
  const [measure] = numericColumns;

  // A multivalued cell (read as text by the caller) is neither a date nor a value: the result is no
  // series, so its readings stay in the rows instead of vanishing from the digest.
  const isScalar = (row: EvidenceRow): boolean => {
    const [period, value] = [row[dateColumn], row[measure]];
    return (
      (period === null || (typeof period === 'string' && !Number.isNaN(Date.parse(period)))) &&
      (value === null || typeof value === 'number')
    );
  };
  if (!rows.every(isScalar)) {
    return undefined;
  }

  const points = rows
    .flatMap((row): Point[] => {
      const period = row[dateColumn];
      const value = row[measure];
      return typeof period === 'string'
        ? [{ period, time: Date.parse(period), value: typeof value === 'number' ? value : null }]
        : [];
    })
    .sort((a, b) => a.time - b.time);
  // No row has a value: nothing to measure.
  if (
    points.every(({ value }) => value === null) ||
    points.some(({ value }) => value !== null && value < 0)
  ) {
    return undefined;
  }
  const gaps = points.slice(1).map(({ time }, index) => time - points[index].time);
  // A repeated date is a gap of 0; unequal gaps are periods of unequal length.
  if (gaps.includes(0) || gaps.some((gap) => gap !== gaps[0])) {
    return undefined;
  }

  const ranges: RangeInProgress[] = [];
  let current: RangeInProgress | undefined;
  for (const { value, ...rest } of points) {
    if (value === null || value <= 0) {
      current = undefined;
      continue;
    }
    const point: ValuedPoint = { ...rest, value };
    if (!current) {
      current = { start: point, end: point, peak: point };
      ranges.push(current);
      continue;
    }
    current.end = point;
    if (value > current.peak.value) {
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
