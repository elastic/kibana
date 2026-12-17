/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import { render } from '@testing-library/react';
import type { RectAnnotationProps } from '@elastic/charts';
import { Endzones } from './endzones';
import { getTimeChartXDomain } from './time_chart_x_domain';

const mockShadedZones: Array<RectAnnotationProps['dataValues']> = [];

jest.mock('@elastic/charts', () => ({
  ...jest.requireActual('@elastic/charts'),
  RectAnnotation: (props: RectAnnotationProps) => {
    mockShadedZones.push(props.dataValues);
    return null;
  },
}));

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

describe('Endzones', () => {
  beforeEach(() => {
    mockShadedZones.length = 0;
  });

  const lastShadedZones = () => mockShadedZones[mockShadedZones.length - 1];

  it.each([true, false])(
    'shades partial edge buckets for hasBars=%s when range starts/ends mid-bucket',
    (hasBars) => {
      const range = { start: HOUR / 2, end: 2.5 * HOUR };
      const xDomain = getTimeChartXDomain({
        keys: [0, HOUR, 2 * HOUR],
        interval: { value: 1, unit: 'h' },
        range,
        timeZone: 'UTC',
        hasBars,
      });

      render(
        <Endzones
          isDarkMode={false}
          domainStart={range.start}
          domainEnd={range.end}
          interval={xDomain.minInterval}
          domainMin={xDomain.min}
          domainMax={xDomain.max}
          lastBucketEnd={xDomain.lastBucketEnd}
        />
      );

      expect(lastShadedZones()).toEqual([
        { coordinates: { x1: range.start } },
        { coordinates: { x0: range.end } },
      ]);
    }
  );

  it.each([true, false])(
    'shades nothing for hasBars=%s when range matches bucket edges',
    (hasBars) => {
      const range = { start: 0, end: 3 * HOUR };
      const xDomain = getTimeChartXDomain({
        keys: [0, HOUR, 2 * HOUR],
        interval: { value: 1, unit: 'h' },
        range,
        timeZone: 'UTC',
        hasBars,
      });

      render(
        <Endzones
          isDarkMode={false}
          domainStart={range.start}
          domainEnd={range.end}
          interval={xDomain.minInterval}
          domainMin={xDomain.min}
          domainMax={xDomain.max}
          lastBucketEnd={xDomain.lastBucketEnd}
        />
      );

      expect(lastShadedZones()).toEqual([]);
    }
  );

  it('shades a 31-day last month even when February sets a shorter minInterval', () => {
    const months = ['2026-01-01', '2026-02-01', '2026-03-01'].map((day) =>
      Date.parse(`${day}T00:00:00.000Z`)
    );
    const range = { start: months[0], end: Date.parse('2026-03-30T00:00:00.000Z') };
    const xDomain = getTimeChartXDomain({
      keys: months,
      interval: { value: 1, unit: 'M' },
      range,
      timeZone: 'UTC',
      hasBars: true,
    });

    render(
      <Endzones
        isDarkMode={false}
        domainStart={range.start}
        domainEnd={range.end}
        interval={xDomain.minInterval}
        domainMin={xDomain.min}
        domainMax={xDomain.max}
        lastBucketEnd={xDomain.lastBucketEnd}
      />
    );

    expect(lastShadedZones()).toEqual([{ coordinates: { x0: range.end } }]);
  });

  it('shades a 24h post-DST day even when the DST spring-forward day sets a 23h minInterval', () => {
    const days = [
      Date.parse('2026-03-08T05:00:00.000Z'), // 23h day in America/New_York
      Date.parse('2026-03-09T04:00:00.000Z'), // 24h day in America/New_York
    ];
    const range = { start: days[0], end: Date.parse('2026-03-10T03:30:00.000Z') };
    const xDomain = getTimeChartXDomain({
      keys: days,
      interval: DAY,
      range,
      timeZone: 'America/New_York',
      hasBars: true,
    });

    render(
      <Endzones
        isDarkMode={false}
        domainStart={range.start}
        domainEnd={range.end}
        interval={xDomain.minInterval}
        domainMin={xDomain.min}
        domainMax={xDomain.max}
        lastBucketEnd={xDomain.lastBucketEnd}
      />
    );

    expect(lastShadedZones()).toEqual([{ coordinates: { x0: range.end } }]);
  });

  it('uses domainMin/domainMax coordinates when isFullBin is true', () => {
    const range = { start: HOUR / 2, end: 2.5 * HOUR };
    const xDomain = getTimeChartXDomain({
      keys: [0, HOUR, 2 * HOUR],
      interval: { value: 1, unit: 'h' },
      range,
      timeZone: 'UTC',
      hasBars: true,
    });

    render(
      <Endzones
        isDarkMode={false}
        isFullBin={true}
        domainStart={range.start}
        domainEnd={range.end}
        interval={xDomain.minInterval}
        domainMin={xDomain.min}
        domainMax={xDomain.max}
        lastBucketStart={xDomain.lastBucketStart}
        lastBucketEnd={xDomain.lastBucketEnd}
      />
    );

    expect(lastShadedZones()).toEqual([
      { coordinates: { x1: xDomain.min } },
      { coordinates: { x0: xDomain.max } },
    ]);
  });

  it('starts full-bin shading at lastBucketStart when bar domainMax shifts for a longer calendar bucket', () => {
    const months = ['2026-01-01', '2026-02-01', '2026-03-01'].map((day) =>
      Date.parse(`${day}T00:00:00.000Z`)
    );
    const range = { start: months[0], end: Date.parse('2026-03-30T00:00:00.000Z') };
    const xDomain = getTimeChartXDomain({
      keys: months,
      interval: { value: 1, unit: 'M' },
      range,
      timeZone: 'UTC',
      hasBars: true,
    });

    // domainMax shifted to Mar 4 so max + 28d reaches Apr 1, while the March bucket still starts at Mar 1.
    expect(xDomain.max).toBeGreaterThan(months[2]);
    expect(xDomain.lastBucketStart).toBe(months[2]);

    render(
      <Endzones
        isDarkMode={false}
        isFullBin={true}
        domainStart={range.start}
        domainEnd={range.end}
        interval={xDomain.minInterval}
        domainMin={xDomain.min}
        domainMax={xDomain.max}
        lastBucketStart={xDomain.lastBucketStart}
        lastBucketEnd={xDomain.lastBucketEnd}
      />
    );

    expect(lastShadedZones()).toEqual([{ coordinates: { x0: months[2] } }]);
  });

  it('falls back to domainMax + interval when lastBucketEnd is omitted', () => {
    render(
      <Endzones
        isDarkMode={false}
        domainStart={0}
        domainEnd={2.5 * HOUR}
        interval={HOUR}
        domainMin={0}
        domainMax={2 * HOUR}
      />
    );

    expect(lastShadedZones()).toEqual([{ coordinates: { x0: 2.5 * HOUR } }]);
  });
});
