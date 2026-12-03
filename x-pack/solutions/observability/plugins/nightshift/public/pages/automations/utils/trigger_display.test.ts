/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getTriggerDisplay, getTriggerIcon } from './trigger_display';

describe('getTriggerDisplay', () => {
  it('maps each trigger row to its label and icon', () => {
    expect(getTriggerDisplay({ kind: 'alert' })).toEqual({
      label: 'Alert',
      icon: 'logoElastic',
    });
    const event = getTriggerDisplay({ kind: 'significant_event' });
    expect(event).toEqual({ label: 'Significant event', icon: 'logoElastic' });
    expect(getTriggerIcon(event.label)).toBe(event.icon);
    expect(getTriggerDisplay({ kind: 'schedule', schedulePreset: 'hourly' })).toEqual({
      label: 'Scheduled',
      icon: 'calendar',
    });
    expect(getTriggerDisplay({ kind: 'slack', event: 'message' })).toEqual({
      label: 'Slack',
      icon: 'logoSlack',
    });
  });
});
