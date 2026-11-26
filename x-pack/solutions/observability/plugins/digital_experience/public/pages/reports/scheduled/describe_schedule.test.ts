/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  MAX_RECIPIENT_LENGTH,
  MAX_SCHEDULED_REPORT_NAME_LENGTH,
} from '../../../../common/types/scheduled_reports';
import {
  describeSchedule,
  getDefaultScheduleName,
  getDefaultTimeZone,
  getTimeZoneOptions,
  isValidEmail,
} from './describe_schedule';

describe('describeSchedule', () => {
  it('formats daily, weekly, and monthly schedules', () => {
    expect(
      describeSchedule({
        frequency: 'DAILY',
        hour: 8,
        minute: 5,
        timeZone: 'America/New_York',
      })
    ).toBe('Daily at 08:05 America/New_York');

    expect(
      describeSchedule({
        frequency: 'WEEKLY',
        weekday: 'FR',
        hour: 14,
        minute: 30,
        timeZone: 'UTC',
      })
    ).toBe('Weekly on Fri at 14:30 UTC');

    expect(
      describeSchedule({
        frequency: 'MONTHLY',
        monthday: 15,
        hour: 9,
        minute: 0,
        timeZone: 'Europe/Berlin',
      })
    ).toBe('Monthly on day 15 at 09:00 Europe/Berlin');
  });

  it('builds a default schedule name with or without an environment', () => {
    expect(getDefaultScheduleName('shop')).toBe('Weekly scorecard: shop');
    expect(getDefaultScheduleName('shop', 'production')).toBe(
      'Weekly scorecard: shop (production)'
    );
    expect(getDefaultScheduleName('a'.repeat(250)).length).toBe(MAX_SCHEDULED_REPORT_NAME_LENGTH);
  });

  it('normalizes legacy Europe/Kiev to Europe/Kyiv for Workflows compatibility', () => {
    const originalDateTimeFormat = Intl.DateTimeFormat;
    const intl = Intl as typeof Intl & { supportedValuesOf?: (key: string) => string[] };
    const originalSupportedValuesOf = intl.supportedValuesOf;

    jest.spyOn(Intl, 'DateTimeFormat').mockReturnValue({
      resolvedOptions: () => ({ timeZone: 'Europe/Kiev' }),
    } as Intl.DateTimeFormat);
    intl.supportedValuesOf = () => ['UTC', 'Europe/Kiev', 'America/New_York'];

    try {
      expect(getDefaultTimeZone()).toBe('Europe/Kyiv');
      const options = getTimeZoneOptions();
      expect(options).toContain('Europe/Kyiv');
      expect(options).not.toContain('Europe/Kiev');
    } finally {
      Intl.DateTimeFormat = originalDateTimeFormat;
      intl.supportedValuesOf = originalSupportedValuesOf;
    }
  });

  it('validates email format and max length', () => {
    expect(isValidEmail('team@example.com')).toBe(true);
    expect(isValidEmail('not-an-email')).toBe(false);
    expect(isValidEmail('a@b')).toBe(false);
    expect(isValidEmail(`${'a'.repeat(MAX_RECIPIENT_LENGTH)}@example.com`)).toBe(false);
  });
});
