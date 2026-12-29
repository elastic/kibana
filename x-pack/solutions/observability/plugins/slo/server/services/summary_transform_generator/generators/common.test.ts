/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createSLO } from '../../fixtures/slo';
import {
  monthlyCalendarAligned,
  sevenDaysRolling,
  weeklyCalendarAligned,
} from '../../fixtures/time_window';
import { getSummaryRangeLowerBound } from './common';

describe('getSummaryRangeLowerBound', () => {
  it('returns the start of the week for a weekly calendar aligned SLO', () => {
    const slo = createSLO({ timeWindow: weeklyCalendarAligned() });

    expect(getSummaryRangeLowerBound(slo)).toBe('now/w');
  });

  it('returns the start of the month for a monthly calendar aligned SLO', () => {
    const slo = createSLO({ timeWindow: monthlyCalendarAligned() });

    expect(getSummaryRangeLowerBound(slo)).toBe('now/M');
  });

  it('returns the time window duration for a rolling SLO', () => {
    const slo = createSLO({ timeWindow: sevenDaysRolling() });

    expect(getSummaryRangeLowerBound(slo)).toBe('now-7d/m');
  });
});
