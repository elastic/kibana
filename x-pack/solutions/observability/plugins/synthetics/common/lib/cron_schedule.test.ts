/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import moment from 'moment-timezone';
import {
  cronToUtcCron,
  getCronScheduleError,
  getNextCronRuns,
  hasUtcCronChanged,
  haveUtcOffsetsChanged,
  isValidTimezone,
  normalizeCron,
  resolveCronSchedule,
  tryCronToUtcCron,
} from './cron_schedule';

const WINTER = Date.UTC(2026, 0, 15, 12, 0); // 15 January 2026, 12:00 UTC
const utc = (cron: string) => ({ cron, timezone: 'UTC' });
const kolkata = (cron: string) => ({ cron, timezone: 'Asia/Kolkata' });
const newYork = (cron: string) => ({ cron, timezone: 'America/New_York' });

describe('cron_schedule', () => {
  describe('getCronScheduleError', () => {
    it.each([
      '* * * * *',
      '*/5 * * * *',
      '0 9 * * *',
      '30 9 * * 1-5',
      '0,30 8-18/2 * * *',
      '0 9 * * 1',
      '0 9 1-31/7 * *',
    ])('accepts %s', (cron) => {
      expect(getCronScheduleError(utc(cron))).toBeUndefined();
    });

    it.each([
      ['0 9 * *', '5 fields'],
      ['0 9 * * * *', '5 fields'],
      ['60 * * * *', 'minute'],
      ['* 24 * * *', 'hour'],
      ['* * 0 * *', 'day of month'],
      ['* * * 13 *', 'month'],
      ['* * * * 7', 'day of week'],
      ['* * * * MON', 'day of week'],
      ['5/15 * * * *', 'step needs'],
      ['*/0 * * * *', 'minute'],
      ['10-5 * * * *', 'minute'],
      ['@daily', '5 fields'],
      ['0 0 1 * 1', 'not both'],
    ])('rejects %s', (cron, message) => {
      expect(getCronScheduleError(utc(cron))).toContain(message);
    });

    it('rejects an unknown time zone', () => {
      expect(getCronScheduleError({ cron: '0 9 * * *', timezone: 'Mars/Base' })).toContain(
        'Unknown time zone'
      );
    });

    it('rejects an expression that never runs', () => {
      expect(getCronScheduleError(utc('0 0 31 2 *'))).toContain('never runs');
    });

    it.each(['0 0 1,15 * *', '0 9 1 * *', '0 0 29 2 *', '0 9 * 1 *'])(
      'rejects %s, which leaves more than 7 days between runs',
      (cron) => {
        expect(getCronScheduleError(utc(cron))).toContain('more than 7 days');
      }
    );

    describe('around DST', () => {
      afterEach(() => {
        jest.useRealTimers();
      });

      // 18:00 and 19:00 New York are 22:00 and 23:00 UTC in summer, but 23:00 and 00:00 the next
      // UTC day in winter, which a single UTC expression with a day of week cannot express.
      it.each(['2026-04-15T12:00:00Z', '2026-07-01T12:00:00Z', '2026-12-01T12:00:00Z'])(
        'checks the standard and the summer offset when validating on %s',
        (now) => {
          jest.useFakeTimers({ now: new Date(now) });
          expect(getCronScheduleError(newYork('0 18,19 * * 1-5'))).toContain(
            'cannot run in America/New_York'
          );
        }
      );
    });

    it('rejects expressions that cannot be expressed in UTC for the time zone', () => {
      // every minute of one local hour is not a whole UTC hour in a half hour offset zone
      expect(getCronScheduleError(kolkata('* 9 * * *'))).toContain('cannot run in Asia/Kolkata');
      // a day of month cannot be moved across midnight
      expect(getCronScheduleError(kolkata('0 1 15 * *'))).toContain('cannot run in Asia/Kolkata');
    });
  });

  describe('cronToUtcCron', () => {
    it('writes a UTC expression out from its parsed values', () => {
      expect(cronToUtcCron(utc('*/5   * * * *'), WINTER)).toBe(
        '0,5,10,15,20,25,30,35,40,45,50,55 * * * *'
      );
      expect(cronToUtcCron(utc('30 9 * * 1-5'), WINTER)).toBe('30 9 * * 1-5');
    });

    it('writes only text that Heartbeat parses the same way', () => {
      // A full range is not "*" for Heartbeat, which would then run on any day of month OR Monday.
      expect(cronToUtcCron(utc('0 9 1-31 * 1'), WINTER)).toBe('0 9 * * 1');
      expect(cronToUtcCron(utc('0 9 1 * 0-6'), WINTER)).toBe('0 9 1 * *');
      // Heartbeat rejects a step larger than the field and leading zeros, and reads "01-05" as 0.
      expect(cronToUtcCron(utc('*/60 * * * *'), WINTER)).toBe('0 * * * *');
      expect(cronToUtcCron(utc('005 9 * * *'), WINTER)).toBe('5 9 * * *');
      expect(cronToUtcCron(utc('0 9 * * 01-05'), WINTER)).toBe('0 9 * * 1-5');
      expect(cronToUtcCron(utc('0 9 * 01-05 *'), WINTER)).toBe('0 9 * 1-5 *');
      expect(cronToUtcCron(utc('0 1,2,8,9,10 * * *'), WINTER)).toBe('0 1,2,8-10 * * *');
      expect(cronToUtcCron(kolkata('0 9 1-31 * 1'), WINTER)).toBe('30 3 * * 1');
    });

    it('moves a fixed time by the UTC offset', () => {
      expect(cronToUtcCron(kolkata('0 9 * * *'), WINTER)).toBe('30 3 * * *');
      expect(cronToUtcCron(kolkata('30 9 * * 1-5'), WINTER)).toBe('0 4 * * 1-5');
    });

    it('moves the day of week when the time crosses midnight', () => {
      // Monday 01:00 in Kolkata is Sunday 19:30 UTC
      expect(cronToUtcCron(kolkata('0 1 * * 1'), WINTER)).toBe('30 19 * * 0');
      // Wednesday 20:00 in New York (UTC-5) is Thursday 01:00 UTC
      expect(cronToUtcCron(newYork('0 20 * * 3'), WINTER)).toBe('0 1 * * 4');
    });

    it('uses the UTC offset at the given instant for time zones with DST', () => {
      const summer = Date.UTC(2026, 6, 15, 12, 0);
      expect(cronToUtcCron(newYork('0 9 * * *'), WINTER)).toBe('0 14 * * *');
      expect(cronToUtcCron(newYork('0 9 * * *'), summer)).toBe('0 13 * * *');
    });

    it('shifts the minutes of an every hour expression', () => {
      expect(cronToUtcCron(kolkata('*/15 * * * *'), WINTER)).toBe('0,15,30,45 * * * *');
      expect(cronToUtcCron(kolkata('10 * * * *'), WINTER)).toBe('40 * * * *');
      expect(cronToUtcCron(newYork('*/5 * * * *'), WINTER)).toBe(
        '0,5,10,15,20,25,30,35,40,45,50,55 * * * *'
      );
    });

    it('converts times that fall on different UTC days when every day runs', () => {
      // local 00:00 is 18:30 the day before in UTC, the other times stay on the same day
      expect(cronToUtcCron(kolkata('0 */6 * * *'), WINTER)).toBe('30 0,6,12,18 * * *');
      expect(cronToUtcCron(newYork('30 */12 * * *'), WINTER)).toBe('30 5,17 * * *');
    });

    it('converts a range of hours', () => {
      expect(cronToUtcCron(kolkata('0 9-11 * * *'), WINTER)).toBe('30 3-5 * * *');
    });

    it('throws for an expression that cannot be converted', () => {
      expect(() => cronToUtcCron(kolkata('* 9 * * *'), WINTER)).toThrow('cannot run');
    });
  });

  describe('getNextCronRuns', () => {
    const iso = (runs: number[]) => runs.map((run) => new Date(run).toISOString());

    it('returns the next runs of a UTC expression', () => {
      expect(iso(getNextCronRuns(utc('0 9 * * *'), WINTER, 3))).toEqual([
        '2026-01-16T09:00:00.000Z',
        '2026-01-17T09:00:00.000Z',
        '2026-01-18T09:00:00.000Z',
      ]);
    });

    it('does not return the current instant', () => {
      expect(iso(getNextCronRuns(utc('0 12 * * *'), WINTER, 1))).toEqual([
        '2026-01-16T12:00:00.000Z',
      ]);
    });

    it('evaluates the expression in the time zone', () => {
      expect(iso(getNextCronRuns(kolkata('0 9 * * *'), WINTER, 2))).toEqual([
        '2026-01-16T03:30:00.000Z',
        '2026-01-17T03:30:00.000Z',
      ]);
    });

    it('follows DST in the time zone', () => {
      // 8 March 2026 is the spring forward day in the US: 09:00 moves from 14:00 UTC to 13:00 UTC
      const runs = getNextCronRuns(newYork('0 9 * * *'), Date.UTC(2026, 2, 6, 15, 0), 3);
      expect(iso(runs)).toEqual([
        '2026-03-07T14:00:00.000Z',
        '2026-03-08T13:00:00.000Z',
        '2026-03-09T13:00:00.000Z',
      ]);
    });

    it('skips a nonexistent local time when clocks move forward', () => {
      expect(iso(getNextCronRuns(newYork('30 2 * * *'), Date.UTC(2026, 2, 8), 1))).toEqual([
        '2026-03-09T06:30:00.000Z',
      ]);
    });

    it('shows only the first occurrence of a repeated local time', () => {
      expect(iso(getNextCronRuns(newYork('30 1 * * *'), Date.UTC(2026, 10, 1), 2))).toEqual([
        '2026-11-01T05:30:00.000Z',
        '2026-11-02T06:30:00.000Z',
      ]);
    });

    it('runs in the repeated hour when the schedule runs every hour', () => {
      // New York clocks go back at 06:00 UTC on 1 November 2026.
      const lastBefore = Date.UTC(2026, 10, 1, 5, 45);
      expect(iso(getNextCronRuns(newYork('*/15 * * * *'), lastBefore, 5))).toEqual([
        '2026-11-01T06:00:00.000Z',
        '2026-11-01T06:15:00.000Z',
        '2026-11-01T06:30:00.000Z',
        '2026-11-01T06:45:00.000Z',
        '2026-11-01T07:00:00.000Z',
      ]);
    });

    it.each(['America/New_York', 'Asia/Kolkata', 'Asia/Kathmandu', 'Australia/Lord_Howe'])(
      'follows the local minutes of an every hour schedule in %s away from a clock change',
      (timezone) => {
        const minutesAfter = [0, 7, 30, 59];
        for (let month = 0; month < 12; month++) {
          for (const minute of minutesAfter) {
            const after = Date.UTC(2026, month, 15, 4, minute);
            const runs = getNextCronRuns({ cron: '10,40 * * * *', timezone }, after, 4);
            const expected: number[] = [];
            for (let at = after + 60_000; expected.length < 4; at += 60_000) {
              if ([10, 40].includes(moment.tz(at, timezone).minute())) {
                expected.push(at);
              }
            }
            expect(iso(runs)).toEqual(iso(expected));
          }
        }
      }
    );

    it('honors days of week and days of month', () => {
      // 15 January 2026 is a Thursday
      expect(iso(getNextCronRuns(utc('0 9 * * 1-5'), WINTER, 3))).toEqual([
        '2026-01-16T09:00:00.000Z',
        '2026-01-19T09:00:00.000Z',
        '2026-01-20T09:00:00.000Z',
      ]);
      expect(iso(getNextCronRuns(utc('0 0 1,15 * *'), WINTER, 2))).toEqual([
        '2026-02-01T00:00:00.000Z',
        '2026-02-15T00:00:00.000Z',
      ]);
    });

    it('finds the next 29th of February', () => {
      expect(iso(getNextCronRuns(utc('0 0 29 2 *'), WINTER, 1))).toEqual([
        '2028-02-29T00:00:00.000Z',
      ]);
    });

    it('returns nothing for an invalid expression', () => {
      expect(getNextCronRuns(utc('nope'), WINTER, 1)).toEqual([]);
    });
  });

  describe('resolveCronSchedule', () => {
    it.each([
      ['*/5 * * * *', 5],
      ['* * * * *', 1],
      ['0,30 * * * *', 30],
      ['0 * * * *', 60],
      ['0 9 * * *', 1440],
      ['0 9 * * 1', 10080],
      ['0 9,17 * * *', 16 * 60],
      ['0 9 * * 1-5', 3 * 1440],
      ['0 9 * * 0,6', 6 * 1440],
      ['*/20 9-17 * * *', 15 * 60 + 20], // 17:40 to 09:00
    ])('derives the longest gap of %s', (cron, minutes) => {
      expect(resolveCronSchedule(utc(cron), WINTER).value?.schedule).toMatchObject({
        number: String(minutes),
        unit: 'm',
      });
    });

    it('is not changed by the time zone', () => {
      expect(resolveCronSchedule(kolkata('0 9 * * *'), WINTER).value?.schedule).toMatchObject({
        number: '1440',
        unit: 'm',
      });
    });
  });

  describe('isValidTimezone', () => {
    it('accepts IANA time zones in any casing and rejects unknown ones', () => {
      expect(isValidTimezone('Asia/Kolkata')).toBe(true);
      expect(isValidTimezone('asia/KOLKATA')).toBe(true);
      expect(isValidTimezone('Mars/Base')).toBe(false);
      expect(isValidTimezone('America_New_York')).toBe(false);
    });
  });

  it('derives the normalized schedule, UTC cron and preview together', () => {
    const { value } = resolveCronSchedule(
      { cron: ' 0  9 * * 1-5 ', timezone: 'asia/KOLKATA' },
      WINTER
    );
    expect(value?.schedule).toEqual({
      cron: '0 9 * * 1-5',
      timezone: 'Asia/Kolkata',
      number: '4320',
      unit: 'm',
    });
    expect(value?.utcCron).toBe('30 3 * * 1-5');
    expect(value?.getNextRuns(1)).toEqual([Date.UTC(2026, 0, 16, 3, 30)]);
  });

  describe('normalizeCron', () => {
    it('collapses whitespace', () => {
      expect(normalizeCron('  0   9 * *\t1-5 ')).toBe('0 9 * * 1-5');
    });
  });
  describe('DST changes', () => {
    // US clocks moved forward on 2026-03-08, European clocks on 2026-03-29.
    const beforeUs = Date.parse('2026-03-07T12:00:00.000Z');
    const afterUs = Date.parse('2026-03-08T12:00:00.000Z');

    it('notices when a UTC offset changed', () => {
      expect(haveUtcOffsetsChanged(beforeUs, afterUs)).toBe(true);
    });

    it('notices nothing when no UTC offset changed', () => {
      expect(
        haveUtcOffsetsChanged(
          Date.parse('2026-06-10T10:00:00.000Z'),
          Date.parse('2026-06-10T11:00:00.000Z')
        )
      ).toBe(false);
    });

    it.each([
      ['a fixed time in New York', newYork('0 9 * * 1-5'), true],
      ['a fixed time in Kolkata', kolkata('0 9 * * 1-5'), false],
      ['a fixed time in UTC', utc('0 9 * * 1-5'), false],
      ['every hour in New York', newYork('15 * * * *'), false],
      ['an expression that cannot be converted', newYork('0 9 * * 1 2'), false],
    ])('reports whether the UTC cron of %s moved', (_, schedule, expected) => {
      expect(hasUtcCronChanged(schedule, beforeUs, afterUs)).toBe(expected);
    });

    describe('when the last sync is from before two changes that cancel out', () => {
      // New York is on UTC-4 at both ends, and was on UTC-5 from 2025-11-02 to 2026-03-08.
      const july = Date.parse('2025-07-15T12:00:00.000Z');
      const april = Date.parse('2026-04-15T12:00:00.000Z');

      it('still notices the changes', () => {
        expect(haveUtcOffsetsChanged(july, april)).toBe(true);
      });

      it.each([
        ['a fixed time in New York', newYork('0 9 * * 1-5'), true],
        ['a fixed time in Kolkata', kolkata('0 9 * * 1-5'), false],
        ['every hour in New York', newYork('15 * * * *'), false],
      ])('reports whether the UTC cron of %s moved', (_, schedule, expected) => {
        expect(hasUtcCronChanged(schedule, july, april)).toBe(expected);
      });
    });
  });
  it.each([
    ['asia/KOLKATA', 'Asia/Kolkata'],
    ['utc', 'UTC'],
    ['America/New_York', 'America/New_York'],
  ])('normalizes %s to %s', (timezone, expected) => {
    expect(
      resolveCronSchedule({ cron: '0 9 * * *', timezone }, WINTER).value?.schedule.timezone
    ).toBe(expected);
  });

  describe('tryCronToUtcCron', () => {
    it('converts like cronToUtcCron', () => {
      expect(tryCronToUtcCron(kolkata('0 9 * * *'), WINTER)).toBe('30 3 * * *');
    });

    it('returns undefined for an expression that cannot be converted', () => {
      expect(tryCronToUtcCron(kolkata('* 9 * * *'), WINTER)).toBeUndefined();
    });
  });

  describe('getNextCronRuns for every minute', () => {
    it('finds the next runs without converting every minute of the day', () => {
      const parse = jest.spyOn(moment.tz.Zone.prototype, 'parse');
      const runs = getNextCronRuns(newYork('* * * * *'), WINTER + 30 * 1000, 3);
      const calls = parse.mock.calls.length;
      parse.mockRestore();

      expect(runs).toEqual([WINTER + 60 * 1000, WINTER + 2 * 60 * 1000, WINTER + 3 * 60 * 1000]);
      expect(calls).toBeGreaterThan(0);
      expect(calls).toBeLessThan(200);
    });
  });
});
