/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SessionListKpis } from '../../common/sessions';
import { countOfTile, tileChange } from './sessions_kpi_changes';

const kpis = (overrides: Partial<SessionListKpis> = {}): SessionListKpis => ({
  totalSessions: 100,
  sessionsWithJsErrors: 20,
  sessionsWithFailedRequests: 10,
  sessionsWithFrustration: 25,
  previous: {
    totalSessions: 80,
    sessionsWithJsErrors: 8,
    sessionsWithFailedRequests: 8,
    sessionsWithFrustration: 20,
  },
  ...overrides,
});

describe('countOfTile', () => {
  it('reads the count of each tile', () => {
    expect(countOfTile(kpis(), 'total')).toBe(100);
    expect(countOfTile(kpis(), 'jsErrors')).toBe(20);
    expect(countOfTile(kpis(), 'failedRequests')).toBe(10);
    expect(countOfTile(kpis(), 'frustration')).toBe(25);
  });
});

describe('tileChange', () => {
  it('gives the change of the sessions in percent of the previous ones', () => {
    expect(tileChange(kpis(), 'total')).toEqual({ unit: 'percent', amount: 0.25, direction: 1 });
  });

  it('gives the change of an issue in points of the share of sessions', () => {
    // 20% against 10%.
    expect(tileChange(kpis(), 'jsErrors')).toEqual({ unit: 'points', amount: 10, direction: 1 });
    // 10% against 10%.
    expect(tileChange(kpis(), 'failedRequests')).toEqual({
      unit: 'points',
      amount: 0,
      direction: 0,
    });
    // 25% against 25%.
    expect(tileChange(kpis(), 'frustration')?.direction).toBe(0);
  });

  it('reads a drop as a negative change', () => {
    const change = tileChange(kpis({ sessionsWithJsErrors: 2, totalSessions: 100 }), 'jsErrors');
    expect(change).toEqual({ unit: 'points', amount: -8, direction: -1 });
  });

  it.each([
    [10_040, 1],
    [9_960, -1],
    [10_004, 0],
    [9_996, 0],
  ])('matches the displayed tenth of a percent for %i vs 10,000', (totalSessions, direction) => {
    const previous = kpis({ totalSessions: 10_000 });
    expect(tileChange(kpis({ totalSessions, previous }), 'total')?.direction).toBe(direction);
  });

  it('has no change without a previous period, or sessions to compare to', () => {
    expect(tileChange(undefined, 'total')).toBeNull();
    expect(tileChange(kpis({ previous: null }), 'total')).toBeNull();
    expect(
      tileChange(kpis({ previous: { ...kpis().previous!, totalSessions: 0 } }), 'total')
    ).toBeNull();
    expect(tileChange(kpis({ totalSessions: 0 }), 'jsErrors')).toBeNull();
  });
});
