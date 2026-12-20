/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import moment from 'moment';
import { formatRiskScoreChangeSince } from './risk_score';

describe('formatRiskScoreChangeSince', () => {
  const now = moment('2026-12-19T15:30:00').toDate();

  it('shows only the time when the start is today', () => {
    expect(formatRiskScoreChangeSince('now-2h', now)).toBe('13:30');
  });

  it('shows month and day when the start is earlier this year', () => {
    expect(formatRiskScoreChangeSince('now-30d', now)).toBe('Nov 19');
  });

  it('shows the full date when the start is in a previous year', () => {
    expect(formatRiskScoreChangeSince('now-1y', now)).toBe('Dec 19, 2025');
  });

  it('formats an absolute ISO start', () => {
    expect(formatRiskScoreChangeSince(moment('2026-12-01T08:00:00').toISOString(), now)).toBe(
      'Dec 1'
    );
  });

  it('returns undefined for an invalid start', () => {
    expect(formatRiskScoreChangeSince('not-a-date', now)).toBeUndefined();
  });
});
