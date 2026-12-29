/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { PAGE_PATH_CASES } from './page_path_cases';
import {
  decodeSessionIds,
  encodeSessionIds,
  SESSIONS_LIST_MAX_SESSION_IDS,
  SESSIONS_MAX_ID_LENGTH,
  sameSessionsRetention,
  sessionsRetentionDays,
  sessionsSummariesEarliest,
  sessionsIndexFor,
  sessionsSummariesFrom,
  sessionsSummarizedFrom,
  SESSIONS_MAX_SESSION_MS,
  toPagePath,
  validateSessionsConcurrency,
  validateSessionsFrequency,
  MOBILE_CRASH_GROUPS_INDEX_BASE,
  MOBILE_SESSIONS_INDEX_BASE,
} from './sessions';

describe('mobile index bases', () => {
  it('write and read index version 1', () => {
    expect(MOBILE_SESSIONS_INDEX_BASE).toBe('digital-experience-sessions-mobile-1');
    expect(MOBILE_CRASH_GROUPS_INDEX_BASE).toBe('digital-experience-sessions-crashes-mobile-1');
  });
});

describe('toPagePath', () => {
  it.each(PAGE_PATH_CASES)('labels %p as %p', (raw, page) => {
    expect(toPagePath(raw)).toBe(page);
  });
});

describe('validateSessionsFrequency', () => {
  it.each(['1s', '30s', '1m', '90s', '15m', '1h', '3600s'])('accepts %s', (frequency) => {
    expect(validateSessionsFrequency(frequency)).toBeUndefined();
  });

  it.each(['0m', '2h', '61m', '1d', '5 m', 'fast', ''])('rejects %p', (frequency) => {
    expect(validateSessionsFrequency(frequency)).toEqual(expect.any(String));
  });
});

describe('validateSessionsConcurrency', () => {
  it.each([1, 2, 4])('accepts %s', (concurrency) => {
    expect(validateSessionsConcurrency(concurrency)).toBeUndefined();
  });

  it.each([0, 5, 1.5, NaN])('rejects %s', (concurrency) => {
    expect(validateSessionsConcurrency(concurrency)).toEqual(expect.any(String));
  });
});

describe('sessionsIndexFor', () => {
  const BASE = 'digital-experience-sessions-browser-1';

  it.each([
    ['a Monday', '2026-11-30T00:00:00.000Z', '2026.11.30'],
    ['midweek', '2026-12-03T14:12:00.000Z', '2026.11.30'],
    ['the Sunday that ends the week', '2026-12-06T23:59:59.999Z', '2026.11.30'],
    ['the next Monday', '2026-12-07T00:00:00.000Z', '2026.12.07'],
  ])('puts %s in its week', (_name, startTime, week) => {
    expect(sessionsIndexFor(BASE, startTime)).toBe(`${BASE}-${week}`);
  });

  // The start is the earliest event seen, so the same session always lands on the same index.
  it('is the same for every time in a week', () => {
    const monday = Date.parse('2026-11-30T00:00:00.000Z');
    const names = new Set(
      Array.from({ length: 7 }, (_, day) => sessionsIndexFor(BASE, monday + day * 86_400_000))
    );

    expect(names).toEqual(new Set([`${BASE}-2026.11.30`]));
  });

  it('pads months and days, so the names sort as the weeks run', () => {
    expect(sessionsIndexFor(BASE, '2026-01-05T00:00:00.000Z')).toBe(`${BASE}-2026.01.05`);
  });
});

describe('sessionsSummariesFrom', () => {
  const NOW = Date.UTC(2026, 10, 20, 16);
  const DAY = 24 * 60 * 60 * 1000;

  // A session of the longest kind, starting in the week behind it, would end inside this one.
  it("is a session's length after the oldest week starts, as the one behind it is gone", () => {
    const week = Date.UTC(2026, 10, 9);

    expect(sessionsSummariesFrom(week, NOW)).toBe(week + 24 * 60 * 60 * 1000);
  });

  it('never reaches further back than the lookback, however old the weeks kept', () => {
    expect(sessionsSummariesFrom(Date.UTC(2024, 0, 1), NOW)).toBe(NOW - 30 * DAY - 60 * 1000);
  });
});

