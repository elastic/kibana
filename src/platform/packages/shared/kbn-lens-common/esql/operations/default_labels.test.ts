/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { DateHistogramIndexPatternColumn } from '../../datasources/operations';
import type { IndexPattern } from '../../types';
import { getDateHistogramDefaultLabel } from './default_labels';
import type { UiSettingsReader } from './types';

const indexPattern = {
  getFieldByName: () => ({ displayName: 'timestamp' }),
} as unknown as IndexPattern;

const uiSettings = (values: Record<string, unknown> = {}): UiSettingsReader => ({
  get: <T>(key: string) =>
    ({
      'histogram:maxBars': 1000,
      'histogram:barTarget': 50,
      dateFormat: 'MMM D, YYYY @ HH:mm:ss.SSS',
      'dateFormat:scaled': [],
      'dateFormat:tz': 'UTC',
      ...values,
    })[key] as T,
});

const column = (interval: string) =>
  ({
    label: 'timestamp',
    dataType: 'date',
    isBucketed: true,
    operationType: 'date_histogram',
    sourceField: 'timestamp',
    params: { interval },
  }) as DateHistogramIndexPatternColumn;

const twoDays = { fromDate: '2024-01-01T00:00:00.000Z', toDate: '2024-01-03T00:00:00.000Z' };

describe('getDateHistogramDefaultLabel', () => {
  it('labels an auto interval with the interval the date histogram picks', () => {
    // At most 100 buckets over 2 days gives 96 buckets of 30 minutes; around 50 would give hours.
    expect(
      getDateHistogramDefaultLabel(column('auto'), {}, indexPattern, uiSettings(), twoDays)
    ).toBe('timestamp per 30 minutes');
  });

  it('follows histogram:barTarget when it is above 100', () => {
    expect(
      getDateHistogramDefaultLabel(
        column('auto'),
        {},
        indexPattern,
        uiSettings({ 'histogram:barTarget': 300 }),
        twoDays
      )
    ).toBe('timestamp per 10 minutes');
  });

  it('labels a manual interval as configured', () => {
    expect(
      getDateHistogramDefaultLabel(column('3h'), {}, indexPattern, uiSettings(), twoDays)
    ).toBe('timestamp per 3 hours');
  });
});
