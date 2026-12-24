/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  fitGroundingResult,
  fitOutcomeSeriesToBudget,
  fitSampleToBudget,
  fitSummaryToBudget,
} from './fit_grounding_result';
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
});

describe('fitSummaryToBudget', () => {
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

  it('keeps the newest series buckets and the whole digest', () => {
    const buckets = Array.from({ length: 200 }, (_, index) => ({
      period: `2026-12-01T10:${String(59 - (index % 60)).padStart(2, '0')}:00.000Z`,
      matches: index,
    }));
    const digest = {
      buckets: 200,
      total: 19_900,
      peak: { period: '2026-12-01T10:00:00.000Z', matches: 199 },
    };

    const fitted = fitSummaryToBudget(summary({ series: { digest, buckets, buckets_omitted: 0 } }));

    expect(fitted.series?.digest).toEqual(digest);
    expect(fitted.series?.buckets[0]).toEqual(buckets[0]);
    expect(fitted.series?.buckets_omitted).toBe(200 - (fitted.series?.buckets.length ?? 0));
    expect(JSON.stringify(fitted).length).toBeLessThanOrEqual(3_000);
  });

  it('keeps the digest and the newest buckets of a series whose read has no summary to cut', () => {
    const buckets = Array.from({ length: 200 }, (_, index) => ({
      period: `2026-12-01T10:${String(59 - (index % 60)).padStart(2, '0')}:00.000Z`,
      matches: index,
    }));
    const digest = {
      buckets: 200,
      total: 19_900,
      peak: { period: '2026-12-01T10:00:00.000Z', matches: 199 },
    };

    const fitted = fitGroundingResult(
      fitOutcomeSeriesToBudget({
        status: 'empty',
        series: { digest, buckets, buckets_omitted: 0 },
      })
    );

    expect(fitted).toMatchObject({ status: 'empty', series: { digest } });
    expect(JSON.stringify(fitted).length).toBeLessThanOrEqual(3_000);
    // 200 buckets cannot fit 3,000 characters, so some were cut, newest first kept.
    expect(fitted).toMatchObject({
      series: {
        buckets: expect.arrayContaining([buckets[0]]),
        buckets_omitted: expect.any(Number),
      },
    });
    expect(JSON.stringify(fitted)).not.toContain(JSON.stringify(buckets[199]));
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
