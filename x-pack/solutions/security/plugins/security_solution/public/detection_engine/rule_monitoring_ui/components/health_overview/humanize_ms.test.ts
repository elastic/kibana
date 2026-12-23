/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { humanizeMs } from './humanize_ms';

describe('humanizeMs', () => {
  it('formats durations away from the unit edges', () => {
    expect(humanizeMs(500)).toBe('500 ms');
    expect(humanizeMs(1000)).toBe('1.0s');
    expect(humanizeMs(12345)).toBe('12.3s');
    expect(humanizeMs(90000)).toBe('1m 30s');
    expect(humanizeMs(120000)).toBe('2m');
    expect(humanizeMs(5400000)).toBe('1h 30m');
    expect(humanizeMs(7200000)).toBe('2h');
  });

  it('moves to minutes when the seconds round up to 60', () => {
    expect(humanizeMs(59949)).toBe('59.9s');
    expect(humanizeMs(59950)).toBe('1m');
    expect(humanizeMs(59999)).toBe('1m');
  });

  it('carries rounded seconds into the next minute and hour', () => {
    expect(humanizeMs(119499)).toBe('1m 59s');
    expect(humanizeMs(119500)).toBe('2m');
    expect(humanizeMs(3599499)).toBe('59m 59s');
    expect(humanizeMs(3599500)).toBe('1h');
  });

  it('never shows 60 seconds or 60 minutes near a minute edge', () => {
    for (let minute = 1; minute <= 180; minute++) {
      for (let offset = -600; offset < 600; offset += 7) {
        expect(humanizeMs(minute * 60000 + offset)).not.toMatch(/(^|\s)60(\.0)?s$|(^|\s)60m/);
      }
    }
  });
});
