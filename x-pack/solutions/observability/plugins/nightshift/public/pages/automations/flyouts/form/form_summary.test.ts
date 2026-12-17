/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getFormSummary } from './form_summary';
import {
  createTriggerFormValues,
  type AutomationFormValues,
  type TriggerFormValues,
} from './automation_form_values';

const format = (value: string) => `#${value}`;

const every = (overrides: Partial<Extract<TriggerFormValues, { kind: 'every' }>>) =>
  ({ ...createTriggerFormValues('every'), ...overrides }) as TriggerFormValues;
const slack = (channels: string[]) =>
  ({ ...createTriggerFormValues('slack_message'), channels }) as TriggerFormValues;

describe('getFormSummary', () => {
  it('is empty without a trigger', () => {
    expect(getFormSummary({}, format)).toBeUndefined();
  });

  it.each<[string, Pick<AutomationFormValues, 'trigger' | 'slackAction'>, string]>([
    ['hourly', { trigger: every({ unit: 'hour' }) }, 'Runs every hour'],
    [
      'daily with a channel',
      {
        trigger: every({ unit: 'day', time: '08:30' }),
        slackAction: { target: 'channel', destination: 'oncall' },
      },
      'Runs every day at 08:30, posts to #oncall',
    ],
    [
      'an alert with a direct message',
      {
        trigger: createTriggerFormValues('alert'),
        slackAction: { target: 'self', destination: '' },
      },
      'Runs when an alert fires, posts to a direct message',
    ],
    [
      'a Slack trigger replying in the thread',
      { trigger: slack(['C1', 'C2']), slackAction: { target: 'thread', destination: '' } },
      'Runs when a Slack message arrives in #C1, #C2, posts to the message thread',
    ],
    [
      'a channel action without a destination',
      {
        trigger: createTriggerFormValues('alert'),
        slackAction: { target: 'channel', destination: '' },
      },
      'Runs when an alert fires',
    ],
  ])('summarizes %s', (_name, values, expected) => {
    expect(getFormSummary(values, format)).toBe(expected);
  });
});
