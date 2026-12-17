/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { appendToESQLQuery, sanitazeESQLInput } from '@kbn/esql-utils';
import { RequestAdapter } from '@kbn/inspector-plugin/common';
import { ESQL_HISTOGRAM_RESULT_LIMIT } from '@kbn/unified-histogram';
import type { HistogramComparison, HistogramComparisonFetchEsql } from '../../../types';
import type { PatternSelection } from './histogram_comparison';
import {
  approximateReason,
  inspectorTitle,
  selectedPatternLabel,
} from './histogram_comparison_strings';

const COUNT_COLUMN = 'count';

// ES|QL assigns the request ID asynchronously. Capture it at start so cleanup can't
// remove a newer comparison with the same title on the shared histogram adapter.
class PatternRequestAdapter extends RequestAdapter {
  private requestId?: string;

  constructor(private target: RequestAdapter | undefined) {
    super();
  }

  public override start(...args: Parameters<RequestAdapter['start']>) {
    this.requestId = args[1]?.id;
    return this.target ? this.target.start(...args) : super.start(...args);
  }

  public override getRequests() {
    return this.target?.getRequests().filter(({ id }) => id === this.requestId) ?? [];
  }

  public override resetRequest(id: string) {
    this.target?.resetRequest(id);
  }

  public removeRequests() {
    if (this.requestId) {
      this.resetRequest(this.requestId);
    }
    this.target = undefined;
  }
}

export const createPatternChartComparison = (
  selection: PatternSelection,
  execute: HistogramComparisonFetchEsql,
  clear: () => void
): HistogramComparison => {
  let requests: PatternRequestAdapter | undefined;
  const removeRequests = () => {
    requests?.removeRequests();
    requests = undefined;
  };

  return {
    key: selection.key,
    label: selectedPatternLabel,
    description: selection.label,
    approximateReason,
    removeRequests,
    onClear: () => {
      removeRequests();
      clear();
    },
    loadCounts: async ({ fetchParams, timeField, timeColumn, interval, signal }) => {
      const { dataSource, filters, timeRange, esqlVariables, isApproximate, requestAdapter } =
        fetchParams;
      removeRequests();
      requests = requestAdapter && new PatternRequestAdapter(requestAdapter);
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
        inspectorAdapters: { requests },
        esqlVariables,
        esqlApproximation: Boolean(isApproximate),
        inspectorConfig: { title: inspectorTitle, description: selection.label },
      });
      return response.records.map((record) => ({
        timestamp: record.flattened[timeColumn] as string | number,
        count: Number(record.flattened[COUNT_COLUMN] ?? 0),
      }));
    },
  };
};
