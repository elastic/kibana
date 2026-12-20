/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { coreMock } from '@kbn/core/public/mocks';
import { UI_SETTINGS } from '@kbn/data-plugin/common';
import { ENABLE_ESQL } from '@kbn/esql-utils';
import type { ExpressionAstFunction } from '@kbn/expressions-plugin/common';
import type {
  DateHistogramIndexPatternColumn,
  FormBasedPrivateState,
  IndexPattern,
} from '@kbn/lens-common';
import { createMockedIndexPattern } from './mocks';
import { toExpression } from './to_expression';

jest.mock('../../get_feature_flags', () => ({
  getLensFeatureFlags: () => ({ enableEsql: true }),
}));

const uiSettings = coreMock.createStart().uiSettings;
uiSettings.get.mockImplementation((key: string) => {
  if (key === ENABLE_ESQL) return true;
  if (key === UI_SETTINGS.HISTOGRAM_BAR_TARGET) return 50;
  if (key === 'dateFormat:scaled') return [];
  if (key === 'dateFormat') return 'MMM D, YYYY @ HH:mm:ss.SSS';
  return undefined;
});

const indexPattern = createMockedIndexPattern();
const dateRange = { fromDate: '2023-04-16T00:00:00.000Z', toDate: '2023-06-16T00:00:00.000Z' };

const getDataFunction = (
  sampling: number,
  layerIndexPattern: IndexPattern = indexPattern,
  extraColumns: FormBasedPrivateState['layers'][string]['columns'] = {}
): ExpressionAstFunction => {
  const state: FormBasedPrivateState = {
    currentIndexPatternId: layerIndexPattern.id,
    layers: {
      first: {
        indexPatternId: layerIndexPattern.id,
        columnOrder: ['col1', ...Object.keys(extraColumns)],
        columns: {
          ...extraColumns,
          col1: {
            label: 'Average of bytes',
            dataType: 'number',
            isBucketed: false,
            operationType: 'average',
            sourceField: 'bytes',
          },
        },
        sampling,
      },
    },
  };

  const expression = toExpression(
    state,
    'first',
    { [layerIndexPattern.id]: layerIndexPattern },
    uiSettings,
    dateRange,
    new Date(dateRange.toDate),
    'testing-seed'
  );
  if (!expression) {
    throw new Error('Expected an expression for the layer');
  }
  return expression.chain[1];
};

describe('toExpression in ES|QL mode', () => {
  it('fetches a full-sampling layer with ES|QL', () => {
    expect(getDataFunction(1).function).toBe('esql');
  });

  it('fetches a reduced-sampling layer with DSL and keeps its sampling probability', () => {
    const dataFunction = getDataFunction(0.1);

    expect(dataFunction.function).toBe('esaggs');
    expect(dataFunction.arguments.probability).toEqual([0.1]);
  });

  it('sets the data view time field on a metric-only layer for @timestamp data views', () => {
    const atTimestampIndexPattern = { ...indexPattern, timeFieldName: '@timestamp' };

    const dataFunction = getDataFunction(1, atTimestampIndexPattern);

    expect(dataFunction.arguments.query[0]).not.toContain('_tstart');
    expect(dataFunction.arguments.timeField).toEqual(['@timestamp']);
  });

  it('keeps the explicit time range WHERE for other time fields', () => {
    const dataFunction = getDataFunction(1);

    expect(dataFunction.arguments.query[0]).toContain('_tstart');
  });

  it('keeps the WHERE and the secondary field filter for a time-bound histogram on another date field', () => {
    const atTimestampIndexPattern = { ...indexPattern, timeFieldName: '@timestamp' };

    const secondaryDateHistogram: DateHistogramIndexPatternColumn = {
      label: 'event.created',
      dataType: 'date',
      isBucketed: true,
      operationType: 'date_histogram',
      sourceField: 'event.created',
      params: { interval: 'auto' },
    };

    const dataFunction = getDataFunction(1, atTimestampIndexPattern, {
      col2: secondaryDateHistogram,
    });

    expect(dataFunction.function).toBe('esql');
    expect(dataFunction.arguments.query[0]).toContain('WHERE @timestamp >= ?_tstart');
    expect(dataFunction.arguments.timeField).toEqual(['event.created']);
  });
});
