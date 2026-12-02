/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { toRiseReading } from '../strategies/known_failures/to_reading';
import { KNOWN_FAILURES_SETTINGS } from '../strategies/known_failures/constants';
import { COMPUTED_SERIES_MAX_ROWS, SERIES_MAX_RANGES } from './constants';
import type { EvidenceRow } from './evidence_types';
import { digestSeries } from './series_digest';

const START = Date.UTC(2026, 11, 1, 10, 0);
const MINUTE_MS = 60_000;

const at = (minute: number): string => new Date(START + minute * MINUTE_MS).toISOString();

/** One row per minute, with the values given as the `matches` of each. */
const series = (values: Array<number | null>): EvidenceRow[] =>
  values.map((matches, minute) => ({ period: at(minute), matches }));

/** The ES|QL type of each column the fixtures use. */
const COLUMN_TYPES = new Map<string, string>([
  ['period', 'date'],
  ['last_seen', 'date'],
  ['matches', 'long'],
  ['errors', 'long'],
  ['message', 'keyword'],
  ['service', 'keyword'],
]);

const digestOf = (rows: EvidenceRow[]) => {
  const outcome = digestSeries({ rows, columnTypes: COLUMN_TYPES });
  if (outcome === undefined) {
    throw new Error('no series');
  }
  return outcome;
};

describe('digestSeries', () => {
  it('reads one long run as one range with its peak, from the series first row', () => {
    expect(digestOf(series([4, 5, 9, 6, 5]))).toEqual({
      from: at(0),
      to: at(4),
      nonzero_row_ranges: [{ from: at(0), to: at(4), peak_value: 9, peak_at: at(2) }],
      last_row_value: 5,
    });
  });

  it('splits two runs at one zero row, with no tolerance for a gap, and keeps the first peak when tied', () => {
    expect(digestOf(series([0, 3, 3, 0, 7, 1, 0]))).toEqual({
      from: at(0),
      to: at(6),
      nonzero_row_ranges: [
        { from: at(1), to: at(2), peak_value: 3, peak_at: at(1) },
        { from: at(4), to: at(5), peak_value: 7, peak_at: at(4) },
      ],
      last_row_value: 0,
    });
  });

  it('reads rows by their date, not by the order the query returned them', () => {
    expect(digestOf(series([0, 0, 4, 4, 5]).reverse())).toMatchObject({
      nonzero_row_ranges: [{ from: at(2), to: at(4), peak_value: 5, peak_at: at(4) }],
      last_row_value: 5,
    });
  });

  it('ends a range at a row with no value, and keeps the row in the series', () => {
    expect(digestOf(series([1, null, 1, 1]))).toMatchObject({
      from: at(0),
      to: at(3),
      nonzero_row_ranges: [
        { from: at(0), to: at(0), peak_value: 1, peak_at: at(0) },
        { from: at(2), to: at(3), peak_value: 1, peak_at: at(2) },
      ],
      last_row_value: 1,
    });
  });

  it('reports no value when the newest row has none', () => {
    expect(digestOf(series([1, 2, null]))).toMatchObject({ to: at(2), last_row_value: null });
  });

  it('is no series when no row has a value', () => {
    expect(digestSeries({ rows: series([null, null]), columnTypes: COLUMN_TYPES })).toBeUndefined();
  });

  it('skips a row with no date', () => {
    expect(digestOf([...series([1, 1]), { period: null, matches: 99 }])).toMatchObject({
      from: at(0),
      to: at(1),
      last_row_value: 1,
    });
  });

  it('reads equally spaced rows with a zero row as before', () => {
    expect(digestOf(series([2, 0, 3]))).toMatchObject({
      nonzero_row_ranges: [
        { from: at(0), to: at(0), peak_value: 2, peak_at: at(0) },
        { from: at(2), to: at(2), peak_value: 3, peak_at: at(2) },
      ],
      last_row_value: 3,
    });
  });

  it('lists no range for a series of zeros', () => {
    expect(digestOf(series([0, 0, 0]))).toEqual({
      from: at(0),
      to: at(2),
      nonzero_row_ranges: [],
      last_row_value: 0,
    });
  });

  it('keeps the most recent ranges, in time order, and counts the older ones as omitted', () => {
    // 13 one-row ranges, each split by a zero row; the peaks tell them apart.
    const values = Array.from({ length: 13 }, (_unused, index) => [index + 1, 0]).flat();
    const { nonzero_row_ranges: ranges, ranges_omitted: omitted } = digestOf(series(values));

    expect(ranges).toHaveLength(SERIES_MAX_RANGES);
    expect(ranges.map(({ peak_value: peak }) => peak)).toEqual([4, 5, 6, 7, 8, 9, 10, 11, 12, 13]);
    expect(omitted).toBe(3);
  });

  it.each([
    ['no date column', [{ message: 'a', matches: 3 }]],
    ['no numeric column', [{ period: at(0), message: 'a' }]],
    ['several numeric columns', [{ period: at(0), matches: 3, errors: 1 }]],
    ['several date columns', [{ last_seen: at(9), period: at(0), matches: 3 }]],
    ['a negative value', series([1, -1, 2])],
    [
      'two rows in one period',
      [
        { period: at(0), service: 'a', matches: 1 },
        { period: at(0), service: 'b', matches: 2 },
        { period: at(1), service: 'a', matches: 1 },
        { period: at(1), service: 'b', matches: 2 },
      ],
    ],
    ['a missing bucket', series([1, 2, 3, 4]).filter((_row, minute) => minute !== 2)],
  ])('is no series for %s', (_title, rows) => {
    expect(digestSeries({ rows, columnTypes: COLUMN_TYPES })).toBeUndefined();
  });

  it.each([
    ['a multivalued measure', [...series([1, 2]), { period: at(2), matches: '[100,200]' }]],
    ['a multivalued date', [...series([1, 2]), { period: `["${at(2)}","${at(3)}"]`, matches: 3 }]],
  ])('is no series for %s', (_title, rows) => {
    expect(digestSeries({ rows, columnTypes: COLUMN_TYPES })).toBeUndefined();
  });

  it('is no series for a keyword column of ISO-looking strings', () => {
    const columnTypes = new Map([...COLUMN_TYPES, ['period', 'keyword']]);

    expect(digestSeries({ rows: series([1, 2]), columnTypes })).toBeUndefined();
  });
});

