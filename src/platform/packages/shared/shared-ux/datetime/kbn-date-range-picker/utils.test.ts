/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import moment from 'moment';

import { DATE_TYPE_ABSOLUTE, DATE_TYPE_NOW, DATE_TYPE_RELATIVE } from './constants';
import type { TimeRange } from './types';
import { textToTimeRange } from './parse';
import {
  toLocalPreciseString,
  isValidTimeRange,
  hasRoundedOffset,
  getOptionDisplayLabel,
  getOptionShorthand,
  getOptionInputText,
  formatDateRange,
  formatInputDateRange,
  msToAutoRefreshInterval,
  autoRefreshIntervalToMs,
  formatAutoRefreshCountdown,
  msToSeconds,
  getStartDate,
  getEndDate,
} from './utils';
import { TZDate } from 'react-day-picker';

describe('toLocalPreciseString', () => {
  it('formats a date using local time components (no Z)', () => {
    const d = new Date(2026, 1, 10, 14, 12, 59, 531); // local 14:12:59.531
    expect(toLocalPreciseString(d)).toBe('2026-02-10T14:12:59.531');
  });

  it('zero-pads all fields', () => {
    const d = new Date(2026, 0, 5, 9, 3, 7, 42); // Jan 5, 09:03:07.042
    expect(toLocalPreciseString(d)).toBe('2026-01-05T09:03:07.042');
  });

  it('does not produce a Z suffix (output is local, not UTC)', () => {
    const d = new Date(2026, 1, 10, 14, 0, 0, 0);
    expect(toLocalPreciseString(d)).not.toMatch(/Z$/);
  });
});

describe('isValidTimeRange', () => {
  const baseRange = (): TimeRange => ({
    value: 'test',
    start: 'now-1d',
    end: 'now',
    startDate: new Date(0),
    endDate: new Date(1000),
    type: [DATE_TYPE_RELATIVE, DATE_TYPE_NOW],
    isNaturalLanguage: false,
    isInvalid: true,
    startOffset: null,
    endOffset: null,
  });

  it('returns false when a date is missing', () => {
    expect(isValidTimeRange({ ...baseRange(), startDate: null })).toBeFalsy();
    expect(isValidTimeRange({ ...baseRange(), endDate: null })).toBeFalsy();
  });

  it('returns true when both types are NOW', () => {
    const range = {
      ...baseRange(),
      type: [DATE_TYPE_NOW, DATE_TYPE_NOW] as TimeRange['type'],
    };

    expect(isValidTimeRange(range)).toBeTruthy();
  });

  it('returns false when start is after end', () => {
    const range = {
      ...baseRange(),
      startDate: new Date(2000),
      endDate: new Date(1000),
    };

    expect(isValidTimeRange(range)).toBeFalsy();
  });

  it('returns true when start equals end', () => {
    expect(
      isValidTimeRange({
        ...baseRange(),
        startDate: new Date(500),
        endDate: new Date(500),
        type: [DATE_TYPE_ABSOLUTE, DATE_TYPE_ABSOLUTE],
      })
    ).toBeTruthy();
  });
});

