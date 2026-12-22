/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { DatatableUtilitiesService } from '@kbn/data-plugin/common';
import type { CommonXYDataLayerConfig } from '../../common';
import { getXDomain } from './x_domain';

interface DateHistogramMeta {
  interval?: string;
  timeRange?: { from: string; to: string };
  dropPartials?: boolean;
}

// Mirrors the real DatatableUtilitiesService, which reads the precomputed extent from
// sourceParams.computedDomain and surfaces it as meta.domain.
const createDatatableUtilities = (meta?: DateHistogramMeta): DatatableUtilitiesService =>
  ({
    getDateHistogramMeta: jest.fn(
      (column?: { meta?: { sourceParams?: { computedDomain?: { min: number; max: number } } } }) =>
        meta && { ...meta, domain: column?.meta?.sourceParams?.computedDomain }
    ),
    getColumnTimeRange: jest.fn().mockReturnValue(meta?.timeRange),
  }) as unknown as DatatableUtilitiesService;

const createLayer = (
  values: number[],
  computedDomain?: { min: number; max: number }
): CommonXYDataLayerConfig =>
  ({
    xAccessor: 'x',
    table: {
      columns: [
        {
          id: 'x',
          name: 'x',
          meta: {
            type: 'date',
            field: '@timestamp',
            ...(computedDomain ? { sourceParams: { computedDomain } } : {}),
          },
        },
      ],
      rows: values.map((value) => ({ x: value })),
    },
  }) as unknown as CommonXYDataLayerConfig;

// [1970-01-01T00:00:00.000Z, 1970-01-01T00:00:10.000Z], so timestamps map to 0..10000ms.
const TIME_RANGE = {
  from: '1970-01-01T00:00:00.000Z',
  to: '1970-01-01T00:00:10.000Z',
};

const datatableUtilities = createDatatableUtilities({ timeRange: TIME_RANGE, dropPartials: false });

describe('getXDomain', () => {
  describe('extent (min/max)', () => {
    it('derives the extent from the row values and the applied time range', () => {
      const { baseDomain, extendedDomain } = getXDomain(
        datatableUtilities,
        [createLayer([2000, 5000])],
        1000,
        true,
        false,
        true,
        'UTC'
      );

      expect(baseDomain).toEqual({ min: 0, max: 10000, minInterval: 1000 });
      expect(extendedDomain).toEqual({ min: 0, max: 9000, minInterval: 1000 });
    });

    it('uses the precomputed extent from the column meta when present', () => {
      const { extendedDomain } = getXDomain(
        datatableUtilities,
        [createLayer([2000, 5000], { min: 500, max: 8500 })],
        1000,
        true,
        false,
        true,
        'UTC'
      );

      expect(extendedDomain).toEqual({ min: 500, max: 8500, minInterval: 1000 });
    });

    it('extends the max by one interval when there are no bars', () => {
      const { extendedDomain } = getXDomain(
        datatableUtilities,
        [createLayer([2000, 5000])],
        1000,
        true,
        false,
        false,
        'UTC'
      );

      expect(extendedDomain).toEqual({ min: 0, max: 10000, minInterval: 1000 });
    });

    it('keeps the last row value as the max when it is past the end of the range', () => {
      const shortRangeUtilities = createDatatableUtilities({
        timeRange: { from: '1970-01-01T00:00:00.000Z', to: '1970-01-01T00:00:08.500Z' },
        dropPartials: false,
      });
      const [withBars, withoutBars] = [true, false].map((hasBars) =>
        getXDomain(
          shortRangeUtilities,
          [createLayer([2000, 9000])],
          1000,
          true,
          false,
          hasBars,
          'UTC'
        )
      );

      expect(withBars.extendedDomain).toHaveProperty('max', 9000);
      expect(withoutBars.extendedDomain).toHaveProperty('max', 10000);
    });

    it('extends the precomputed max by one interval when there are no bars', () => {
      const { extendedDomain } = getXDomain(
        datatableUtilities,
        [createLayer([2000, 5000], { min: 1000, max: 8000 })],
        1000,
        true,
        false,
        false,
        'UTC'
      );

      expect(extendedDomain).toEqual({ min: 1000, max: 9000, minInterval: 1000 });
    });

    it('merges precomputed extents across layers', () => {
      const { extendedDomain } = getXDomain(
        datatableUtilities,
        [
          createLayer([2000, 5000], { min: 1000, max: 7000 }),
          createLayer([3000, 9000], { min: 500, max: 9000 }),
        ],
        1000,
        true,
        false,
        true,
        'UTC'
      );

      expect(extendedDomain).toEqual({ min: 500, max: 9000, minInterval: 1000 });
    });
  });

  describe('minInterval', () => {
    it('passes the interval through unchanged for fixed-width units', () => {
      const { extendedDomain } = getXDomain(
        datatableUtilities,
        [createLayer([2000, 5000])],
        1000,
        true,
        false,
        true,
        'UTC'
      );

      expect(extendedDomain).toHaveProperty('minInterval', 1000);
    });

    it('adjusts the interval and lastBucketEnd for calendar units', () => {
      const months = ['2026-01-01', '2026-02-01', '2026-03-01'].map((day) =>
        Date.parse(`${day}T00:00:00.000Z`)
      );
      const monthlyUtilities = createDatatableUtilities({
        interval: '1M',
        timeRange: { from: '2026-01-01T00:00:00.000Z', to: '2026-03-30T00:00:00.000Z' },
        dropPartials: false,
      });
      const DAY = 24 * 60 * 60 * 1000;

      const { extendedDomain, lastBucketStart, lastBucketEnd } = getXDomain(
        monthlyUtilities,
        [createLayer(months)],
        30 * DAY,
        true,
        false,
        true,
        'UTC'
      );

      expect(extendedDomain).toEqual({
        min: months[0],
        max: Date.parse('2026-04-01T00:00:00.000Z') - 28 * DAY,
        minInterval: 28 * DAY,
      });
      expect(lastBucketStart).toBe(months[2]);
      expect(lastBucketEnd).toBe(Date.parse('2026-04-01T00:00:00.000Z'));
    });
  });

  it('returns the base domain when no interval is available', () => {
    const { baseDomain, extendedDomain } = getXDomain(
      datatableUtilities,
      [createLayer([2000, 5000])],
      undefined,
      true,
      false,
      true,
      'UTC'
    );

    expect(baseDomain).toHaveProperty('minInterval', undefined);
    expect(extendedDomain).toBe(baseDomain);
  });
});