describe('the series cap', () => {
  it('is above the longest series Known failures sends: a lasting rise, from an hour before the change to the end of the window', () => {
    const { window_minutes: windowMinutes } = KNOWN_FAILURES_SETTINGS;
    const lastMinute = START;
    const windowStart = lastMinute + MINUTE_MS - windowMinutes * MINUTE_MS;
    // The earliest change a window holds, so the longest evidence.
    const { evidence_esql: query } = toRiseReading({
      knowledgeIndicator: {
        query: {
          id: 'ki',
          title: 'Timeouts',
          description: 'Timeouts',
          esql: { query: 'FROM logs | WHERE message : "timeout"' },
          severity_score: 70,
          type: 'match',
          features: [{ id: 'checkout' }],
        },
        source_id: 'source-1',
        rule_backed: false,
        rule_id: 'rule-1',
      },
      ruleId: 'rule-1',
      entity: { type: 'service', name: 'checkout' },
      cpsEnabled: false,
      rise: {
        check: 'lasting_rise',
        since: windowStart,
        level_before: 5,
        level_now: 11,
        rise: 5,
        min_rise: 3,
      },
      lastMinute,
    });

    const [from, to] = [...query.matchAll(/@timestamp (?:>=|<) "([^"]+)"/g)].map(([, iso]) =>
      Date.parse(iso)
    );
    const buckets = (to - from) / MINUTE_MS;

    expect(buckets).toBe(60 + windowMinutes);
    expect(buckets).toBeLessThan(COMPUTED_SERIES_MAX_ROWS);
  });
});
