/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  getNextWallClockRuns,
  getUtcOffsetMinutes,
  getWallClockScheduleError,
  wallClockToInterval,
  wallClockToUtcCron,
  type WallClockSchedule,
} from './wall_clock_schedule';

const every = (everyMinutes: number): WallClockSchedule => ({
  type: 'every_minutes',
  every_minutes: everyMinutes,
  timezone: 'UTC',
});

const daily = (time: string, timezone: string): WallClockSchedule => ({
  type: 'daily',
  time,
  timezone,
});

describe('wall clock schedule', () => {
  describe('getWallClockScheduleError', () => {
    it('accepts valid schedules', () => {
      expect(getWallClockScheduleError(every(5))).toBeUndefined();
      expect(getWallClockScheduleError(daily('09:00', 'Asia/Kolkata'))).toBeUndefined();
    });

    it.each([7, 0, 90])('rejects every_minutes %s', (minutes) => {
      expect(getWallClockScheduleError(every(minutes))).toContain('every_minutes');
    });

    it.each(['9:00', '24:00', '09:60', ''])('rejects time "%s"', (time) => {
      expect(getWallClockScheduleError(daily(time, 'UTC'))).toContain('HH:mm');
    });

    it('rejects an unknown time zone', () => {
      expect(getWallClockScheduleError(daily('09:00', 'Mars/Olympus'))).toContain('Unknown');
    });
  });

  describe('getUtcOffsetMinutes', () => {
    it('handles half hour and DST offsets', () => {
      const winter = Date.UTC(2026, 0, 15, 12);
      const summer = Date.UTC(2026, 6, 15, 12);
      expect(getUtcOffsetMinutes('Asia/Kolkata', winter)).toBe(330);
      expect(getUtcOffsetMinutes('America/New_York', winter)).toBe(-300);
      expect(getUtcOffsetMinutes('America/New_York', summer)).toBe(-240);
      expect(getUtcOffsetMinutes('UTC', winter)).toBe(0);
    });
  });

  describe('wallClockToUtcCron', () => {
    it('aligns intervals on the clock', () => {
      expect(wallClockToUtcCron(every(1))).toBe('*/1 * * * *');
      expect(wallClockToUtcCron(every(15))).toBe('*/15 * * * *');
      expect(wallClockToUtcCron(every(60))).toBe('0 * * * *');
    });

    it('converts a daily local time to UTC', () => {
      const winter = Date.UTC(2026, 0, 15);
      expect(wallClockToUtcCron(daily('09:00', 'Asia/Kolkata'), winter)).toBe('30 3 * * *');
      expect(wallClockToUtcCron(daily('09:00', 'UTC'), winter)).toBe('0 9 * * *');
    });

    it('wraps around midnight', () => {
      const winter = Date.UTC(2026, 0, 15);
      expect(wallClockToUtcCron(daily('01:00', 'Asia/Kolkata'), winter)).toBe('30 19 * * *');
      expect(wallClockToUtcCron(daily('23:00', 'America/New_York'), winter)).toBe('0 4 * * *');
    });

    it('follows DST', () => {
      const schedule = daily('09:00', 'America/New_York');
      expect(wallClockToUtcCron(schedule, Date.UTC(2026, 0, 15))).toBe('0 14 * * *');
      expect(wallClockToUtcCron(schedule, Date.UTC(2026, 6, 15))).toBe('0 13 * * *');
    });
  });

  describe('wallClockToInterval', () => {
    it('keeps the cadence in the interval shape', () => {
      expect(wallClockToInterval(every(5))).toEqual({ number: '5', unit: 'm' });
      expect(wallClockToInterval(daily('09:00', 'UTC'))).toEqual({ number: '1440', unit: 'm' });
    });
  });

  describe('getNextWallClockRuns', () => {
    it('gives the same planned runs regardless of when the monitor was created', () => {
      const earlier = getNextWallClockRuns(every(5), Date.UTC(2026, 0, 15, 9, 0, 5), 3);
      const later = getNextWallClockRuns(every(5), Date.UTC(2026, 0, 15, 9, 3, 50), 3);
      expect(earlier).toEqual(later.slice(0, 1).concat(earlier.slice(1)));
      expect(earlier).toEqual([
        Date.UTC(2026, 0, 15, 9, 5),
        Date.UTC(2026, 0, 15, 9, 10),
        Date.UTC(2026, 0, 15, 9, 15),
      ]);
    });

    it('moves to the next tick when called exactly on a tick', () => {
      expect(getNextWallClockRuns(every(1), Date.UTC(2026, 0, 15, 9, 0, 0))).toEqual([
        Date.UTC(2026, 0, 15, 9, 1),
      ]);
    });

    it('finds the next daily run in the time zone', () => {
      // 09:00 in Kolkata is 03:30 UTC.
      expect(
        getNextWallClockRuns(daily('09:00', 'Asia/Kolkata'), Date.UTC(2026, 0, 15, 3, 0))
      ).toEqual([Date.UTC(2026, 0, 15, 3, 30)]);
      expect(
        getNextWallClockRuns(daily('09:00', 'Asia/Kolkata'), Date.UTC(2026, 0, 15, 4, 0), 2)
      ).toEqual([Date.UTC(2026, 0, 16, 3, 30), Date.UTC(2026, 0, 17, 3, 30)]);
    });

    it('uses the DST offset of the run day', () => {
      // 09:00 New York: 14:00 UTC in winter, 13:00 UTC in summer. DST starts on 2026-03-08.
      const runs = getNextWallClockRuns(
        daily('09:00', 'America/New_York'),
        Date.UTC(2026, 2, 7, 15),
        2
      );
      expect(runs).toEqual([Date.UTC(2026, 2, 8, 13), Date.UTC(2026, 2, 9, 13)]);
    });
  });
});
