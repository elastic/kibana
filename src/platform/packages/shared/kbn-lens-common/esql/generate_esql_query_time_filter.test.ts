/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { IndexPattern } from '../types';
import type { FormBasedLayer, GenericIndexPatternColumn } from '../datasources/types';
import { generateEsqlQuery } from './generate_esql_query';
import { mockDateRange, mockIndexPattern, mockLayer } from './__mocks__/esql_query_mocks';
import { defaultUiSettingsGet } from './__mocks__/ui_settings';

const mockUiSettings = { get: defaultUiSettingsGet } as unknown as Parameters<
  typeof generateEsqlQuery
>[3];

const countColumn = {
  operationType: 'count',
  sourceField: '___records___',
  isBucketed: false,
  label: 'Count',
  dataType: 'number',
} as unknown as GenericIndexPatternColumn;

const createIndexPattern = (timeFieldName: string) =>
  ({ ...mockIndexPattern, timeFieldName }) as unknown as IndexPattern;

describe('generateEsqlQuery time range WHERE clause', () => {
  it('omits the time range WHERE when the time field is @timestamp', () => {
    const result = generateEsqlQuery(
      [['col1', countColumn]],
      mockLayer as unknown as FormBasedLayer,
      createIndexPattern('@timestamp'),
      mockUiSettings,
      mockDateRange,
      new Date('2021-01-02T00:00:00.000Z')
    );

    expect(result).toMatchObject({ success: true });
    expect(result.success && result.esql).not.toContain('_tstart');
  });

  it('keeps the time range WHERE for other time fields', () => {
    const result = generateEsqlQuery(
      [['col1', countColumn]],
      mockLayer as unknown as FormBasedLayer,
      createIndexPattern('order_date'),
      mockUiSettings,
      mockDateRange,
      new Date('2021-01-02T00:00:00.000Z')
    );

    expect(result).toMatchObject({ success: true });
    expect(result.success && result.esql).toContain('WHERE order_date >= ?_tstart');
  });

  it('groups a @timestamp date histogram with TBUCKET and no time range params', () => {
    const dateHistogramColumn = {
      operationType: 'date_histogram',
      sourceField: '@timestamp',
      isBucketed: true,
      label: '@timestamp',
      dataType: 'date',
      params: { interval: 'auto' },
    } as unknown as GenericIndexPatternColumn;

    const result = generateEsqlQuery(
      [
        ['col1', dateHistogramColumn],
        ['col2', countColumn],
      ],
      mockLayer as unknown as FormBasedLayer,
      createIndexPattern('@timestamp'),
      mockUiSettings,
      mockDateRange,
      new Date('2021-01-02T00:00:00.000Z')
    );

    expect(result).toMatchObject({ success: true });
    expect(result.success && result.esql).toBe(
      'FROM myIndexPattern | STATS COUNT(___records___) BY TBUCKET(100)'
    );
  });

  it('keeps the time range WHERE when a time-bound date histogram uses a secondary date field', () => {
    const dateHistogramColumn = {
      operationType: 'date_histogram',
      sourceField: 'event.created',
      isBucketed: true,
      label: 'event.created',
      dataType: 'date',
      params: { interval: 'auto' },
    } as unknown as GenericIndexPatternColumn;

    const result = generateEsqlQuery(
      [
        ['col1', dateHistogramColumn],
        ['col2', countColumn],
      ],
      mockLayer as unknown as FormBasedLayer,
      createIndexPattern('@timestamp'),
      mockUiSettings,
      mockDateRange,
      new Date('2021-01-02T00:00:00.000Z')
    );

    expect(result).toMatchObject({ success: true });
    expect(result.success && result.esql).toContain('WHERE @timestamp >= ?_tstart');
  });

  it('is not convertible with include empty rows when the time range is unknown', () => {
    const dateHistogramColumn = {
      operationType: 'date_histogram',
      sourceField: 'order_date',
      isBucketed: true,
      label: 'order_date',
      dataType: 'date',
      params: { interval: 'auto', includeEmptyRows: true },
    } as unknown as GenericIndexPatternColumn;

    const result = generateEsqlQuery(
      [
        ['col1', dateHistogramColumn],
        ['col2', countColumn],
      ],
      mockLayer as unknown as FormBasedLayer,
      createIndexPattern('order_date'),
      mockUiSettings,
      { fromDate: undefined, toDate: undefined } as unknown as typeof mockDateRange,
      new Date('2021-01-02T00:00:00.000Z')
    );

    expect(result).toMatchObject({ success: false, reason: 'include_empty_rows_not_supported' });
  });

  it('keeps the TBUCKET output apart from a data view field named like its alias', () => {
    const termsColumn = {
      operationType: 'terms',
      sourceField: 'time_bucket',
      isBucketed: true,
      label: 'time_bucket',
      dataType: 'string',
      params: { size: 3, orderBy: { type: 'alphabetical' }, orderDirection: 'asc' },
    } as unknown as GenericIndexPatternColumn;
    const dateHistogramColumn = {
      operationType: 'date_histogram',
      sourceField: '@timestamp',
      isBucketed: true,
      label: '@timestamp',
      dataType: 'date',
      params: { interval: 'auto', includeEmptyRows: true },
    } as unknown as GenericIndexPatternColumn;

    const result = generateEsqlQuery(
      [
        ['col1', termsColumn],
        ['col2', dateHistogramColumn],
        ['col3', countColumn],
      ],
      mockLayer as unknown as FormBasedLayer,
      createIndexPattern('@timestamp'),
      mockUiSettings,
      mockDateRange,
      new Date('2021-01-02T00:00:00.000Z')
    );

    expect(result).toMatchObject({ success: true });
    expect(result.success && result.esql).toContain('time_bucket_col2 = TBUCKET(');
  });
});
