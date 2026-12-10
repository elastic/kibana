/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { formatStartTime } from './format_start_time';

const NOW = Date.parse('2026-12-10T12:00:00.000Z');

describe('formatStartTime', () => {
  it('gives the time of a session that started today, in the time zone', () => {
    expect(formatStartTime('2026-12-10T10:52:03.000Z', 'UTC', NOW)).toMatch(/^10:52:03/);
    expect(formatStartTime('2026-12-10T10:52:03.000Z', 'Asia/Tokyo', NOW)).toMatch(/^7:52:03/);
  });

  it('puts the day before the time of an earlier session', () => {
    expect(formatStartTime('2026-12-08T10:52:03.000Z', 'UTC', NOW)).toMatch(/^Dec 8, 10:52:03/);
  });

  it('tells the day by the time zone, not by UTC', () => {
    // Midnight in Tokyo is the day before in UTC.
    expect(formatStartTime('2026-12-09T20:00:00.000Z', 'Asia/Tokyo', NOW)).toMatch(
      /^5:00:00|^05:00:00/
    );
  });
});
