/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { formatMeasureValue, formatReportPeriod, formatSignedDelta, noValue } from './format';

describe('formatMeasureValue', () => {
  it.each([
    ['count', 12345, '12,345'],
    ['count', 12344.6, '12,345'],
    ['ms', 450, '450 ms'],
    ['ms', 2450, '2.45 s'],
    ['score', 0.1234, '0.123'],
    ['rate', 2.5, '2.5'],
    ['ratio', 0.0123, '1.23%'],
    ['count', null, '–'],
  ] as const)('formats %s %s as %s', (unit, value, expected) => {
    expect(formatMeasureValue(unit, value)).toBe(expected);
  });

  it('writes a value that is not known as a hyphen for the PDF, which has no en dash', () => {
    expect(noValue({ ascii: true })).toBe('-');
    expect(formatMeasureValue('ms', null, { ascii: true })).toBe('-');
  });

  it('reads the same in the email and the PDF', () => {
    expect(formatMeasureValue('rate', 1.234, { ascii: true })).toBe(
      formatMeasureValue('rate', 1.234)
    );
    expect(formatMeasureValue('ratio', 0.12345, { ascii: true })).toBe(
      formatMeasureValue('ratio', 0.12345)
    );
  });
});

describe('formatSignedDelta', () => {
  it('signs a change and writes it in its unit', () => {
    expect(formatSignedDelta(0.123, 'relative')).toBe('+12.3%');
    expect(formatSignedDelta(-0.05, 'relative')).toBe('−5.0%');
    expect(formatSignedDelta(0.01, 'percentagePoints')).toBe('+1.0 pp');
  });

  it('writes a change that rounds to nothing as zero, without a sign', () => {
    expect(formatSignedDelta(-0.0004, 'relative')).toBe('0.0%');
    expect(formatSignedDelta(0, 'percentagePoints')).toBe('0.0 pp');
  });

  it('writes the minus as a hyphen for the PDF, which has no minus sign', () => {
    expect(formatSignedDelta(-0.05, 'relative', { ascii: true })).toBe('-5.0%');
  });
});

describe('formatReportPeriod', () => {
  const start = Date.UTC(2026, 10, 9);
  const end = Date.UTC(2026, 10, 16);

  it('names the first and the last day of the period, which ends before its end', () => {
    expect(formatReportPeriod({ start, end }, 'UTC')).toBe('2026-11-09 – 2026-11-15');
    expect(formatReportPeriod({ start, end: start + 3_600_000 }, 'UTC')).toBe('2026-11-09');
  });

  it('writes the days of the time zone', () => {
    // Midnight in New York is 05:00 UTC.
    expect(
      formatReportPeriod(
        { start: start + 5 * 3_600_000, end: end + 5 * 3_600_000 },
        'America/New_York'
      )
    ).toBe('2026-11-09 – 2026-11-15');
    expect(formatReportPeriod({ start, end }, 'America/New_York')).toBe('2026-11-08 – 2026-11-15');
  });

  it('takes a UTC offset as a time zone', () => {
    // Midnight UTC is 05:30 there, so the period ends a day later than it does in UTC.
    expect(formatReportPeriod({ start, end }, '+05:30')).toBe('2026-11-09 – 2026-11-16');
  });

  it('writes a hyphen between the days for the PDF', () => {
    expect(formatReportPeriod({ start, end }, 'UTC', { ascii: true })).toBe(
      '2026-11-09 - 2026-11-15'
    );
  });
});