describe('getOptionDisplayLabel', () => {
  it('keeps a natural-language label verbatim', () => {
    expect(getOptionDisplayLabel({ start: 'now-15m', end: 'now', label: 'Last 15 minutes' })).toBe(
      'Last 15 minutes'
    );
  });

  it.each([
    ['This week until now', 'now/w'],
    ['This month until now', 'now/M'],
    ['This year until now', 'now/y'],
  ])('keeps the "%s" quick-range label (named range, not regenerated bounds)', (label, start) => {
    // Regression: these "…until now" quick ranges are named ranges, so the curated
    // label must survive instead of falling back to regenerated absolute bounds
    // (e.g. "Jul 12, 2026 @ 00:00 → now").
    expect(getOptionDisplayLabel({ start, end: 'now', label })).toBe(label);
  });

  it('keeps a custom label from timepicker:quickRanges', () => {
    expect(
      getOptionDisplayLabel({ start: 'now-3M/y+3M', end: 'now', label: 'Financial Year to Date' })
    ).toBe('Financial Year to Date');
  });

  it('uses the label of a preset with the same bounds when the option has none (recent)', () => {
    const presets = [
      { start: 'now-3M/y+3M', end: 'now', label: 'Financial Year to Date' },
      { start: 'now/d', end: 'now/d', label: 'Today' },
    ];

    expect(getOptionDisplayLabel({ start: 'now-3M/y+3M', end: 'now' }, { presets })).toBe(
      'Financial Year to Date'
    );
    expect(getOptionDisplayLabel({ start: 'now/d', end: 'now/d' }, { presets })).toBe('Today');
    expect(getOptionDisplayLabel({ start: 'now-7d', end: 'now' }, { presets })).toBe('Last 7 days');
  });

  it('regenerates a display-form label from bounds, honouring timePrecision', () => {
    const start = '2026-05-25T00:00:00.000Z';
    const end = '2026-05-27T23:59:59.999Z';
    jest.useFakeTimers().setSystemTime(new Date('2026-06-04T12:00:00.000Z'));

    try {
      // A frozen, full-precision display label is ignored in favour of the bounds,
      // so the list uses the → delimiter and respects the current timePrecision.
      expect(
        getOptionDisplayLabel(
          { start, end, label: 'May 25, 00:00:00.000 → May 27, 23:59:59.999' },
          { timePrecision: 'm' }
        )
      ).toBe(
        `${moment.utc(start).local().format('MMM D, HH:mm')} → ${moment
          .utc(end)
          .local()
          .format('MMM D, HH:mm')}`
      );
    } finally {
      jest.useRealTimers();
    }
  });

  it('regenerates an input-form label into display form (→ delimiter)', () => {
    // A stale, input-form label ("-15m to …") is regenerated as display text.
    expect(getOptionDisplayLabel({ start: 'now-15m', end: 'now', label: '-15m to now' })).toBe(
      'Last 15 minutes'
    );
  });

  it('generates a label from relative bounds when no label is provided', () => {
    expect(getOptionDisplayLabel({ start: 'now-7d', end: 'now' })).toBe('Last 7 days');
  });

  it('generates a label from absolute bounds when no label is provided', () => {
    expect(getOptionDisplayLabel({ start: '2025-01-01', end: '2025-01-31' })).toBe(
      'Jan 1, 2025, 00:00:00 → Jan 31, 2025, 00:00:00'
    );
  });
});

describe('hasRoundedOffset', () => {
  it('is true when a relative offset bound has a rounding suffix', () => {
    expect(hasRoundedOffset(textToTimeRange('-1y/y'))).toBe(true);
    expect(hasRoundedOffset(textToTimeRange('now to +1d/d'))).toBe(true);
    expect(hasRoundedOffset(textToTimeRange('-7d', { roundRelativeTime: true }))).toBe(true);
  });

  it('is true when a rounded range spans more than one calendar bucket', () => {
    expect(hasRoundedOffset(textToTimeRange('-7d/d to -1d/d'))).toBe(true);
    expect(hasRoundedOffset(textToTimeRange('-1M/M to -1d/d'))).toBe(true);
    expect(hasRoundedOffset(textToTimeRange('-7d to -1d', { roundRelativeTime: true }))).toBe(true);
  });

  it('is false without rounding, for named ranges, and for absolute bounds', () => {
    expect(hasRoundedOffset(textToTimeRange('-1y'))).toBe(false);
    expect(hasRoundedOffset(textToTimeRange('now/w to now'))).toBe(false);
    expect(hasRoundedOffset(textToTimeRange('2024-01-01 to 2024-02-01'))).toBe(false);
  });

  it('is false for whole calendar buckets, however they are expressed', () => {
    for (const named of [
      'today',
      'yesterday',
      'tomorrow',
      'this week',
      'this month',
      'this year',
      'last week',
      'last month',
      'last year',
      'next week',
    ]) {
      expect(hasRoundedOffset(textToTimeRange(named))).toBe(false);
    }

    expect(hasRoundedOffset({ start: 'now-1d/d', end: 'now-1d/d' })).toBe(false);
    expect(hasRoundedOffset({ start: 'now-3M/M', end: 'now-3M/M' })).toBe(false);
  });

  it('is true for a bucket rounded to a unit other than its own offset', () => {
    expect(hasRoundedOffset({ start: 'now-1y/d', end: 'now-1y/d' })).toBe(true);
    expect(hasRoundedOffset({ start: 'now-1d/h', end: 'now-1d/h' })).toBe(true);
  });
});

