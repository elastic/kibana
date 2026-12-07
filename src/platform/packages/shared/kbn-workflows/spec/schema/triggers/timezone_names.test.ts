/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { ScheduledTriggerSchema } from './scheduled_trigger_schema';
import { isTimezoneName, resolveScheduleTimezone } from './timezone_names';

describe('isTimezoneName', () => {
  it.each(['UTC', 'Europe/Rome', 'America/Los_Angeles'])('accepts %s', (name) => {
    expect(isTimezoneName(name)).toBe(true);
  });

  it.each(['not-a-zone', '', 'europe/rome', undefined, null, 42])('rejects %p', (value) => {
    expect(isTimezoneName(value)).toBe(false);
  });
});

describe('resolveScheduleTimezone', () => {
  it.each([
    { tzid: 'Europe/Rome', workflowTimezone: 'America/Los_Angeles', expected: 'Europe/Rome' },
    { tzid: 'UTC', workflowTimezone: 'America/Los_Angeles', expected: 'UTC' },
    { tzid: undefined, workflowTimezone: 'America/Los_Angeles', expected: 'America/Los_Angeles' },
    { tzid: undefined, workflowTimezone: 'not-a-zone', expected: 'UTC' },
    { tzid: undefined, workflowTimezone: undefined, expected: 'UTC' },
  ])('tzid $tzid, workflow zone $workflowTimezone -> $expected', ({ expected, ...args }) => {
    expect(resolveScheduleTimezone(args.tzid, args.workflowTimezone)).toBe(expected);
  });
});

describe('ScheduledTriggerSchema tzid', () => {
  const parse = (rrule: Record<string, unknown>) =>
    ScheduledTriggerSchema.parse({
      type: 'scheduled',
      with: { rrule: { freq: 'DAILY', interval: 1, ...rrule } },
    });

  it('leaves tzid unset so the workflow zone can apply', () => {
    expect(parse({}).with).toEqual({ rrule: { freq: 'DAILY', interval: 1 } });
  });

  it('keeps an explicit tzid', () => {
    expect(parse({ tzid: 'Europe/Rome' }).with).toEqual({
      rrule: { freq: 'DAILY', interval: 1, tzid: 'Europe/Rome' },
    });
  });
});
