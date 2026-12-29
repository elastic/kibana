/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import moment from 'moment';
import { formatRiskScoreChangeSince, getRiskLevel } from './risk_score';

describe('formatRiskScoreChangeSince', () => {
  const now = moment('2026-12-19T15:30:00').toDate();
  const toIso = (localTime: string) => moment(localTime).toISOString();

  it('shows only the time when the start is today', () => {
    expect(formatRiskScoreChangeSince(toIso('2026-12-19T13:30:00'), now)).toBe('13:30');
  });

  it('shows month and day when the start is earlier this year', () => {
    expect(formatRiskScoreChangeSince(toIso('2026-11-19T15:30:00'), now)).toBe('Nov 19');
  });

  it('shows the full date when the start is in a previous year', () => {
    expect(formatRiskScoreChangeSince(toIso('2025-12-19T15:30:00'), now)).toBe('Dec 19, 2025');
  });

  it('returns undefined for an invalid start', () => {
    expect(formatRiskScoreChangeSince('not-a-date', now)).toBeUndefined();
  });
});

describe('getRiskLevel', () => {
  it.each([
    [0, 'Unknown'],
    [19.99, 'Unknown'],
    [20, 'Low'],
    [39.99, 'Low'],
    [40, 'Moderate'],
    [69.99, 'Moderate'],
    [70, 'High'],
    [89.99, 'High'],
    [90, 'Critical'],
    [100, 'Critical'],
  ])('maps %p to %p', (score, level) => {
    expect(getRiskLevel(score)).toBe(level);
  });
});
