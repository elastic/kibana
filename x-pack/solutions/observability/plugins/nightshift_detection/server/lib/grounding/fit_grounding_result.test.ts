/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { fitGroundingResult, fitSampleToBudget, fitSummaryToBudget } from './fit_grounding_result';
import { GROUNDING_BOUNDS } from './grounding_limits';
import type { LogSummary } from './types';

const summary = (overrides: Partial<LogSummary> = {}): LogSummary => ({
  total: 100,
  first_seen: '2026-12-01T10:00:00.000Z',
  last_seen: '2026-12-01T10:30:00.000Z',
  field: 'message',
  patterns_state: 'ok',
  patterns: [],
  patterns_omitted: 0,
  columns: [{ prefix: 'host', names: ['name', 'ip'] }],
  columns_omitted: 0,
  ...overrides,
});

/** The hourly level before the change, which a trimmed series must never take with it. */
const HISTORY = {
  digest: {
    hours: 168,
    hours_with_matches: 168,
    first_non_zero: '2026-11-24T10:00:00.000Z',
    last_non_zero: '2026-12-01T09:00:00.000Z',
    level: { lowest: 38, highest: 42, median: 40 },
    data_start: '2026-11-24T10:00:00.000Z',
  },
};

const pattern = (index: number, example: string) => ({
  ref: `E1#${index + 1}`,
  pattern: `pattern ${index}`,
  count: 100 - index,
  example,
});

describe('fitGroundingResult', () => {
  it('refuses a sample when the field names alone exceed the budget', () => {
    const row = Object.fromEntries(
      Array.from({ length: 10 }, (_, i) => [i + '"'.repeat(250), 'x'])
    );
    const sample = fitSampleToBudget({ rows: [{ ref: 'logs-1a2b3c#1', row }], truncated: false });
    expect(fitGroundingResult({ status: 'found', ...sample })).toMatchObject({ status: 'error' });
  });

  it('keeps complete suggestions within the serialized refusal budget', () => {
    const columns = Array.from({ length: 50 }, (_, i) => `${i}${'x'.repeat(240)}`);
    const result = fitGroundingResult({ status: 'unknown_field', field: 'bad', columns });
    expect(result).toMatchObject({
      status: 'unknown_field',
      columns: expect.arrayContaining([columns[0]]),
    });
    expect(JSON.stringify(result).length).toBeLessThanOrEqual(GROUNDING_BOUNDS.max_result_chars);
  });
});

describe('fitSampleToBudget', () => {
  it('cuts the cells of a single row too wide for the budget', () => {
    const row = Object.fromEntries(
      Array.from({ length: 10 }, (_, index) => [`field_${index}`, 'x'.repeat(500)])
    );

    const fitted = fitSampleToBudget({ rows: [{ ref: 'logs-1a2b3c#1', row }], truncated: false });

    expect(JSON.stringify(fitted).length).toBeLessThanOrEqual(3_000);
    expect(Object.keys(fitted.rows[0].row)).toEqual(Object.keys(row));
    expect(fitted.truncated).toBe(false);
  });

  it.each([
    { name: 'oldest_query first', query: 'q'.repeat(200), kept: 'query', dropped: 'oldest_query' },
    { name: 'then query', query: 'q'.repeat(2_900), kept: undefined, dropped: 'query' },
  ])('drops $name before the preferred rows and says so', ({ query, kept, dropped }) => {
    const rows = ['early', 'late'].map((message, index) => ({
      ref: `logs-1a2b3c#${index + 1}`,
      row: { message: message.repeat(300) },
    }));

    const fitted = fitSampleToBudget(
      { rows, truncated: true, query, oldest_query: 'o'.repeat(2_500) },
      2
    );

    expect(fitted.rows).toHaveLength(2);
    expect(fitted.queries_omitted).toBe(true);
    expect(fitted).not.toHaveProperty(dropped);
    expect(fitted).not.toHaveProperty('oldest_query');
    if (kept) expect(fitted).toHaveProperty(kept);
    expect(JSON.stringify(fitted).length).toBeLessThanOrEqual(3_000);
  });

  it('keeps the queries when the rows fit with them', () => {
    const fitted = fitSampleToBudget({
      rows: [{ ref: 'logs-1a2b3c#1', row: { message: 'boom' } }],
      truncated: false,
      query: 'FROM logs-*',
    });

    expect(fitted.query).toBe('FROM logs-*');
    expect(fitted).not.toHaveProperty('queries_omitted');
  });
});

