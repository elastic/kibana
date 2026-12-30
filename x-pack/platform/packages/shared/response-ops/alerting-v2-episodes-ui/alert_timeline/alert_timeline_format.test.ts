/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { formatDuration } from './alert_timeline_format';

const HOUR = 60 * 60 * 1000;

describe('formatDuration', () => {
  it('formats hours and minutes and falls back for non-positive input', () => {
    expect(formatDuration(2 * HOUR + 15 * 60 * 1000)).toBe('2h 15m');
    expect(formatDuration(45 * 60 * 1000)).toBe('45m');
    expect(formatDuration(0)).toBe('0m');
  });
});
