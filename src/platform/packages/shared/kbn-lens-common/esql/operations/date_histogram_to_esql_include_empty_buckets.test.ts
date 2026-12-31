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
const OPTION = '{"include_empty_buckets": true}';

const createColumn = ({
  sourceField,
  interval,
  includeEmptyRows = true,
}: {
  sourceField: string;
  interval: string;
  includeEmptyRows?: boolean;
}) =>
  ({
    operationType: 'date_histogram',
    sourceField,
    params: { interval, includeEmptyRows },
  }) as unknown as DateHistogramIndexPatternColumn;

const createIndexPattern = (timeFieldName: string) =>
  ({ timeFieldName, getFieldByName: () => undefined }) as unknown as IndexPattern;

const layer: FormBasedLayer = { columns: {}, columnOrder: [], indexPatternId: 'ip' };

const convert = (
  column: DateHistogramIndexPatternColumn,
  timeFieldName: string,
  range: Parameters<typeof dateHistogramToESQL>[5] = dateRange
) =>
  dateHistogramToESQL(
    column,
    'col1',
    createIndexPattern(timeFieldName),
    layer,
    undefined as never,
    range
  );

describe('dateHistogramToESQL with include empty rows', () => {
  it('adds the option and the time range bounds to BUCKET for an auto interval', () => {
    expect(
      convert(createColumn({ sourceField: 'order_date', interval: 'auto' }), 'order_date')?.template
    ).toBe(`BUCKET(order_date, 100, ?_tstart, ?_tend, ${OPTION})`);
  });

  it('adds the option and the time range bounds to BUCKET for a fixed interval', () => {
    expect(
      convert(createColumn({ sourceField: 'order_date', interval: '1h' }), 'order_date')?.template
    ).toBe(`BUCKET(order_date, 1 hour, ?_tstart, ?_tend, ${OPTION})`);
  });

  it('uses TBUCKET with explicit bounds for an auto interval on @timestamp', () => {
    expect(
      convert(createColumn({ sourceField: '@timestamp', interval: 'auto' }), '@timestamp')?.template
    ).toBe(`TBUCKET(100, ?_tstart, ?_tend, ${OPTION})`);
  });

  it('uses BUCKET instead of TBUCKET for a fixed interval on @timestamp', () => {
    // TBUCKET rejects a duration/period bucket size combined with from/to.
    expect(
      convert(createColumn({ sourceField: '@timestamp', interval: '30m' }), '@timestamp')?.template
    ).toBe(`BUCKET(@timestamp, 30 minutes, ?_tstart, ?_tend, ${OPTION})`);
  });

  it('is not convertible without a time range, since there are no bounds to fill', () => {
    expect(
      convert(createColumn({ sourceField: 'order_date', interval: 'auto' }), 'order_date', {
        fromDate: undefined,
        toDate: undefined,
      } as never)
    ).toBeUndefined();
  });

  it('does not add the option when include empty rows is off', () => {
    expect(
      convert(
        createColumn({ sourceField: 'order_date', interval: 'auto', includeEmptyRows: false }),
        'order_date'
      )?.template
    ).toBe('BUCKET(order_date, 100, ?_tstart, ?_tend)');
  });
});
