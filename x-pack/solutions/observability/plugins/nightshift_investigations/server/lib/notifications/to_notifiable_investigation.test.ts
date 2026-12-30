/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SIGNIFICANT_EVENTS_ALERT_SOURCE } from '@kbn/significant-events-schema';
import { triggerOf } from './to_notifiable_investigation';

describe('triggerOf', () => {
  const at = '2026-12-15T01:40:00Z';

  it('names the first subject as the flyout does, reading a significant event out of its alert', () => {
    expect(
      triggerOf([
        {
          type: 'alert',
          id: 'alert-1',
          created_at: at,
          snapshot: { source: SIGNIFICANT_EVENTS_ALERT_SOURCE, rule_name: 'Web frontend latency' },
          via: { label: 'Prod alerts' },
        },
        { type: 'manual', id: 'q-1', summary: 'Why?', created_at: at },
      ])
    ).toEqual({ type: 'significant_event', title: 'Web frontend latency', automated: true });
    expect(triggerOf([{ type: 'manual', id: 'q-1', created_at: at }])).toEqual({ type: 'manual' });
    expect(triggerOf([])).toBeUndefined();
  });

  it('does not name a Slack thread by its question or channel', () => {
    expect(
      triggerOf([
        {
          type: 'slack_thread',
          id: 'slack:T1:C1:1.2',
          summary: 'Did the acquisition break checkout?',
          created_at: at,
          slack: { channel: 'private-incident', thread_ts: '1.2' },
        },
      ])
    ).toEqual({ type: 'slack_thread' });
  });
});
