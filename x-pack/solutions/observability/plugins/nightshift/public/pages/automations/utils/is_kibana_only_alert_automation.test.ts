/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Automation } from '../../../data/automations/use_automations';
import { isKibanaOnlyAlertAutomation } from './is_kibana_only_alert_automation';

const alertRow: Automation['trigger']['rows'][number] = { kind: 'alert' };
const scheduleRow: Automation['trigger']['rows'][number] = {
  kind: 'schedule',
  schedulePreset: 'daily',
  time: '07:00',
  timezone: 'UTC',
};
const slackCompletion = { action: 'post_to_slack' as const, destination: 'C012ABCDEF' };

describe('isKibanaOnlyAlertAutomation', () => {
  it.each([
    ['an alert trigger without completions', [alertRow], [], true],
    ['an alert trigger that posts to Slack', [alertRow], [slackCompletion], false],
    ['a schedule trigger without completions', [scheduleRow], [], false],
  ])('is %s: %s', (_name, rows, completions, expected) => {
    expect(isKibanaOnlyAlertAutomation({ trigger: { rows }, completions })).toBe(expected);
  });
});