describe('getOptionShorthand', () => {
  it('returns the start offset when end is now', () => {
    expect(getOptionShorthand({ start: 'now-15m', end: 'now' })).toBe('-15m');
    expect(getOptionShorthand({ start: 'now-7d', end: 'now' })).toBe('-7d');
    expect(getOptionShorthand({ start: 'now-1M', end: 'now' })).toBe('-1mo');
  });

  it('returns the end offset when start is now', () => {
    expect(getOptionShorthand({ start: 'now', end: 'now+3d' })).toBe('+3d');
  });

  it('combines both offsets when neither is now', () => {
    expect(getOptionShorthand({ start: 'now-7d', end: 'now-1d' })).toBe('-7d to -1d');
  });

  it('returns named range alias when bounds match a known named range', () => {
    expect(getOptionShorthand({ start: 'now/d', end: 'now/d' })).toBe('td');
    expect(getOptionShorthand({ start: 'now-1d/d', end: 'now-1d/d' })).toBe('yd');
    expect(getOptionShorthand({ start: 'now+1d/d', end: 'now+1d/d' })).toBe('tmr');
  });

  it('strips start rounding when end is now', () => {
    expect(getOptionShorthand({ start: 'now-1d/d', end: 'now' })).toBe('-1d');
    expect(getOptionShorthand({ start: 'now-24h/h', end: 'now' })).toBe('-24h');
  });

  it('returns null when end has rounding (not strippable)', () => {
    expect(getOptionShorthand({ start: 'now', end: 'now+1d/d' })).toBeNull();
  });

  it('returns null when both bounds have rounding', () => {
    expect(getOptionShorthand({ start: 'now-7d/d', end: 'now-1d/d' })).toBeNull();
  });

  it('returns null when a bound is absolute', () => {
    expect(getOptionShorthand({ start: '2025-01-01', end: 'now' })).toBeNull();
    expect(getOptionShorthand({ start: 'now-7d', end: '2025-01-01' })).toBeNull();
  });

  it('returns null when both bounds are now', () => {
    expect(getOptionShorthand({ start: 'now', end: 'now' })).toBeNull();
  });
});

describe('getOptionInputText', () => {
  it('returns the label when it parses to a valid range', () => {
    expect(getOptionInputText({ start: 'now-15m', end: 'now', label: 'Last 15 minutes' })).toBe(
      'Last 15 minutes'
    );
  });

  it('derives readable input from bounds when the label is display-only', () => {
    const start = '2026-05-01T00:00:00.000Z';
    const end = '2026-05-02T23:59:00.000Z';

    expect(getOptionInputText({ start, end, label: 'May 1, 00:00 → May 2, 23:59' })).toBe(
      `${moment.utc(start).local().format('MMM D, YYYY, HH:mm:ss.SSS')} to ${moment
        .utc(end)
        .local()
        .format('MMM D, YYYY, HH:mm:ss.SSS')}`
    );
  });

  it('derives readable input for a mixed relative/absolute range, preserving rounding', () => {
    const end = '2026-06-29T13:55:55.000Z';

    // Rounding is kept (`-15m/m`, not `-15m`) so re-applying the text reproduces the
    // stored bound exactly; only the absolute end becomes readable instead of raw ISO.
    expect(
      getOptionInputText({ start: 'now-15m/m', end, label: '15 minutes ago → 15:55:55' })
    ).toBe(`-15m/m to ${moment.utc(end).local().format('MMM D, YYYY, HH:mm:ss.SSS')}`);
  });

  it('returns a custom label so the input round-trips through the preset match', () => {
    expect(getOptionInputText({ start: 'now-15m', end: 'now', label: 'My custom preset' })).toBe(
      'My custom preset'
    );
  });

  it('uses the label of a preset with the same bounds when the option has none (recent)', () => {
    const presets = [{ start: 'now-3M/y+3M', end: 'now', label: 'Financial Year to Date' }];

    expect(getOptionInputText({ start: 'now-3M/y+3M', end: 'now' }, { presets })).toBe(
      'Financial Year to Date'
    );
  });

  it('derives shorthand when the label is the raw input form of the bounds', () => {
    expect(getOptionInputText({ start: 'now-15m', end: 'now', label: '-15m to now' })).toBe('-15m');
  });

  it('generates shorthand from bounds when no label is provided', () => {
    expect(getOptionInputText({ start: 'now-15m', end: 'now' })).toBe('-15m');
    expect(getOptionInputText({ start: 'now', end: 'now+3d' })).toBe('+3d');
  });

  it('joins both fragments with delimiter when neither bound is now', () => {
    expect(getOptionInputText({ start: 'now-7d', end: 'now-1d' })).toBe('-7d to -1d');
  });

  it('keeps bounds as-is when now prefix cannot be stripped', () => {
    expect(getOptionInputText({ start: 'now/d', end: 'now/d' })).toBe('now/d to now/d');
  });

  it('returns now when both bounds are now', () => {
    expect(getOptionInputText({ start: 'now', end: 'now' })).toBe('now');
  });
});

