/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { completeDaysOf, isCompleteDay, reportedFreezeSessions } from './freezes';

describe('reportedFreezeSessions', () => {
  const row = {
    sessions: 500,
    android_sessions: 300,
    ios_sessions: 200,
    anr_sessions: 6,
    hang_sessions: 4,
  };

  it('counts every session when both kinds are reported', () => {
    expect(reportedFreezeSessions(row, { anr: true, hang: true })).toEqual({
      sessions: 500,
      freezeSessions: 10,
    });
  });

  it("leaves out a platform whose SDK hasn't reported its freezes", () => {
    expect(reportedFreezeSessions(row, { anr: true, hang: false })).toEqual({
      sessions: 300,
      freezeSessions: 6,
    });
    expect(reportedFreezeSessions(row, { anr: false, hang: true })).toEqual({
      sessions: 200,
      freezeSessions: 4,
    });
    expect(reportedFreezeSessions(row, { anr: false, hang: false })).toEqual({
      sessions: 0,
      freezeSessions: 0,
    });
  });

  it('counts the columns ES|QL drops as none', () => {
    expect(reportedFreezeSessions({ sessions: 120 }, { anr: true, hang: true })).toEqual({
      sessions: 120,
      freezeSessions: 0,
    });
  });
});

describe('isCompleteDay', () => {
  const DAY = 24 * 60 * 60 * 1000;

  it('keeps the days whole in the range, not those either edge cuts', () => {
    const start = 40 * DAY + DAY / 2;
    const days = completeDaysOf(start, start + 3 * DAY, 'UTC');

    expect(isCompleteDay(40 * DAY, days)).toBe(false);
    expect(isCompleteDay(41 * DAY, days)).toBe(true);
    expect(isCompleteDay(42 * DAY, days)).toBe(true);
    expect(isCompleteDay(43 * DAY, days)).toBe(false);
  });

  it('keeps the last day whole when it ends at the range end', () => {
    const days = completeDaysOf(40 * DAY, 43 * DAY, 'UTC');

    expect(isCompleteDay(42 * DAY, days)).toBe(true);
    expect(isCompleteDay(43 * DAY, days)).toBe(false);
  });

  it('follows the local days, 23 or 25 hours long when the clocks change', () => {
    // New York springs forward on 2026-03-08 and falls back on 2026-11-01
    const springDay = Date.parse('2026-03-08T00:00:00-05:00');
    const springEnd = Date.parse('2026-03-09T00:00:00-04:00');
    const fallDay = Date.parse('2026-11-01T00:00:00-04:00');
    const fallEnd = Date.parse('2026-11-02T00:00:00-05:00');

    expect(isCompleteDay(springDay, completeDaysOf(springDay, springEnd, 'America/New_York'))).toBe(
      true
    );
    expect(isCompleteDay(fallDay, completeDaysOf(fallDay, fallEnd - 1, 'America/New_York'))).toBe(
      false
    );
    expect(isCompleteDay(fallDay, completeDaysOf(fallDay, fallEnd, 'America/New_York'))).toBe(true);
  });

  it('takes a UTC offset as the time zone', () => {
    const day = Date.parse('2026-03-08T00:00:00+05:30');

    expect(completeDaysOf(day, day + DAY + 1, '+05:30')).toEqual({ start: day, end: day + DAY });
  });
});
