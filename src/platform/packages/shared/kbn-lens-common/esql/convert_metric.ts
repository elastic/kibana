/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { esql } from '@elastic/esql';
import type { GenericIndexPatternColumn } from '../datasources/types';
import { isColumnFormatted } from '../datasources/form_based/helpers';
import { resolveTimeShift } from './time_shift';
import { createEsAggsIdMapEntry } from './create_es_aggs_id_map_entry';
import { getToEsqlFn, getEsqlOperationMeta } from './operations/registry';
import { needsEmptyBucketWrapper } from './operations/date_histogram_helpers';
import type {
  ColumnRoles,
  ConversionContext,
  ConversionState,
  EsqlConversion,
  EsqlConversionResult,
} from './esql_conversion';
import { getEsqlQueryFailedResult } from './esql_conversion';

export interface ConvertMetricInput {
  colId: string;
  col: GenericIndexPatternColumn;
  columnRoles?: ColumnRoles;
}

/** Converts one Lens metric column into a STATS fragment and updates conversion maps. */
export const convertMetric = (
  { colId, col, columnRoles }: ConvertMetricInput,
  context: ConversionContext,
  state: ConversionState
): EsqlConversion => {
  const {
    layer,
    indexPattern,
    uiSettings,
    dateRange,
    absDateRange,
    histogramBarsTarget,
    hasDateHistogram,
  } = context;
  const { metricOutputNamesByColId, metricExpressionsByColId, esAggsIdMap } = state;

  // Check for specific unsupported operations before general toESQL check
  if (col.operationType === 'formula') {
    return getEsqlQueryFailedResult('formula_not_supported');
  }

  const toESQL = getToEsqlFn(col.operationType);
  if (!toESQL) {
    return getEsqlQueryFailedResult('function_not_supported', col.operationType);
  }
  const meta = getEsqlOperationMeta(col.operationType);

  const wrapInFilter = Boolean(meta.filterable && col.filter?.query);
  const wrapInTimeFilter =
    meta.canReduceTimeRange &&
    !hasDateHistogram &&
    col.reducedTimeRange &&
    indexPattern.timeFieldName;

  if (wrapInTimeFilter) {
    return getEsqlQueryFailedResult('reduced_time_range_not_supported');
  }

  // The filter is appended to the whole STATS expression and ES|QL cannot put it inside the
  // wrapper that matches the DSL value of an empty bucket.
  if (wrapInFilter && needsEmptyBucketWrapper(col, layer)) {
    return getEsqlQueryFailedResult('include_empty_rows_filtered_metric_not_supported');
  }

  const format =
    // 1. User-configured format in Lens (highest priority)
    (isColumnFormatted(col) ? col.params?.format : undefined) ??
    // 2. Operation-specific format
    meta.getSerializedFormat?.(col, col, indexPattern, uiSettings, dateRange) ??
    // 3. Field's default format from data view
    ('sourceField' in col
      ? col.sourceField === '___records___'
        ? { id: 'number' }
        : undefined
      : undefined);

  const rawResult = toESQL(
    {
      ...col,
      timeShift: resolveTimeShift(
        col.timeShift,
        absDateRange,
        histogramBarsTarget,
        hasDateHistogram
      ),
    },
    wrapInFilter || wrapInTimeFilter ? `${colId}-metric` : colId,
    indexPattern,
    layer,
    uiSettings,
    dateRange
  );

  if (!rawResult) {
    return getEsqlQueryFailedResult('function_not_supported', col.operationType);
  }

  let filterClause = '';
  if (wrapInFilter && col.filter) {
    const { query, language } = col.filter;
    if ((language !== 'kuery' && language !== 'lucene') || typeof query !== 'string') {
      return getEsqlQueryFailedResult('function_not_supported', col.operationType);
    }
    const cmd = language === 'kuery' ? 'KQL' : 'QSTR';
    const filteredQueryString = query.replace(/"""/g, '').trim();
    filterClause = ` WHERE ${cmd}(${esql.str(filteredQueryString)})`;
  }

  const fullStatsMetricExpression = rawResult.template + filterClause;

  const statsColumnAlias = columnRoles?.[colId];
  const statsMetricFragment = statsColumnAlias
    ? `${statsColumnAlias} = ${fullStatsMetricExpression}`
    : fullStatsMetricExpression;

  // Key must match the STATS output column name: alias if set, else the bare expression.
  // Use the same truthy check as statsMetricFragment so empty string roles map to the bare expression.
  const esAggsIdMapKey = statsColumnAlias ? statsColumnAlias : fullStatsMetricExpression;

  metricOutputNamesByColId.set(colId, esAggsIdMapKey);
  metricExpressionsByColId.set(colId, fullStatsMetricExpression);

  esAggsIdMap[esAggsIdMapKey] = [
    ...(esAggsIdMap[esAggsIdMapKey] ?? []),
    ...createEsAggsIdMapEntry({
      col,
      colId,
      format,
      layer,
      indexPattern,
      uiSettings,
      dateRange,
    }),
  ];

  return {
    esql: statsMetricFragment,
    outputName: esAggsIdMapKey,
  } satisfies EsqlConversionResult;
};
