/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { InvestigationsHistogram } from '@kbn/agentic-investigations-plugin/common/investigations/investigation';
import {
  HEATMAP_SEVERITIES,
  MIN_INTENSITY,
  formatBucketRange,
  getAxisTicks,
  getCellColor,
  getCellIntensity,
  getLegendColors,
  getSeverityTotals,
} from './count_heatmap_scale';

const WHITE = '#ffffff';
const RED = '#c61e25';
const BLUE = '#37b8dc';
const EMPTY = '#f6f9fc';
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

describe('getCellIntensity', () => {
  it('is zero for no investigations, or a chart with none', () => {
    expect(getCellIntensity(0, 10)).toBe(0);
    expect(getCellIntensity(3, 0)).toBe(0);
  });

  it('is one for the highest count in the chart', () => {
    expect(getCellIntensity(10, 10)).toBe(1);
    expect(getCellIntensity(12, 10)).toBe(1);
  });

  it('grows with the count, starting above the empty cell', () => {
    const one = getCellIntensity(1, 100);
    const half = getCellIntensity(50, 100);

    expect(one).toBeGreaterThan(MIN_INTENSITY);
    expect(half).toBeGreaterThan(one);
    expect(half).toBeLessThan(1);
    expect(half).toBeCloseTo(MIN_INTENSITY + (1 - MIN_INTENSITY) / 2);
  });
});

describe('getCellColor', () => {
  const colorOf = (count: number, max: number, severityColor: string = RED) =>
    getCellColor({ count, max, severityColor, backgroundColor: WHITE, emptyColor: EMPTY });

  it('is the neutral empty color for no investigations', () => {
    expect(colorOf(0, 10)).toBe(EMPTY);
    expect(colorOf(0, 10, BLUE)).toBe(EMPTY);
  });

  it('is the severity color at the highest count in the chart', () => {
    expect(colorOf(10, 10)).toBe(RED);
    expect(colorOf(10, 10, BLUE)).toBe(BLUE);
  });

  it('sits between the background and the severity color for a count in between', () => {
    const color = colorOf(5, 10);

    expect(color).not.toBe(WHITE);
    expect(color).not.toBe(RED);
    expect(color).toMatch(/^#[0-9a-f]{6}$/);
  });

  it('uses one scale for every severity: the chart maximum, not the row maximum', () => {
    // 4 is the most the "low" row has, but the chart's maximum is 40.
    expect(colorOf(4, 40, BLUE)).not.toBe(BLUE);
    expect(colorOf(4, 40, BLUE)).not.toBe(colorOf(40, 40, BLUE));
    expect(getCellIntensity(4, 40)).toBeLessThan(getCellIntensity(4, 4));
  });

  it('starts the ramp from the background it is given, for dark mode', () => {
    const onDark = getCellColor({
      count: 1,
      max: 10,
      severityColor: RED,
      backgroundColor: '#0b1628',
      emptyColor: EMPTY,
    });

    expect(onDark).not.toBe(colorOf(1, 10));
  });
});

describe('getLegendColors', () => {
  it('steps from light to the full color', () => {
    const colors = getLegendColors(WHITE, RED);

    expect(colors).toHaveLength(4);
    expect(colors[3]).toBe(RED);
    expect(new Set(colors).size).toBe(4);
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

describe('getAxisTicks', () => {
  it('has no ticks without buckets', () => {
    expect(getAxisTicks([], UTC)).toEqual([]);
  });

  it('labels a range of up to two days with the time of day', () => {
    expect(getAxisTicks(bucketsOf(24, HOUR_MS), UTC)).toEqual([
      { index: 0, label: '00:00' },
      { index: 4, label: '04:00' },
      { index: 8, label: '08:00' },
      { index: 12, label: '12:00' },
      { index: 16, label: '16:00' },
      { index: 20, label: '20:00' },
    ]);
  });

  it('labels a longer range with the date', () => {
    const ticks = getAxisTicks(bucketsOf(48, 3.5 * HOUR_MS), UTC);

    expect(ticks.map(({ index }) => index)).toEqual([0, 8, 16, 24, 32, 40]);
    expect(ticks.map(({ label }) => label)).toEqual([
      'Dec 10',
      'Dec 11',
      'Dec 12',
      'Dec 13',
      'Dec 14',
      'Dec 15',
    ]);
  });

  it('gives every bucket a tick when there are few', () => {
    expect(getAxisTicks(bucketsOf(3, HOUR_MS), UTC).map(({ index }) => index)).toEqual([0, 1, 2]);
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
