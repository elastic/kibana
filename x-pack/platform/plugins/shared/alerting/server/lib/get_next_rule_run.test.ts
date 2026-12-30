/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { Frequency } from '@kbn/rrule';
import type { RuleSchedule } from '../../common';
import { getNextRuleRun } from './get_next_rule_run';

const startDate = new Date('2026-01-01T00:00:00.000Z');

describe('getNextRuleRun', () => {
  describe('interval schedules', () => {
    it('adds the interval to the start date', () => {
      expect(getNextRuleRun({ startDate, schedule: { interval: '5m' } })).toBe(
        '2026-01-01T00:05:00.000Z'
      );
    });

    it('supports hour and day intervals', () => {
      expect(getNextRuleRun({ startDate, schedule: { interval: '2h' } })).toBe(
        '2026-01-01T02:00:00.000Z'
      );
      expect(getNextRuleRun({ startDate, schedule: { interval: '1d' } })).toBe(
        '2026-01-02T00:00:00.000Z'
      );
    });

    it('defaults to now when no start date is given', () => {
      jest.useFakeTimers().setSystemTime(startDate);
      expect(getNextRuleRun({ schedule: { interval: '1m' } })).toBe('2026-01-01T00:01:00.000Z');
      jest.useRealTimers();
    });
  });

  describe('rrule schedules', () => {
    afterEach(() => {
      jest.useRealTimers();
    });

    describe('first run, when there is no start date', () => {
      it('returns the first occurrence after now', () => {
        const schedule: RuleSchedule = {
          rrule: {
            freq: Frequency.DAILY,
            interval: 1,
            tzid: 'UTC',
            dtstart: '2026-01-01T00:00:00.000Z',
            byhour: [9],
            byminute: [30],
          },
        };

        jest.useFakeTimers().setSystemTime(startDate);
        expect(getNextRuleRun({ schedule })).toBe('2026-01-01T09:30:00.000Z');
      });

      it('pins the occurrence to the start of the minute when there is no dtstart', () => {
        const schedule: RuleSchedule = {
          rrule: { freq: Frequency.HOURLY, interval: 1, tzid: 'UTC', byminute: [15] },
        };

        jest.useFakeTimers().setSystemTime(new Date('2026-01-01T00:00:30.500Z'));
        // Seconds come from bysecond: [0], milliseconds are inherited from now, matching how
        // Task Manager computes the first run for an rrule task.
        expect(getNextRuleRun({ schedule })).toBe('2026-01-01T00:15:00.500Z');
      });

      it('returns now when the rrule has no fixed time, like Task Manager', () => {
        const schedule: RuleSchedule = {
          rrule: { freq: Frequency.HOURLY, interval: 6, tzid: 'UTC' },
        };

        jest.useFakeTimers().setSystemTime(startDate);
        expect(getNextRuleRun({ schedule })).toBe(startDate.toISOString());
      });
    });

    describe('after a run, when there is a start date', () => {
      // The rule runs at startDate and finishes a few seconds later
      const endOfRun = new Date(startDate.getTime() + 5000);

      it('returns the next fixed time occurrence', () => {
        const schedule: RuleSchedule = {
          rrule: {
            freq: Frequency.DAILY,
            interval: 1,
            tzid: 'UTC',
            dtstart: '2026-01-01T00:00:00.000Z',
            byhour: [9],
            byminute: [30],
          },
        };

        jest.useFakeTimers().setSystemTime(endOfRun);
        expect(getNextRuleRun({ startDate, schedule })).toBe('2026-01-01T09:30:00.000Z');
      });

      it('counts from the previous run rather than the stored dtstart, like Task Manager', () => {
        const schedule: RuleSchedule = {
          rrule: {
            freq: Frequency.HOURLY,
            interval: 6,
            tzid: 'UTC',
            dtstart: '2026-01-01T01:00:00.000Z',
          },
        };

        jest.useFakeTimers().setSystemTime(endOfRun);
        expect(getNextRuleRun({ startDate, schedule })).toBe('2026-01-01T06:00:00.000Z');
      });

      it('skips the occurrence that just ran', () => {
        const schedule: RuleSchedule = {
          rrule: {
            freq: Frequency.DAILY,
            interval: 1,
            tzid: 'UTC',
            dtstart: '2026-01-01T00:00:00.000Z',
            byhour: [0],
            byminute: [0],
          },
        };

        jest.useFakeTimers().setSystemTime(endOfRun);
        expect(getNextRuleRun({ startDate, schedule })).toBe('2026-01-02T00:00:00.000Z');
      });

      it('counts from runAt when the run started on time, like Task Manager', () => {
        const schedule: RuleSchedule = {
          rrule: { freq: Frequency.HOURLY, interval: 6, tzid: 'UTC' },
        };
        // Scheduled at midnight, picked up within Task Manager's poll interval
        const onTimeStart = new Date(startDate.getTime() + 200);

        jest.useFakeTimers().setSystemTime(new Date(onTimeStart.getTime() + 5000));
        expect(getNextRuleRun({ startDate: onTimeStart, runAt: startDate, schedule })).toBe(
          '2026-01-01T06:00:00.000Z'
        );
      });

      it('counts from the start date when the run started late, like Task Manager', () => {
        const schedule: RuleSchedule = {
          rrule: { freq: Frequency.HOURLY, interval: 6, tzid: 'UTC' },
        };
        // Scheduled at midnight, picked up 30 minutes late
        const lateStart = new Date(startDate.getTime() + 30 * 60_000);

        jest.useFakeTimers().setSystemTime(new Date(lateStart.getTime() + 5000));
        expect(getNextRuleRun({ startDate: lateStart, runAt: startDate, schedule })).toBe(
          '2026-01-01T06:30:00.000Z'
        );
      });

      it('skips the occurrence an early run was scheduled for', () => {
        const schedule: RuleSchedule = {
          rrule: {
            freq: Frequency.DAILY,
            interval: 1,
            tzid: 'UTC',
            dtstart: '2026-01-01T00:00:00.000Z',
            byhour: [0],
            byminute: [0],
          },
        };
        // Scheduled at midnight, picked up 2 seconds early and done before midnight
        const earlyStart = new Date(startDate.getTime() - 2000);

        jest.useFakeTimers().setSystemTime(new Date(startDate.getTime() - 1000));
        expect(getNextRuleRun({ startDate: earlyStart, runAt: startDate, schedule })).toBe(
          '2026-01-02T00:00:00.000Z'
        );
      });
    });
  });

  describe('invalid schedules', () => {
    it('throws when the schedule has neither interval nor rrule', () => {
      expect(() =>
        getNextRuleRun({ startDate, schedule: {} as RuleSchedule })
      ).toThrowErrorMatchingInlineSnapshot(
        `"Schedule is neither an interval nor an rrule, unable to calculate next run"`
      );
    });
  });
});
