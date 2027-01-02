/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { computeTraceDurationMs, shapeTraceSpan } from './trace_spans';

const makeSpan = (timestamp?: string | number, duration = 1_000_000) => {
  const span = shapeTraceSpan(
    { _index: 'traces-test', _id: 'span', _source: { '@timestamp': timestamp, duration } },
    'trace'
  );
  if (!span) {
    throw new Error('Expected a span');
  }
  return span;
};

describe('trace span timing', () => {
  it('preserves the EDOT root duration and delayed child offset', () => {
    const root = makeSpan('1788994453960.108000', 3_326_735_000);
    const child = makeSpan('1788994456038.219000', 1_244_998_000);

    expect(root.start_time).toMatch(/\.960108000Z$/);
    expect(child.start_time).toMatch(/\.038219000Z$/);
    expect(Date.parse(child.start_time) - Date.parse(root.start_time)).toBe(2078);
    expect(computeTraceDurationMs([root, child])).toBeCloseTo(3326.735, 6);

    const starts = [root, child].map((span) => ({ ...span, duration_ms: 0 }));
    expect(computeTraceDurationMs(starts)).toBeCloseTo(2078.111, 6);
  });

  it('preserves sub-millisecond offsets when the child ends last', () => {
    const root = makeSpan('1788994453960.108000');
    const child = makeSpan('1788994453960.219001');

    expect(computeTraceDurationMs([child, root])).toBeCloseTo(1.111001, 6);
  });

  it('keeps ISO starts unchanged and combines them with numeric milliseconds', () => {
    const iso = '2025-06-01T00:00:00Z';
    const root = makeSpan(iso);
    const child = makeSpan(Date.parse(iso) + 5.25);

    expect(root.start_time).toBe(iso);
    expect(child.start_time).toBe('2025-06-01T00:00:00.005250000Z');
    expect(computeTraceDurationMs([root, child])).toBe(6.25);
  });

  it('ignores missing, invalid and out-of-range starts without losing valid spans', () => {
    const invalid = [makeSpan(), makeSpan('invalid'), makeSpan('99999999999999999')];

    expect(invalid.map((span) => span.start_time)).toEqual(['', '', '']);
    expect(computeTraceDurationMs(invalid)).toBe(0);
    expect(computeTraceDurationMs([...invalid, makeSpan('1000')])).toBe(1);
  });
});
