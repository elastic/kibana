/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SessionRecord } from '../../../../entity_analytics/components/ai_security/sessions/session_records';
import { getDailyCounts, getDayKey, getSharedKind } from './daily_counts';

const session = (id: string, start: string, kind = 'conversation'): SessionRecord =>
  ({ id, start, kind }) as unknown as SessionRecord;

describe('getDailyCounts', () => {
  const now = new Date(2026, 11, 7, 12, 0, 0);
  const at = (day: number, hour = 10) => new Date(2026, 11, day, hour).toISOString();

  it('has one entry per day ending today, oldest first, with a zero for a day with nothing', () => {
    const days = getDailyCounts([], () => false, 30, now);
    expect(days).toHaveLength(30);
    expect(days[29].day).toBe('2026-12-07');
    expect(days[0].day).toBe('2026-11-08');
    expect(
      days.every(({ withEvidence, withoutEvidence }) => withEvidence + withoutEvidence === 0)
    ).toBe(true);
  });

  it('counts a session once, on the day it started, on the side of its evidence', () => {
    const sessions = [
      session('a', at(7)),
      session('b', at(7, 23)),
      session('c', at(6)),
      session('old', new Date(2026, 9, 1).toISOString()),
    ];
    const days = getDailyCounts(sessions, ({ id }) => id === 'b', 30, now);
    const byDay = Object.fromEntries(days.map(({ day, ...counts }) => [day, counts]));
    expect(byDay['2026-12-07']).toEqual({ withEvidence: 1, withoutEvidence: 1 });
    expect(byDay['2026-12-06']).toEqual({ withEvidence: 0, withoutEvidence: 1 });
    // A session outside the window is not counted anywhere.
    expect(
      days.reduce(
        (sum, { withEvidence, withoutEvidence }) => sum + withEvidence + withoutEvidence,
        0
      )
    ).toBe(3);
  });

  it("names the day in the viewer's time zone", () => {
    expect(getDayKey(new Date(2026, 11, 7, 0, 30))).toBe('2026-12-07');
  });

  it('names a unit only when every session is of one kind', () => {
    expect(getSharedKind([session('a', at(7)), session('b', at(6))])).toBe('conversation');
    expect(
      getSharedKind([session('a', at(7)), session('b', at(6), 'endpoint_launch')])
    ).toBeUndefined();
    expect(getSharedKind([])).toBeUndefined();
  });
});