describe('custom dateFormat', () => {
  const option = {
    start: new Date(2020, 9, 19).toISOString(),
    end: new Date(2020, 9, 19, 23, 59, 59, 999).toISOString(),
  };
  const dateFormat = 'DD.MM.YYYY';

  it('labels an option with the format, adding the time it lacks', () => {
    expect(getOptionDisplayLabel(option, { dateFormat })).toBe(
      '19.10.2020 00:00 → 19.10.2020 23:59'
    );
  });

  it('labels a preset saved with input text in the format from its bounds', () => {
    const preset = { ...option, label: '19.10.2020 00:00:00.000 to 19.10.2020 23:59:59.999' };

    expect(getOptionDisplayLabel(preset, { dateFormat })).toBe(
      '19.10.2020 00:00 → 19.10.2020 23:59'
    );
  });

  it('writes input text that parses back to the exact bounds', () => {
    const text = getOptionInputText(option, { dateFormat });
    const range = textToTimeRange(text, { dateFormat });

    expect(text).toBe('19.10.2020 00:00:00.000 to 19.10.2020 23:59:59.999');
    expect(range.start).toBe(option.start);
    expect(range.end).toBe(option.end);
  });

  it('formats an input date range with full precision', () => {
    expect(
      formatInputDateRange(
        new Date(2020, 9, 19),
        new Date(2020, 9, 19, 23, 59, 59, 999),
        dateFormat
      )
    ).toBe('19.10.2020 00:00:00.000 to 19.10.2020 23:59:59.999');
  });
});

describe('getStartDate', () => {
  it('sets time to 00:00:00.000', () => {
    const d = new Date(2026, 2, 15, 14, 30, 45, 500);
    const result = getStartDate(d);
    expect(result.getHours()).toBe(0);
    expect(result.getMinutes()).toBe(0);
    expect(result.getSeconds()).toBe(0);
    expect(result.getMilliseconds()).toBe(0);
  });

  it('preserves the year, month, and day', () => {
    const d = new Date(2026, 2, 15, 14, 30, 45, 500);
    const result = getStartDate(d);
    expect(result.getFullYear()).toBe(2026);
    expect(result.getMonth()).toBe(2);
    expect(result.getDate()).toBe(15);
  });

  it('does not mutate the input', () => {
    const d = new Date(2026, 2, 15, 14, 30, 45, 500);
    const result = getStartDate(d);
    expect(result).not.toBe(d);
    expect(d.getHours()).toBe(14);
  });

  it('sets the start of the day in the requested time zone', () => {
    const selectedDate = new TZDate(2026, 1, 10, 'Japan');

    expect(getStartDate(selectedDate, 'Japan').getTime()).toBe(
      Date.parse('2026-02-10T00:00:00.000+09:00')
    );
  });
});

describe('getEndDate', () => {
  it('sets time to 23:59:59.999', () => {
    const d = new Date(2026, 2, 15, 8, 0, 0, 0);
    const result = getEndDate(d);
    expect(result.getHours()).toBe(23);
    expect(result.getMinutes()).toBe(59);
    expect(result.getSeconds()).toBe(59);
    expect(result.getMilliseconds()).toBe(999);
  });

  it('preserves the year, month, and day', () => {
    const d = new Date(2026, 2, 15, 8, 0, 0, 0);
    const result = getEndDate(d);
    expect(result.getFullYear()).toBe(2026);
    expect(result.getMonth()).toBe(2);
    expect(result.getDate()).toBe(15);
  });

  it('does not mutate the input', () => {
    const d = new Date(2026, 2, 15, 8, 0, 0, 0);
    const result = getEndDate(d);
    expect(result).not.toBe(d);
    expect(d.getHours()).toBe(8);
  });

  it('sets the end of the day in the requested time zone', () => {
    const selectedDate = new TZDate(2026, 1, 10, 'Japan');

    expect(getEndDate(selectedDate, 'Japan').getTime()).toBe(
      Date.parse('2026-02-10T23:59:59.999+09:00')
    );
  });
});

describe('formatDateRange', () => {
  it('formats two dates with the standard delimiter (default precision = s)', () => {
    const start = new Date(2026, 1, 10, 10, 15, 30, 500);
    const end = new Date(2026, 1, 11, 23, 30, 0, 0);
    expect(formatDateRange(start, end)).toBe('Feb 10, 2026, 10:15:30 to Feb 11, 2026, 23:30:00');
  });

  it('respects timePrecision', () => {
    const start = new Date(2026, 1, 10, 10, 15, 30, 500);
    const end = new Date(2026, 1, 11, 23, 30, 0, 0);
    expect(formatDateRange(start, end, 'ms')).toBe(
      'Feb 10, 2026, 10:15:30.500 to Feb 11, 2026, 23:30:00.000'
    );
    expect(formatDateRange(start, end, 'm')).toBe('Feb 10, 2026, 10:15 to Feb 11, 2026, 23:30');
  });

  it('handles same-day ranges', () => {
    const start = new Date(2026, 2, 5, 9, 0, 0, 0);
    const end = new Date(2026, 2, 5, 17, 0, 0, 0);
    expect(formatDateRange(start, end)).toBe('Mar 5, 2026, 09:00:00 to Mar 5, 2026, 17:00:00');
  });
});

