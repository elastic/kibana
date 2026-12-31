/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { createStubDataView } from '@kbn/data-views-plugin/common/mocks';
import type { DataViewsContract } from '@kbn/data-views-plugin/common';
import type { Datatable, DatatableColumn } from '@kbn/expressions-plugin/common';
import { FieldFormat } from '@kbn/field-formats-plugin/common';
import { fieldFormatsMock } from '@kbn/field-formats-plugin/common/mocks';
import type { AggsCommonStart } from '../search';
import { BUCKET_TYPES } from '../search/aggs/buckets/bucket_agg_types';
import { DatatableUtilitiesService } from './datatable_utilities_service';

describe('DatatableUtilitiesService', () => {
  let aggs: jest.Mocked<AggsCommonStart>;
  let dataViews: jest.Mocked<DataViewsContract>;
  let datatableUtilitiesService: DatatableUtilitiesService;

  beforeEach(() => {
    aggs = {
      createAggConfigs: jest.fn(),
      types: { get: jest.fn() },
    } as unknown as typeof aggs;
    dataViews = {
      get: jest.fn(),
    } as unknown as typeof dataViews;

    datatableUtilitiesService = new DatatableUtilitiesService(aggs, dataViews, fieldFormatsMock);
  });

  describe('clearField', () => {
    it('should delete the field reference', () => {
      const column = { meta: { field: 'foo' } } as DatatableColumn;

      datatableUtilitiesService.clearField(column);

      expect(column).not.toHaveProperty('meta.field');
    });
  });

  describe('clearFieldFormat', () => {
    it('should remove field format', () => {
      const column = { meta: { params: { id: 'number' } } } as DatatableColumn;
      datatableUtilitiesService.clearFieldFormat(column);

      expect(column).not.toHaveProperty('meta.params');
    });
  });

  describe('getDataView', () => {
    it('should return a data view instance', async () => {
      const column = { meta: { index: 'index' } } as DatatableColumn;
      const dataView = {} as ReturnType<DataViewsContract['get']>;
      dataViews.get.mockReturnValue(dataView);

      await expect(datatableUtilitiesService.getDataView(column)).resolves.toBe(dataView);
      expect(dataViews.get).toHaveBeenCalledWith('index');
    });

    it('should return undefined when there is no index metadata', async () => {
      const column = { meta: {} } as DatatableColumn;

      await expect(datatableUtilitiesService.getDataView(column)).resolves.toBeUndefined();
      expect(dataViews.get).not.toHaveBeenCalled();
    });
  });

  describe('getField', () => {
    it('should return a data view field instance', async () => {
      const column = { meta: { field: 'field', index: 'index' } } as DatatableColumn;
      const dataView = createStubDataView({ spec: {} });
      const field = {} as any;
      jest.spyOn(datatableUtilitiesService, 'getDataView').mockResolvedValue(dataView);
      jest.spyOn(dataView, 'getFieldByName').mockReturnValue(field);

      await expect(datatableUtilitiesService.getField(column)).resolves.toBe(field);
      expect(dataView.getFieldByName).toHaveBeenCalledWith('field');
    });

    it('should return undefined when there is no field metadata', async () => {
      const column = { meta: {} } as DatatableColumn;

      await expect(datatableUtilitiesService.getField(column)).resolves.toBeUndefined();
    });
  });

  describe('getFieldFormat', () => {
    it('should deserialize field format', () => {
      const column = { meta: { params: { id: 'number' } } } as DatatableColumn;
      const fieldFormat = datatableUtilitiesService.getFieldFormat(column);

      expect(fieldFormat).toBeInstanceOf(FieldFormat);
    });
  });

  describe('getInterval', () => {
    it('should return a histogram interval', () => {
      const column = {
        meta: { sourceParams: { params: { interval: '1d' } } },
      } as unknown as DatatableColumn;

      expect(datatableUtilitiesService.getInterval(column)).toBe('1d');
    });
  });

  describe('getDateHistogramMeta', () => {
    it('should return undefined when there are no source params', () => {
      const column = {
        id: 'test',
        name: 'test',
        meta: { type: 'date' },
      } satisfies DatatableColumn;

      expect(datatableUtilitiesService.getDateHistogramMeta(column)).toBeUndefined();
    });

    it('should return undefined when used_interval is not a string', () => {
      const column = {
        id: 'test',
        name: 'test',
        meta: {
          type: 'date',
          source: 'esaggs',
          sourceParams: { params: { used_interval: 20 } },
        },
      } satisfies DatatableColumn;

      expect(datatableUtilitiesService.getDateHistogramMeta(column)).toBeUndefined();
    });

    it('should return meta for an esaggs date_histogram column', () => {
      const column = {
        id: 'test',
        name: 'test',
        meta: {
          type: 'date',
          source: 'esaggs',
          sourceParams: {
            appliedTimeRange: { from: '2024-01-01', to: '2024-01-02' },
            params: {
              used_interval: '1d',
              used_time_zone: 'America/New_York',
              drop_partials: true,
            },
          },
        },
      } satisfies DatatableColumn;

      expect(datatableUtilitiesService.getDateHistogramMeta(column)).toEqual({
        interval: '1d',
        timeZone: 'America/New_York',
        timeRange: { from: '2024-01-01', to: '2024-01-02' },
        dropPartials: true,
      });
    });

    it('falls back to used_interval for an ES|QL column without bucket metadata', () => {
      const column = {
        id: 'test',
        name: 'test',
        meta: {
          type: 'date',
          sourceParams: { params: { used_interval: '30s', used_time_zone: 'UTC' } },
        },
      } satisfies DatatableColumn;

      expect(datatableUtilitiesService.getDateHistogramMeta(column)).toEqual({
        interval: '30s',
        timeZone: 'UTC',
        timeRange: undefined,
        dropPartials: undefined,
      });
    });

    it('should return undefined for an ES|QL date column when bucket metadata is not available', () => {
      const column = {
        id: 'test',
        name: 'test',
        meta: {
          type: 'date',
          esType: 'date',
          sourceParams: {
            appliedTimeRange: { from: '2024-02-01', to: '2024-02-02' },
            params: {},
            indexPattern: 'logs-*',
            sourceField: 'test',
            isSourceFieldFilterable: true,
          },
        },
      } satisfies DatatableColumn;

      expect(datatableUtilitiesService.getDateHistogramMeta(column)).toBeUndefined();
    });

    it('returns interval, timeRange, dropPartials and domain for an ES|QL bucket column', () => {
      const column = {
        id: 'test',
        name: 'test',
        meta: {
          type: 'date',
          esMeta: { bucket: { interval: 1, unit: 'day' } },
          sourceParams: {
            appliedTimeRange: { from: '2026-07-01', to: '2026-07-02' },
            params: { drop_partials: false },
            computedDomain: { min: 1000, max: 5000 },
          },
        },
      } as unknown as DatatableColumn;

      expect(datatableUtilitiesService.getDateHistogramMeta(column, { timeZone: 'UTC' })).toEqual({
        interval: '1d',
        timeZone: 'UTC',
        timeRange: { from: '2026-07-01', to: '2026-07-02' },
        dropPartials: false,
        domain: { min: 1000, max: 5000 },
      });
    });

    it('writes an ES|QL quarter bucket as three months', () => {
      const column = {
        id: 'test',
        name: 'test',
        meta: {
          type: 'date',
          esMeta: { bucket: { interval: 1, unit: 'quarter' } },
        },
      } satisfies DatatableColumn;

      expect(datatableUtilitiesService.getDateHistogramMeta(column)?.interval).toBe('3M');
      expect(datatableUtilitiesService.getNumberHistogramMeta(column)).toBeUndefined();
    });

    it('ignores a malformed computedDomain on an ES|QL column', () => {
      const column = {
        id: 'test',
        name: 'test',
        meta: {
          type: 'date',
          esMeta: { bucket: { interval: 1, unit: 'day' } },
          sourceParams: { computedDomain: { min: 1000 } },
        },
      } satisfies DatatableColumn;

      expect(datatableUtilitiesService.getDateHistogramMeta(column, { timeZone: 'UTC' })).toEqual({
        interval: '1d',
        timeZone: 'UTC',
        timeRange: undefined,
        dropPartials: undefined,
        domain: undefined,
      });
    });
  });

  describe('getColumnTimeRange', () => {
    it('should return undefined when there is no applied time range', () => {
      const column = {
        id: 'test',
        name: 'test',
        meta: { type: 'date', sourceParams: {} },
      } satisfies DatatableColumn;

      expect(datatableUtilitiesService.getColumnTimeRange(column)).toBeUndefined();
    });

    it('should return the applied time range regardless of the interval', () => {
      const column = {
        id: 'test',
        name: 'test',
        meta: {
          type: 'date',
          sourceParams: {
            appliedTimeRange: { from: '2026-01-01', to: '2026-01-02' },
            params: { used_interval: '6h' },
          },
        },
      } satisfies DatatableColumn;

      expect(datatableUtilitiesService.getColumnTimeRange(column)).toEqual({
        from: '2026-01-01',
        to: '2026-01-02',
      });
    });
  });

  describe('getNumberHistogramMeta', () => {
    it('should return nothing on column from other data source', () => {
      expect(
        datatableUtilitiesService.getNumberHistogramMeta({
          id: 'test',
          name: 'test',
          meta: {
            type: 'date',
            source: 'essql',
          },
        })
      ).toEqual(undefined);
    });

    it('should return nothing on non histogram column', () => {
      expect(
        datatableUtilitiesService.getNumberHistogramMeta({
          id: 'test',
          name: 'test',
          meta: {
            type: 'date',
            source: 'esaggs',
            sourceParams: {
              type: BUCKET_TYPES.TERMS,
            },
          },
        })
      ).toEqual(undefined);
    });

    it('should return interval on resolved auto interval', () => {
      expect(
        datatableUtilitiesService.getNumberHistogramMeta({
          id: 'test',
          name: 'test',
          meta: {
            type: 'date',
            source: 'esaggs',
            sourceParams: {
              type: BUCKET_TYPES.HISTOGRAM,
              params: {
                interval: 'auto',
                used_interval: 20,
              },
            },
          },
        })
      ).toEqual({ interval: 20 });
    });

    it('should return interval on fixed interval', () => {
      expect(
        datatableUtilitiesService.getNumberHistogramMeta({
          id: 'test',
          name: 'test',
          meta: {
            type: 'date',
            source: 'esaggs',
            sourceParams: {
              type: BUCKET_TYPES.HISTOGRAM,
              params: {
                interval: 7,
                used_interval: 7,
              },
            },
          },
        })
      ).toEqual({ interval: 7 });
    });

    it('should return `undefined` if information is not available', () => {
      expect(
        datatableUtilitiesService.getNumberHistogramMeta({
          id: 'test',
          name: 'test',
          meta: {
            type: 'date',
            source: 'esaggs',
            sourceParams: {
              type: BUCKET_TYPES.HISTOGRAM,
              params: {},
            },
          },
        })
      ).toEqual(undefined);
    });

    it('should return interval for a bucketed ES|QL column (non-esaggs source)', () => {
      expect(
        datatableUtilitiesService.getNumberHistogramMeta({
          id: 'test',
          name: 'test',
          meta: {
            type: 'number',
            sourceParams: {
              params: {
                used_interval: 50,
              },
            },
          },
        } as DatatableColumn)
      ).toEqual({ interval: 50 });
    });

    it('should return the interval and domain of an ES|QL numeric bucket', () => {
      expect(
        datatableUtilitiesService.getNumberHistogramMeta({
          id: 'test',
          name: 'test',
          meta: {
            type: 'number',
            esMeta: { bucket: { interval: 1000 } },
            sourceParams: { computedDomain: { min: 0, max: 19000 } },
          },
        })
      ).toEqual({ interval: 1000, domain: { min: 0, max: 19000 } });
    });
  });

  describe('getTotalCount', () => {
    it('should return a total hits count', () => {
      const table = {
        meta: { statistics: { totalCount: 100 } },
      } as unknown as Datatable;

      expect(datatableUtilitiesService.getTotalCount(table)).toBe(100);
    });
  });

  describe('hasPrecisionError', () => {
    test('should return true if there is a precision error in the column', () => {
      expect(
        datatableUtilitiesService.hasPrecisionError({
          meta: {
            sourceParams: {
              hasPrecisionError: true,
            },
          },
        } as unknown as DatatableColumn)
      ).toBeTruthy();
    });
    test('should return false if there is no precision error in the column', () => {
      expect(
        datatableUtilitiesService.hasPrecisionError({
          meta: {
            sourceParams: {
              hasPrecisionError: false,
            },
          },
        } as unknown as DatatableColumn)
      ).toBeFalsy();
    });
    test('should return false if precision error is not defined', () => {
      expect(
        datatableUtilitiesService.hasPrecisionError({
          meta: {
            sourceParams: {},
          },
        } as unknown as DatatableColumn)
      ).toBeFalsy();
    });
  });

  describe('setFieldFormat', () => {
    it('should set new field format', () => {
      const column = { meta: {} } as DatatableColumn;
      const fieldFormat = fieldFormatsMock.deserialize({ id: 'number' });
      datatableUtilitiesService.setFieldFormat(column, fieldFormat);

      expect(column.meta.params).toEqual(
        expect.objectContaining({
          id: expect.anything(),
          params: undefined,
        })
      );
    });
  });
});
