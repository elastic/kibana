/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { InvalidEmailReason } from '@kbn/actions-plugin/common';
import { ENVIRONMENT_NOT_DEFINED_VALUE } from '@kbn/apm-types';
import {
  MAX_RECIPIENT_LENGTH,
  MAX_SCHEDULED_REPORT_NAME_LENGTH,
} from '../../../../common/types/scheduled_reports';
import {
  describeSchedule,
  getDefaultScheduleName,
  getTimeZoneOptions,
  isValidEmail,
  resolveDefaultTimeZone,
  validateRecipientEmails,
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

  it('builds a default schedule name reflecting report type, frequency, and environment labels', () => {
    expect(getDefaultScheduleName('shop')).toBe('Weekly Scorecard: shop');
    expect(getDefaultScheduleName('shop', 'production', 'DAILY')).toBe(
      'Daily Scorecard: shop (production)'
    );
    expect(getDefaultScheduleName('shop', ENVIRONMENT_NOT_DEFINED_VALUE, 'MONTHLY')).toBe(
      'Monthly Scorecard: shop (Not defined)'
    );
    expect(getDefaultScheduleName('a'.repeat(250)).length).toBe(MAX_SCHEDULED_REPORT_NAME_LENGTH);
  });

  it('exposes Kibana canonical time zones and normalizes legacy defaults for Workflows', () => {
    const options = getTimeZoneOptions();
    expect(options).toContain('UTC');
    expect(options).toContain('Europe/Kyiv');
    expect(options).not.toContain('Europe/Kiev');
    expect(resolveDefaultTimeZone('Europe/Kiev')).toBe('Europe/Kyiv');
    expect(resolveDefaultTimeZone('America/New_York')).toBe('America/New_York');
    expect(resolveDefaultTimeZone('Mars/Olympus_Mons')).toBe('UTC');
  });

  it('validates email format and max length', () => {
    expect(isValidEmail('team@example.com')).toBe(true);
    expect(isValidEmail('not-an-email')).toBe(false);
    expect(isValidEmail('a@b')).toBe(false);
    expect(isValidEmail(`${'a'.repeat(MAX_RECIPIENT_LENGTH)}@example.com`)).toBe(false);
  });

  it('enforces route email format before delegating to Actions allowlist validation', () => {
    const validator = jest.fn((emails: string[]) =>
      emails.map((address) => {
        if (address === 'ok@elastic.co') {
          return { address, valid: true };
        }
        if (address === 'blocked@external.test') {
          return { address, valid: false, reason: InvalidEmailReason.notAllowed };
        }
        return { address, valid: false, reason: InvalidEmailReason.invalid };
      })
    );

    const tooLong = `${'a'.repeat(MAX_RECIPIENT_LENGTH)}@elastic.co`;
    expect(
      validateRecipientEmails(
        ['ok@elastic.co', 'blocked@external.test', 'team@localhost', 'bad', tooLong],
        validator
      )
    ).toEqual({
      valid: ['ok@elastic.co'],
      invalid: ['team@localhost', 'bad', tooLong],
      notAllowed: ['blocked@external.test'],
    });
    expect(validator).toHaveBeenCalledWith(['ok@elastic.co', 'blocked@external.test']);
  });
});