describe('msToAutoRefreshInterval (auto unit)', () => {
  it('prefers hours when divisible by 1h', () => {
    expect(msToAutoRefreshInterval(3_600_000)).toEqual({ count: 1, unit: 'h' });
    expect(msToAutoRefreshInterval(7_200_000)).toEqual({ count: 2, unit: 'h' });
  });

  it('prefers minutes when not whole hours but divisible by 1m', () => {
    expect(msToAutoRefreshInterval(120_000)).toEqual({ count: 2, unit: 'm' });
    expect(msToAutoRefreshInterval(180_000)).toEqual({ count: 3, unit: 'm' });
  });

  it('uses seconds when not divisible by 1m (e.g. 90s)', () => {
    expect(msToAutoRefreshInterval(90_000)).toEqual({ count: 90, unit: 's' });
  });

  it('round-trips through autoRefreshIntervalToMs for whole-second intervals', () => {
    const ms = 90_000;
    const { count, unit } = msToAutoRefreshInterval(ms);
    expect(autoRefreshIntervalToMs(count, unit)).toBe(ms);
  });
});

describe('msToAutoRefreshInterval (preferred unit)', () => {
  it('uses the preferred unit when the count has up to two decimals', () => {
    expect(msToAutoRefreshInterval(120_000, 's')).toEqual({ count: 120, unit: 's' });
    expect(msToAutoRefreshInterval(3_600_000, 'm')).toEqual({ count: 60, unit: 'm' });
    expect(msToAutoRefreshInterval(90_000, 'm')).toEqual({ count: 1.5, unit: 'm' });
    expect(msToAutoRefreshInterval(1_800_000, 'h')).toEqual({ count: 0.5, unit: 'h' });
  });

  it('falls back to the largest whole unit when the preferred unit needs more decimals', () => {
    expect(msToAutoRefreshInterval(10_000, 'm')).toEqual({ count: 10, unit: 's' });
    expect(msToAutoRefreshInterval(59_000, 'm')).toEqual({ count: 59, unit: 's' });
    expect(msToAutoRefreshInterval(60_000, 'h')).toEqual({ count: 1, unit: 'm' });
  });
});

describe('autoRefreshIntervalToMs', () => {
  it('converts decimal counts without floating-point noise', () => {
    expect(autoRefreshIntervalToMs(1.1, 'm')).toBe(66_000);
    expect(autoRefreshIntervalToMs(1.5, 's')).toBe(1_500);
  });

  it('rounds the count to two decimals', () => {
    expect(autoRefreshIntervalToMs(1.255, 'm')).toBe(75_000);
  });
});

describe('msToSeconds', () => {
  it('ceil(seconds) and guards invalid input', () => {
    expect(msToSeconds(4000)).toBe(4);
    expect(msToSeconds(1500)).toBe(2);
    expect(msToSeconds(0)).toBe(0);
    expect(msToSeconds(-100)).toBe(0);
    expect(msToSeconds(Number.NaN)).toBe(0);
  });
});

describe('formatAutoRefreshCountdown', () => {
  it('uses mm:ss under one hour', () => {
    expect(formatAutoRefreshCountdown(59)).toBe('00:59');
    expect(formatAutoRefreshCountdown(60)).toBe('01:00');
    expect(formatAutoRefreshCountdown(90)).toBe('01:30');
    expect(formatAutoRefreshCountdown(299)).toBe('04:59');
  });

  it('uses hh:mm:ss when an hour or more remains', () => {
    expect(formatAutoRefreshCountdown(3600)).toBe('01:00:00');
    expect(formatAutoRefreshCountdown(3661)).toBe('01:01:01');
    expect(formatAutoRefreshCountdown(4 * 3600 + 59 * 60 + 59)).toBe('04:59:59');
  });

  it('handles invalid input', () => {
    expect(formatAutoRefreshCountdown(0)).toBe('00:00');
    expect(formatAutoRefreshCountdown(-1)).toBe('00:00');
    expect(formatAutoRefreshCountdown(Number.NaN)).toBe('00:00');
  });
});
