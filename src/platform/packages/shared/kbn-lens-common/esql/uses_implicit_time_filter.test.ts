/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { GenericIndexPatternColumn } from '../datasources/types';
import { usesImplicitTimeFilter } from './uses_implicit_time_filter';

const dateHistogram = (sourceField: string, params: { ignoreTimeRange?: boolean } = {}) =>
  ({
    operationType: 'date_histogram',
    sourceField,
    isBucketed: true,
    dataType: 'date',
    label: sourceField,
    params: { interval: 'auto', ...params },
  }) as unknown as GenericIndexPatternColumn;

const count = {
  operationType: 'count',
  sourceField: '___records___',
  isBucketed: false,
  dataType: 'number',
  label: 'Count',
} as unknown as GenericIndexPatternColumn;

describe('usesImplicitTimeFilter', () => {
  it('is true for an @timestamp data view without date histograms', () => {
    expect(
      usesImplicitTimeFilter({ indexPattern: { timeFieldName: '@timestamp' }, columns: [count] })
    ).toBe(true);
  });

  it('is true when every bound date histogram is on @timestamp', () => {
    expect(
      usesImplicitTimeFilter({
        indexPattern: { timeFieldName: '@timestamp' },
        columns: [dateHistogram('@timestamp'), count],
      })
    ).toBe(true);
  });

  it('is false for other data view time fields', () => {
    expect(
      usesImplicitTimeFilter({
        indexPattern: { timeFieldName: 'order_date' },
        columns: [dateHistogram('order_date')],
      })
    ).toBe(false);
  });

  it('is false for data views without a time field', () => {
    expect(usesImplicitTimeFilter({ indexPattern: {}, columns: [count] })).toBe(false);
  });

  it('is false when a time-bound date histogram uses a secondary date field', () => {
    expect(
      usesImplicitTimeFilter({
        indexPattern: { timeFieldName: '@timestamp' },
        columns: [dateHistogram('event.created'), count],
      })
    ).toBe(false);
  });

  it('ignores secondary date histograms that are not bound to the time picker', () => {
    expect(
      usesImplicitTimeFilter({
        indexPattern: { timeFieldName: '@timestamp' },
        columns: [dateHistogram('event.created', { ignoreTimeRange: true }), count],
      })
    ).toBe(true);
  });
});
