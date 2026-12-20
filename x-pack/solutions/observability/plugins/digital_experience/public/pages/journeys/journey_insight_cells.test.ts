/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { formatOrDash, formatStepTime } from './journey_insight_cells';

describe('formatStepTime', () => {
  it.each([
    [850, '850 ms'],
    [7_594, '7.59 s'],
    [52_400, '52.40 s'],
    [85_000, '1.4 min'],
  ])('says %p ms as %p', (ms, text) => {
    expect(formatStepTime(ms)).toBe(text);
  });
});

describe('formatOrDash', () => {
  it('writes a value, zero included, and a dash without one', () => {
    expect(formatOrDash(0, String)).toBe('0');
    expect(formatOrDash(null, String)).toBe('-');
    expect(formatOrDash(undefined, String)).toBe('-');
  });
});
