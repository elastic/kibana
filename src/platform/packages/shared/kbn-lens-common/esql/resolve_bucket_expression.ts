/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { convertIntervalToEsInterval } from '@kbn/data-plugin/common';
import { calculateAuto } from '@kbn/calculate-auto';
import moment from 'moment';
import type { DateHistogramIndexPatternColumn } from '../datasources/operations';
import type { GenericIndexPatternColumn } from '../datasources/types';
import type { IndexPattern } from '../types';
import { isColumnFormatted, isColumnOfType } from '../datasources/form_based/helpers';
import { AUTO_TARGET_NUMBER_OF_BUCKETS } from './constants';
import { resolveTimeShift } from './time_shift';
import { createEsAggsIdMapEntry } from './create_es_aggs_id_map_entry';
import { getToEsqlFn, getEsqlOperationMeta } from './operations/registry';
import {
  AUTO_INTERVAL,
  getTimeZoneAndInterval,
  hasDateRange,
} from './operations/date_histogram_helpers';
import type { ConversionContext, ConversionState, EsqlConversion } from './esql_conversion';
import { getEsqlQueryFailedResult } from './esql_conversion';

const SINGLE_CHAR_INTERVAL: Record<string, string> = {
  d: '1d',
  h: '1h',
  m: '1m',
  s: '1s',
  ms: '1ms',
} as const;

// TBUCKET resolves the implicit `@timestamp` field, so its output cannot be named `@timestamp`.
const TBUCKET_ALIAS = 'time_bucket';

const getBucketAliasBase = (
  col: GenericIndexPatternColumn,
  colId: string,
  template: string,
  indexPattern: IndexPattern
) => {
  if (template.startsWith('TBUCKET(')) {
    // A data view field of the same name would collide with another group key's output name.
    return indexPattern.getFieldByName(TBUCKET_ALIAS) ? `${TBUCKET_ALIAS}_${colId}` : TBUCKET_ALIAS;
  }
  return 'sourceField' in col ? col.sourceField : undefined;
};

const DEFAULT_DATE_HISTOGRAM_INTERVAL_MS = moment.duration(1, 'h').as('ms');

export interface ResolveBucketExpressionInput {
  colId: string;
  col: GenericIndexPatternColumn;
  index: number;
}

/** Resolves one Lens bucket column into an ES|QL expression and updates conversion maps. */
export const resolveBucketExpression = (
  { colId, col, index }: ResolveBucketExpressionInput,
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
  const { resolvedBucketExprs, usedBucketAliases, bucketAliasesByExpression, esAggsIdMap } = state;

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

  let intervalInMs: number | undefined;
  if (isColumnOfType<DateHistogramIndexPatternColumn>('date_histogram', col)) {
    const { interval } = getTimeZoneAndInterval(col, indexPattern);

    if (interval === AUTO_INTERVAL) {
      if (hasDateRange(dateRange)) {
        const { toDate, fromDate } = absDateRange;
        const absDate = new Date(toDate).getTime() - new Date(fromDate).getTime();
        const rangeDuration = moment.duration(absDate, 'ms');
        const intervalDuration = calculateAuto.near(AUTO_TARGET_NUMBER_OF_BUCKETS, rangeDuration);
        intervalInMs = intervalDuration?.as('ms') ?? DEFAULT_DATE_HISTOGRAM_INTERVAL_MS;
      } else {
        // Fall back to default 1h when date range is missing
        intervalInMs = DEFAULT_DATE_HISTOGRAM_INTERVAL_MS;
      }
    } else {
      const cleanInterval = (i: string) => SINGLE_CHAR_INTERVAL[i] ?? i;
      const esInterval = convertIntervalToEsInterval(cleanInterval(interval));
      intervalInMs = moment.duration(esInterval.value, esInterval.unit).as('ms');
    }
  }

  if (
    isColumnOfType<DateHistogramIndexPatternColumn>('date_histogram', col) &&
    col.params?.includeEmptyRows &&
    // Empty buckets are filled across the time range, so it must be known.
    !hasDateRange(dateRange)
  ) {
    return getEsqlQueryFailedResult('include_empty_rows_not_supported');
  }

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

  // Use source field name as alias for bucket expressions containing named params
  // to ensure stable column names in ES|QL results (params get resolved to literal values)
  const needsAlias =
    rawResult.template.includes('?_tstart') || rawResult.template.includes('?_tend');
  let bucketAlias = bucketAliasesByExpression.get(rawResult.template);
  if (!bucketAlias) {
    if (needsAlias) {
      bucketAlias = getBucketAliasBase(col, colId, rawResult.template, indexPattern);
    }
    // Guard against alias collisions between different expressions. Identical
    // expressions reuse their existing alias so duplicate columns still collapse.
    if (bucketAlias && usedBucketAliases.has(bucketAlias)) {
      bucketAlias = `${bucketAlias}_${colId}`;
    }
    if (bucketAlias) {
      usedBucketAliases.add(bucketAlias);
      bucketAliasesByExpression.set(rawResult.template, bucketAlias);
    }
  }
  const esAggsId = bucketAlias ?? rawResult.template;
  resolvedBucketExprs.set(index, esAggsId);

  const format =
    // 1. User-configured format in Lens (highest priority)
    (isColumnFormatted(col) ? col.params?.format : undefined) ??
    // 2. Operation-specific format
    meta.getSerializedFormat?.(col, col, indexPattern, uiSettings, dateRange) ??
    // 3. Field's default format from data view (buckets don't need fallback)
    undefined;

  esAggsIdMap[esAggsId] = [
    ...(esAggsIdMap[esAggsId] ?? []),
    ...createEsAggsIdMapEntry({
      col,
      colId,
      format,
      interval: intervalInMs,
      layer,
      indexPattern,
      uiSettings,
      dateRange,
      includeSourceField: true,
    }),
  ];

  return { esql: rawResult.template, outputName: esAggsId };
};
