/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { TrafficStats } from './traffic_stats';

describe('TrafficStats', () => {
  it('summarises what each source was answered, by signal and status', () => {
    const stats = new TrafficStats();
    stats.record('shop', 'logs', 200, 100);
    stats.record('shop', 'logs', 200, 50);
    stats.record('shop', 'logs', 401, 20, 'unauthenticated');
    stats.record('shop', 'logs', 401, 20, 'a later error');
    stats.recordUnindexable('shop', 'logs', 3);
    stats.record('shop', 'traces', 200, 400);
    stats.record('prom', 'metrics', 204, 60);
    stats.record('events', 'docs', 0, 5, 'ECONNREFUSED');
    stats.record('events', 'docs', 403, 0, 'nothing was refused');

    expect(stats.acceptedItems).toBe(610);
    expect(stats.format()).toEqual([
      'shop log records: 150 accepted (200), 40 unauthenticated (401) "unauthenticated", of which 3 bound for the failure store',
      'shop spans: 400 accepted (200)',
      'prom metric data points: 60 accepted (204)',
      'events documents: 5 no response (network) "ECONNREFUSED"',
    ]);
  });

  it('lists accepted items per case under their signal', () => {
    const stats = new TrafficStats();
    stats.record('shop', 'logs', 200, 100);
    stats.recordCases('shop', 'logs', new Map([['vip', 4]]));
    stats.recordCases(
      'shop',
      'logs',
      new Map([
        ['vip', 2],
        ['audit', 9],
      ])
    );
    stats.record('shop', 'traces', 200, 30);

    expect(stats.format()).toEqual([
      'shop log records: 100 accepted (200)',
      'shop log records by case: vip 6, audit 9',
      'shop spans: 30 accepted (200)',
    ]);
  });
});
