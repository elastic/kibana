/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { createMockEsqlSource } from '@kbn/data-source/src/__mocks__/esql_source.mock';
import type { HistogramComparison, HistogramComparisonFetchEsql } from '../../../types';
import { createPatternChartComparison } from './pattern_chart_comparison';

const selection = {
  key: 'selection',
  label: 'user logged in',
  column: 'Pattern',
  value: 'user .* logged in',
  documentQuery: 'FROM logs | WHERE MATCH(message, "user logged in")',
};

const setup = () => {
  const controller = new AbortController();
  const timeRange = { from: 'now-15m', to: 'now' };
  const params: Parameters<HistogramComparison['loadCounts']>[0] = {
    fetchParams: {
      requestAdapter: undefined,
      dataSource: createMockEsqlSource([], [], '@time`stamp'),
      searchSessionId: undefined,
      query: { esql: 'FROM logs' },
      filters: [{ meta: { alias: 'filter' } }],
      esqlVariables: [],
      isApproximate: true,
      timeRange,
      relativeTimeRange: timeRange,
      lastReloadRequestTime: 1,
      isTimeBased: true,
      columns: undefined,
      columnsMap: undefined,
      breakdown: undefined,
      timeInterval: 'auto',
    },
    timeField: '@time`stamp',
    timeColumn: 'time`bucket',
    interval: '30 minute',
    signal: controller.signal,
  };
  const execute = jest.fn<
    ReturnType<HistogramComparisonFetchEsql>,
    Parameters<HistogramComparisonFetchEsql>
  >(async () => ({
    records: [{ id: '1', raw: {}, flattened: { 'time`bucket': 1, count: 3 } }],
  }));
  const clear = jest.fn();
  const comparison = createPatternChartComparison(selection, execute, clear);
  return { comparison, execute, clear, params };
};

describe('pattern chart comparison', () => {
  it('labels the series and counts the selection in the loaded histogram buckets', async () => {
    const { comparison, execute, params } = setup();
    expect(comparison.label).toBe('Selected pattern');
    expect(comparison.description).toBe(selection.label);
    expect(comparison.approximateReason).toContain('Counts are approximate');
    expect(comparison.approximateReason).toContain('grouped under other patterns');

    const counts = await comparison.loadCounts(params);
    expect(counts).toEqual([{ timestamp: 1, count: 3 }]);
    expect(execute).toHaveBeenCalledWith(
      expect.objectContaining({
        query: {
          esql:
            'FROM logs | WHERE MATCH(message, "user logged in") | STATS count = COUNT(*) BY ' +
            '`time``bucket` = BUCKET(`@time``stamp`, 30 minute)\n| LIMIT 10000',
        },
        filters: params.fetchParams.filters,
        timeRange: params.fetchParams.timeRange,
        esqlSource: params.fetchParams.dataSource,
        esqlVariables: params.fetchParams.esqlVariables,
        esqlApproximation: true,
        abortSignal: params.signal,
        inspectorConfig: { title: 'Pattern comparison', description: selection.label },
      })
    );
  });

  it('clears the selected pattern', () => {
    const { comparison, clear } = setup();
    comparison.onClear();
    expect(clear).toHaveBeenCalledTimes(1);
  });
});
