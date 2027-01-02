/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { InvestigationsHistogram } from '@kbn/agentic-investigations-plugin/common/investigations/investigation';
import {
  HEATMAP_SEVERITIES,
  HEATMAP_STEPS,
  formatBucketRange,
  getAxisLabels,
  getCellStep,
  getSeverityTotals,
} from './count_heatmap_scale';

const UTC = { timeZone: 'UTC', locale: 'en-US' };
const HOUR_MS = 60 * 60 * 1000;

const bucketsOf = (
  count: number,
  bucketMs: number,
  start = '2026-12-10T00:00:00.000Z'
): InvestigationsHistogram['buckets'] =>
  Array.from({ length: count }, (_, index) => {
    const from = new Date(start).getTime() + index * bucketMs;
    return {
      from: new Date(from).toISOString(),
      to: new Date(from + bucketMs).toISOString(),
      counts: { critical: index, high: 1, medium: 0, low: 2 },
    };
  });

describe('HEATMAP_SEVERITIES', () => {
  it('lists the rows most severe first', () => {
    expect(HEATMAP_SEVERITIES).toEqual(['critical', 'high', 'medium', 'low']);
  });
});

describe('getCellStep', () => {
  it('is -1 for no investigations, or a chart with none', () => {
    expect(getCellStep(0, 10)).toBe(-1);
    expect(getCellStep(3, 0)).toBe(-1);
  });

  it('is the darkest shade for the highest count in the chart', () => {
    expect(getCellStep(10, 10)).toBe(HEATMAP_STEPS - 1);
    expect(getCellStep(12, 10)).toBe(HEATMAP_STEPS - 1);
  });

  it('is the lightest shade for one investigation among many', () => {
    expect(getCellStep(1, 100)).toBe(0);
  });

  it('steps up with the count, in quarters of the maximum', () => {
    expect([1, 2, 3, 4, 5, 6, 7, 8].map((count) => getCellStep(count, 8))).toEqual([
      0, 0, 1, 1, 2, 2, 3, 3,
    ]);
  });

  it('uses one scale for every severity: the chart maximum, not the row maximum', () => {
    // 4 is the most the "low" row has, but the chart's maximum is 40.
    expect(getCellStep(4, 40)).toBe(0);
    expect(getCellStep(4, 4)).toBe(HEATMAP_STEPS - 1);
  });
});

describe('formatBucketRange', () => {
  it('shows the day and the time of both ends', () => {
    expect(formatBucketRange('2026-12-10T01:44:00.000Z', '2026-12-10T04:32:00.000Z', UTC)).toBe(
      'Dec 10, 01:44 – Dec 10, 04:32'
    );
  });

  it('formats in the time zone it is given', () => {
    expect(
      formatBucketRange('2026-12-10T01:44:00.000Z', '2026-12-10T04:32:00.000Z', {
        timeZone: 'Asia/Tokyo',
        locale: 'en-US',
      })
    ).toBe('Dec 10, 10:44 – Dec 10, 13:32');
  });
});

describe('getAxisLabels', () => {
  it('labels five evenly spaced dates from the start to the end of the range', () => {
    expect(getAxisLabels('2026-12-10T00:00:00.000Z', '2026-12-17T00:00:00.000Z', UTC)).toEqual([
      'Dec 10',
      'Dec 11',
      'Dec 13',
      'Dec 15',
      'Dec 17',
    ]);
  });

  it('labels times of day for a range of up to two days', () => {
    expect(getAxisLabels('2026-12-10T00:00:00.000Z', '2026-12-11T00:00:00.000Z', UTC)).toEqual([
      '00:00',
      '06:00',
      '12:00',
      '18:00',
      '00:00',
    ]);
  });

  it('labels months for a range longer than 60 days', () => {
    expect(getAxisLabels('2026-01-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z', UTC)[4]).toBe(
      'Dec 2026'
    );
  });
});

describe('getSeverityTotals', () => {
  it('adds each severity up over the buckets', () => {
    expect(getSeverityTotals(bucketsOf(4, HOUR_MS))).toEqual({
      critical: 6,
      high: 4,
      medium: 0,
      low: 8,
    });
  });
});
