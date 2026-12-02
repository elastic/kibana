/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SLO_RESOURCES_VERSION_MAJOR } from '../../../../common/constants';
import { DATED_SLI_INDICES_BY_MAJOR_VERSION, planSliRetention } from './plan_sli_retention';

// Cutoff with a 180-day period: 2026-06-05T00:00:00.000Z
const now = new Date('2026-12-02T00:00:00.000Z');
const periodDays = 180;

const plan = (indices: string[]) => planSliRetention({ indices, now, periodDays });

describe('DATED_SLI_INDICES_BY_MAJOR_VERSION', () => {
  it('covers the current resources major version', () => {
    expect(DATED_SLI_INDICES_BY_MAJOR_VERSION.has(SLO_RESOURCES_VERSION_MAJOR)).toBe(true);
  });
});

describe('planSliRetention', () => {
  it('selects a dated index whose week ends before the cutoff', () => {
    expect(plan(['.slo-observability.sli-v3.6.2026-05-28'])).toEqual([
      '.slo-observability.sli-v3.6.2026-05-28',
    ]);
  });

  it('keeps a dated index whose week may still hold data within the retention period', () => {
    expect(plan(['.slo-observability.sli-v3.6.2026-05-30'])).toEqual([]);
  });

  it('keeps a dated index whose period ends exactly at the cutoff', () => {
    expect(plan(['.slo-observability.sli-v3.6.2026-05-29'])).toEqual([]);
  });

  it('treats a day-01 index as holding the whole month', () => {
    expect(
      plan(['.slo-observability.sli-v3.6.2026-05-01', '.slo-observability.sli-v3.6.2026-06-01'])
    ).toEqual(['.slo-observability.sli-v3.6.2026-05-01']);
  });

  it('keeps a day-01 index whose month ends after the cutoff', () => {
    const lateCutoff = planSliRetention({
      indices: ['.slo-observability.sli-v3.6.2026-05-01'],
      now: new Date('2026-11-27T00:00:00.000Z'),
      periodDays,
    });

    expect(lateCutoff).toEqual([]);
  });

  it('rolls a December day-01 index over to the next year', () => {
    expect(
      planSliRetention({
        indices: ['.slo-observability.sli-v3.6.2025-12-01'],
        now: new Date('2026-06-30T00:00:00.000Z'),
        periodDays,
      })
    ).toEqual([]);
    expect(
      planSliRetention({
        indices: ['.slo-observability.sli-v3.6.2025-12-01'],
        now: new Date('2026-07-01T00:00:00.000Z'),
        periodDays,
      })
    ).toEqual(['.slo-observability.sli-v3.6.2025-12-01']);
  });

  it('selects the dated indices of every v3 resources version', () => {
    expect(
      plan([
        '.slo-observability.sli-v3.2024-01-10',
        '.slo-observability.sli-v3.5.2024-01-10',
        '.slo-observability.sli-v3.6.2024-01-10',
      ])
    ).toEqual([
      '.slo-observability.sli-v3.2024-01-10',
      '.slo-observability.sli-v3.5.2024-01-10',
      '.slo-observability.sli-v3.6.2024-01-10',
    ]);
  });

  it('never selects base, other major version, summary or malformed indices', () => {
    expect(
      plan([
        '.slo-observability.sli-v3.6',
        '.slo-observability.sli-v3',
        '.slo-observability.sli-v2.2024-01-10',
        '.slo-observability.sli-v30.2024-01-10',
        '.slo-observability.summary-v3.6.2024-01-10',
        '.slo-observability.summary-v3.6.temp',
        '.slo-observability.sli-v3.6.2024-02-30',
        '.slo-observability.sli-v3.6.2024-13-01',
        '.slo-observability.sli-v3.6.2024-01-10-restored',
      ])
    ).toEqual([]);
  });
});
