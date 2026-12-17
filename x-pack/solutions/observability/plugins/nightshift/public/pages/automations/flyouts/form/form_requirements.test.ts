/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getFormRequirements } from './form_requirements';
import { createTriggerFormValues, type AutomationFormValues } from './automation_form_values';

describe('getFormRequirements', () => {
  it.each<[string, Pick<AutomationFormValues, 'trigger' | 'slackAction'>, string[]]>([
    ['no trigger or action', {}, []],
    ['a schedule trigger', { trigger: createTriggerFormValues('every') }, []],
    ['an alert trigger', { trigger: createTriggerFormValues('alert') }, []],
    ['a Slack trigger', { trigger: createTriggerFormValues('slack_message') }, ['slack']],
    [
      'a Slack action',
      {
        trigger: createTriggerFormValues('every'),
        slackAction: { target: 'self', destination: '' },
      },
      ['slack'],
    ],
  ])('derives requirements for %s', (_name, values, expected) => {
    expect(getFormRequirements(values)).toEqual(expected);
  });
});
