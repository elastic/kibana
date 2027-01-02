/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { DatatableUtilitiesService } from '@kbn/data-plugin/common';
import { createDatatableUtilitiesMock } from '@kbn/data-plugin/common/mocks';
import type { AxisExtentConfigResult, CommonXYDataLayerConfig } from '../../common';
import { sampleLayer } from '../../common/test_utils';
import { getXDomain } from './x_domain';

interface DateHistogramMeta {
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
      const withBars = getXDomain(
        datatableUtilities,
        [createLayer([2000, 9500])],
        1000,
        true,
        false,
        true,
        'UTC'
      );
      const withoutBars = getXDomain(
        datatableUtilities,
        [createLayer([2000, 9500])],
        1000,
        true,
        false,
        false,
        'UTC'
      );

      expect(withBars.extendedDomain).toHaveProperty('max', 9500);
      expect(withoutBars.extendedDomain).toHaveProperty('max', 10500);
    });

    it('extends the precomputed max by one interval when there are no bars', () => {
      const { extendedDomain } = getXDomain(
        datatableUtilities,
        [createLayer([2000, 5000], { min: 500, max: 8500 })],
        1000,
        true,
        false,
        false,
        'UTC'
      );

      expect(extendedDomain).toEqual({ min: 500, max: 9500, minInterval: 1000 });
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

    it('adjusts the interval from the data for calendar units', () => {
      const DAY = 24 * 60 * 60 * 1000;
      const months = ['2026-01-01', '2026-02-01', '2026-03-01'].map((day) =>
        Date.parse(`${day}T00:00:00.000Z`)
      );
      const monthlyUtilities = createDatatableUtilities({
        timeRange: { from: '2026-01-01T00:00:00.000Z', to: '2026-03-30T00:00:00.000Z' },
        dropPartials: false,
      });

      const { extendedDomain } = getXDomain(
        monthlyUtilities,
        [createLayer(months)],
        30 * DAY,
        true,
        false,
        true,
        'UTC'
      );

      // The shortest bucket in the data (February) wins over the nominal 30 days.
      expect(extendedDomain).toEqual({ min: months[0], max: months[2], minInterval: 28 * DAY });
    });
  });

  describe('numeric histograms', () => {
    const getNumericDomain = (
      values: Array<number | null>,
      {
        hasBars = true,
        extent = { type: 'axisExtentConfig', mode: 'dataBounds' },
      }: { hasBars?: boolean; extent?: AxisExtentConfigResult } = {}
    ) => {
      const layer: CommonXYDataLayerConfig = {
        ...sampleLayer,
        xAccessor: 'x',
        table: {
          type: 'datatable',
          columns: [
            {
              id: 'x',
              name: 'x',
              meta: {
                type: 'number',
                esMeta: { bucket: { interval: 1000 } },
                sourceParams: { computedDomain: { min: 5000, max: 19000 } },
              },
            },
          ],
          rows: values.map((value) => ({ x: value })),
        },
      };

      return getXDomain(
        createDatatableUtilitiesMock(),
        [layer],
        1000,
        false,
        true,
        hasBars,
        'UTC',
        extent
      ).extendedDomain;
    };

    it.each([
      { hasBars: true, max: 19000 },
      { hasBars: false, max: 20000 },
    ])('uses the computed domain (hasBars: $hasBars)', ({ hasBars, max }) => {
      expect(getNumericDomain([6000, 9000], { hasBars })).toEqual({
        min: 5000,
        max,
        minInterval: 1000,
      });
    });

    it('keeps data outside of the domain visible, ignoring null values', () => {
      expect(getNumericDomain([null, 25000])).toEqual({
        min: 5000,
        max: 25000,
        minInterval: 1000,
      });
    });

    it('prefers the custom extent, per side', () => {
      const extent = { type: 'axisExtentConfig', mode: 'custom', upperBound: 10000 } as const;

      expect(getNumericDomain([6000, 9000], { extent })).toEqual({
        min: 5000,
        max: 10000,
        minInterval: 1000,
      });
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