describe('fitSummaryToBudget', () => {
  it.each([
    {
      name: 'only the query exceeds the response budget',
      reachQuery: 'FROM logs-* | STATS failing = COUNT(*)',
      keptReachQuery: 'FROM logs-* | STATS failing = COUNT(*)',
    },
    {
      name: 'the reach query does not fit either',
      reachQuery: 'r'.repeat(2_900),
      keptReachQuery: undefined,
    },
  ])(
    'keeps the measured population and drops the query first when $name',
    ({ reachQuery, keptReachQuery }) => {
      const reachPopulation = {
        source_id: 'source-1',
        from: '2026-12-01T10:00:00.000Z',
        to: '2026-12-01T10:30:00.000Z',
        where: [{ field: 'product.id', value: 'sample-product', match: 'value' as const }],
      };
      const result = fitSummaryToBudget(
        summary({
          total: 35,
          failing: 33,
          reach_ref: 'logs-123456#1',
          reach_query: reachQuery,
          reach_population: reachPopulation,
          query: 'q'.repeat(2_900),
        })
      );

      expect(result).toMatchObject({
        total: 35,
        failing: 33,
        reach_ref: 'logs-123456#1',
        reach_population: reachPopulation,
        queries_omitted: true,
      });
      expect(result).not.toHaveProperty('query');
      expect(result.reach_query).toBe(keptReachQuery);
    }
  );

  it('keeps the query of a reach read that fits the response budget', () => {
    const result = fitSummaryToBudget(
      summary({
        reach_ref: 'logs-123456#1',
        reach_population: {
          source_id: 'source-1',
          from: '2026-12-01T10:00:00.000Z',
          to: '2026-12-01T10:30:00.000Z',
          where: [{ field: 'product.id', value: 'sample-product', match: 'value' as const }],
        },
        query: 'FROM logs-*',
      })
    );

    expect(result.query).toBe('FROM logs-*');
    expect(result).not.toHaveProperty('queries_omitted');
  });

  it('returns a summary that fits as it is', () => {
    const small = summary({ patterns: [pattern(0, 'boom')] });

    expect(fitSummaryToBudget(small)).toEqual(small);
  });

  it('keeps the column names while it trims the less frequent patterns', () => {
    const wide = summary({
      patterns: Array.from({ length: 10 }, (_, index) => pattern(index, 'x'.repeat(300))),
      columns: [
        { prefix: 'host', names: Array.from({ length: 20 }, (_, index) => `field_${index}`) },
      ],
    });

    const fitted = fitSummaryToBudget(wide);

    expect(JSON.stringify(fitted).length).toBeLessThanOrEqual(3_000);
    expect(fitted.columns).toEqual(wide.columns);
    expect(fitted.columns_omitted).toBe(0);
    expect(fitted.patterns.length).toBeLessThan(10);
    expect(fitted.patterns_omitted).toBe(10 - fitted.patterns.length);
    expect(fitted.patterns[0].ref).toBe('E1#1');
  });

  it('cuts column names, the last groups first, when the top patterns alone fill the budget', () => {
    const fitted = fitSummaryToBudget(
      summary({
        patterns: Array.from({ length: 3 }, (_, index) => pattern(index, 'x'.repeat(300))),
        columns: [
          { prefix: 'a', names: Array.from({ length: 100 }, (_, index) => `first_group_${index}`) },
          { prefix: 'z', names: Array.from({ length: 100 }, (_, index) => `last_group_${index}`) },
        ],
      })
    );

    expect(JSON.stringify(fitted).length).toBeLessThanOrEqual(3_000);
    expect(fitted.patterns).toHaveLength(3);
    expect(fitted.columns_omitted).toBeGreaterThan(0);
    expect(fitted.columns[0].prefix).toBe('a');
    expect(fitted.columns[0].names[0]).toBe('first_group_0');
    expect(fitted.columns[0].names.length).toBeGreaterThan(fitted.columns[1]?.names.length ?? 0);
  });

  it('keeps the whole series and history while patterns are cut to fit', () => {
    const series = {
      digest: {
        buckets: 200,
        total: 19_900,
        peak: { period: '2026-12-01T10:00:00.000Z', matches: 199 },
      },
      window_end: '2026-12-01T10:30:00.000Z',
      since_change: { matches: 70, minutes: 3, per_hour: 1_400 },
    };
    const patterns = Array.from({ length: 10 }, (_, index) => pattern(index, 'x'.repeat(300)));

    const fitted = fitSummaryToBudget(summary({ patterns, series, history: HISTORY }));

    expect(fitted).toMatchObject({ series, history: HISTORY });
    expect(fitted.patterns_omitted).toBeGreaterThan(0);
    expect(JSON.stringify(fitted).length).toBeLessThanOrEqual(3_000);
  });

  it('keeps fallback examples but drops context rather than clipping identifiers to fit', () => {
    const examples = ['a', 'b', 'c'].map((ref) => ({
      ref,
      example: 'failure',
      context: { 'http.request.id': '\n'.repeat(250), 'service.name': '\t'.repeat(250) },
    }));
    const wide = summary({ patterns_state: 'unavailable', examples });
    const fitted = fitSummaryToBudget(wide);
    expect(fitted.examples).toEqual(['a', 'b', 'c'].map((ref) => ({ ref, example: 'failure' })));
    expect(fitted.columns).toEqual(wide.columns);
    expect(fitted.columns_omitted).toBe(0);
  });

  it('cuts a long pattern, so the summary is not refused', () => {
    const fitted = fitSummaryToBudget(
      summary({ patterns: [{ ...pattern(0, 'boom'), pattern: 'x'.repeat(5_000) }] })
    );

    expect(fitGroundingResult({ status: 'found', ...fitted })).toMatchObject({
      status: 'found',
      patterns: [{ ref: 'E1#1', count: 100 }],
      columns: [{ prefix: 'host', names: ['name', 'ip'] }],
    });
  });
});
