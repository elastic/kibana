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

const convert = ({
  sourceField,
  timeFieldName,
  interval,
  range = dateRange,
  layerColumns = {},
}: {
  sourceField: string;
  timeFieldName: string;
  interval: string;
  range?: typeof dateRange;
  layerColumns?: FormBasedLayer['columns'];
}) =>
  dateHistogramToESQL(
    {
      operationType: 'date_histogram',
      sourceField,
      params: { interval },
    } as unknown as DateHistogramIndexPatternColumn,
    'col1',
    { timeFieldName, getFieldByName: () => undefined } as unknown as IndexPattern,
    { columns: layerColumns, columnOrder: [], indexPatternId: 'ip' },
    undefined as never,
    range
  )?.template;

describe('dateHistogramToESQL TBUCKET', () => {
  it('uses TBUCKET with the target bucket count for auto interval on @timestamp', () => {
    expect(
      convert({ sourceField: '@timestamp', timeFieldName: '@timestamp', interval: 'auto' })
    ).toBe('TBUCKET(100)');
  });

  it('uses TBUCKET with a fixed interval on @timestamp', () => {
    expect(
      convert({ sourceField: '@timestamp', timeFieldName: '@timestamp', interval: '30m' })
    ).toBe('TBUCKET(30 minutes)');
  });

  it('keeps BUCKET for other time fields', () => {
    expect(
      convert({ sourceField: 'order_date', timeFieldName: 'order_date', interval: 'auto' })
    ).toBe('BUCKET(order_date, 100, ?_tstart, ?_tend)');
  });

  it('keeps BUCKET when the histogram field is not the data view time field', () => {
    expect(
      convert({ sourceField: '@timestamp', timeFieldName: 'event.created', interval: '1h' })
    ).toBe('BUCKET(@timestamp, 1 hour)');
  });

  it('keeps BUCKET when another time-bound date histogram uses a secondary date field', () => {
    expect(
      convert({
        sourceField: '@timestamp',
        timeFieldName: '@timestamp',
        interval: 'auto',
        layerColumns: {
          col2: {
            operationType: 'date_histogram',
            sourceField: 'event.created',
            params: { interval: 'auto' },
          },
        } as unknown as FormBasedLayer['columns'],
      })
    ).toBe('BUCKET(@timestamp, 100, ?_tstart, ?_tend)');
  });
});
