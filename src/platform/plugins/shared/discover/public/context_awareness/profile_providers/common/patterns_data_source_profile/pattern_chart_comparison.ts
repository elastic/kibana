/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { appendToESQLQuery, sanitazeESQLInput } from '@kbn/esql-utils';
import { ESQL_HISTOGRAM_RESULT_LIMIT } from '@kbn/unified-histogram';
import type { HistogramComparison, HistogramComparisonFetchEsql } from '../../../types';
import type { PatternSelection } from './histogram_comparison';
import {
  approximateReason,
  inspectorTitle,
  selectedPatternLabel,
} from './histogram_comparison_strings';

const COUNT_COLUMN = 'count';

export const createPatternChartComparison = (
  selection: PatternSelection,
  execute: HistogramComparisonFetchEsql,
  clear: () => void
): HistogramComparison => ({
  key: selection.key,
  label: selectedPatternLabel,
  description: selection.label,
  approximateReason,
  onClear: clear,
  loadCounts: async ({ fetchParams, timeField, timeColumn, interval, signal }) => {
    const { dataSource, filters, timeRange, esqlVariables, isApproximate } = fetchParams;
    const response = await execute({
      query: {
        esql: appendToESQLQuery(
          `${selection.documentQuery} | STATS ${COUNT_COLUMN} = COUNT(*) BY ${sanitazeESQLInput(
            timeColumn
          )} = BUCKET(${sanitazeESQLInput(timeField)}, ${interval})`,
          `| LIMIT ${ESQL_HISTOGRAM_RESULT_LIMIT}`
        ),
      },
      filters,
      timeRange,
      esqlSource: dataSource.kind === 'esql' ? dataSource : undefined,
      abortSignal: signal,
      esqlVariables,
      esqlApproximation: Boolean(isApproximate),
      inspectorConfig: { title: inspectorTitle, description: selection.label },
    });
    return response.records.map((record) => ({
      timestamp: record.flattened[timeColumn] as string | number,
      count: Number(record.flattened[COUNT_COLUMN] ?? 0),
    }));
  },
});