describe('sessionsSummarizedFrom', () => {
  const DAY = 24 * 60 * 60 * 1000;
  const NOW = Date.UTC(2026, 10, 20, 16);

  it('is where the task started summarizing when the oldest week is older, with no floor at the lookback', () => {
    expect(sessionsSummarizedFrom(NOW - 42 * DAY, NOW - 40 * DAY)).toBe(NOW - 40 * DAY);
  });

  it("is a session's length after the oldest week starts when that is later", () => {
    const week = NOW - 10 * DAY;

    expect(sessionsSummarizedFrom(week, NOW - 40 * DAY)).toBe(week + SESSIONS_MAX_SESSION_MS);
  });
});

describe('sameSessionsRetention', () => {
  const kept = (enabled: boolean, periodDays: number) => ({ enabled, periodDays });

  it('reads a period that changed while sessions are deleted', () => {
    expect(sameSessionsRetention(kept(true, 30), kept(true, 90))).toBe(false);
    expect(sameSessionsRetention(kept(true, 30), kept(true, 30))).toBe(true);
  });

  // Nothing is deleted either way, so how long they would be kept has no say.
  it('reads no change in a period that changed while they are not', () => {
    expect(sameSessionsRetention(kept(false, 30), kept(false, 90))).toBe(true);
  });

  it('reads deleting them being turned on or off', () => {
    expect(sameSessionsRetention(kept(false, 30), kept(true, 30))).toBe(false);
  });
});

describe('sessionsRetentionDays', () => {
  const NOW = Date.UTC(2026, 11, 3, 9);
  const DAY = 24 * 60 * 60 * 1000;

  it('is the lookback while no week has been dropped', () => {
    expect(sessionsRetentionDays(Date.UTC(2026, 10, 2), NOW)).toBe(30);
  });

  it('is the lookback when there is no week of its own to go by', () => {
    expect(sessionsRetentionDays(null, NOW)).toBe(30);
  });

  // Rounded down, so the days never promise a session the summaries no longer hold.
  it('follows the oldest week that is there once the ones before it have gone', () => {
    const week = Date.UTC(2026, 10, 23);

    expect(sessionsRetentionDays(week, NOW)).toBe(Math.floor((NOW - week - DAY) / DAY));
  });

  // The period going back up cannot bring back a week, so neither does what readers may ask for.
  it('does not widen with a period raised again, only as weeks are written', () => {
    expect(sessionsRetentionDays(Date.UTC(2026, 10, 30), NOW)).toBeLessThan(7);
  });

  // A deployment set up this week has only the week it is in, which answers for nothing until a
  // session of the longest kind could no longer have started before it.
  it('is none while the only week there is has yet to reach that far', () => {
    const monday = Date.UTC(2026, 11, 7);

    expect(sessionsRetentionDays(monday, monday + 6 * 60 * 60 * 1000)).toBe(0);
  });
});

describe('sessionsSummariesEarliest', () => {
  const NOW = Date.UTC(2026, 11, 3, 9); // A Thursday.
  const MARGIN = 24 * 60 * 60 * 1000;

  it('has no floor of its own while nothing is deleted', () => {
    expect(sessionsSummariesEarliest({ enabled: false, periodDays: 7 }, MARGIN, NOW)).toBeNull();
  });

  // Retention drops a week once all of it has expired, so summarizing stops where it stops: a
  // week left out here is one that would be dropped as soon as it was written.
  it('is the start of the week holding the cutoff, which is the oldest one kept', () => {
    expect(sessionsSummariesEarliest({ enabled: true, periodDays: 7 }, MARGIN, NOW)).toBe(
      Date.UTC(2026, 10, 23)
    );
  });

  it('follows a longer period further back', () => {
    expect(sessionsSummariesEarliest({ enabled: true, periodDays: 21 }, MARGIN, NOW)).toBe(
      Date.UTC(2026, 10, 9)
    );
  });
});

describe('session ids', () => {
  it('reads back the ids it writes', () => {
    expect(decodeSessionIds(encodeSessionIds(['a', 'b-2']) ?? '')).toEqual(['a', 'b-2']);
  });

  it.each([
    ['no id', []],
    ['an empty id', ['a', '']],
    ['an id with a comma', ['a,b']],
    ['an id that is too long', ['x'.repeat(SESSIONS_MAX_ID_LENGTH + 1)]],
    ['too many ids', Array.from({ length: SESSIONS_LIST_MAX_SESSION_IDS + 1 }, (_, i) => `s${i}`)],
  ])('writes nothing for %s', (_, ids) => {
    expect(encodeSessionIds(ids)).toBeUndefined();
  });

  it.each(['', 'a,,b', ','])('reads %p as no ids', (value) => {
    expect(decodeSessionIds(value)).toBeUndefined();
  });
});
