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
import type { FormBasedLayer } from '../../datasources/types';
import { dateHistogramToESQL } from './date_histogram_to_esql';

const dateRange = { fromDate: '2023-04-16T00:00:00.000Z', toDate: '2023-06-16T00:00:00.000Z' };

const createColumn = ({ sourceField, interval }: { sourceField: string; interval: string }) =>
  ({
    operationType: 'date_histogram',
    sourceField,
    params: { interval },
  }) as unknown as DateHistogramIndexPatternColumn;

const createIndexPattern = (timeFieldName: string) =>
  ({ timeFieldName, getFieldByName: () => undefined }) as unknown as IndexPattern;

const createLayer = (columns: FormBasedLayer['columns'] = {}): FormBasedLayer => ({
  columns,
  columnOrder: [],
  indexPatternId: 'ip',
});

describe('dateHistogramToESQL TBUCKET', () => {
  it('uses TBUCKET with the target bucket count for auto interval on @timestamp', () => {
    const result = dateHistogramToESQL(
      createColumn({ sourceField: '@timestamp', interval: 'auto' }),
      'col1',
      createIndexPattern('@timestamp'),
      createLayer(),
      undefined as never,
      dateRange
    );

    expect(result?.template).toBe('TBUCKET(100)');
  });

  it('uses TBUCKET with a fixed interval on @timestamp', () => {
    const result = dateHistogramToESQL(
      createColumn({ sourceField: '@timestamp', interval: '30m' }),
      'col1',
      createIndexPattern('@timestamp'),
      createLayer(),
      undefined as never,
      dateRange
    );

    expect(result?.template).toBe('TBUCKET(30 minutes)');
  });

  it('keeps BUCKET for other time fields', () => {
    const result = dateHistogramToESQL(
      createColumn({ sourceField: 'order_date', interval: 'auto' }),
      'col1',
      createIndexPattern('order_date'),
      createLayer(),
      undefined as never,
      dateRange
    );

    expect(result?.template).toBe('BUCKET(order_date, 100, ?_tstart, ?_tend)');
  });

  it('keeps BUCKET when the histogram field is not the data view time field', () => {
    const result = dateHistogramToESQL(
      createColumn({ sourceField: '@timestamp', interval: '1h' }),
      'col1',
      createIndexPattern('event.created'),
      createLayer(),
      undefined as never,
      dateRange
    );

    expect(result?.template).toBe('BUCKET(@timestamp, 1 hour)');
  });

  it('keeps BUCKET when another time-bound date histogram uses a secondary date field', () => {
    const secondaryHistogram = createColumn({ sourceField: 'event.created', interval: 'auto' });

    const result = dateHistogramToESQL(
      createColumn({ sourceField: '@timestamp', interval: 'auto' }),
      'col1',
      createIndexPattern('@timestamp'),
      createLayer({ col2: secondaryHistogram }),
      undefined as never,
      dateRange
    );

    expect(result?.template).toBe('BUCKET(@timestamp, 100, ?_tstart, ?_tend)');
  });
});
