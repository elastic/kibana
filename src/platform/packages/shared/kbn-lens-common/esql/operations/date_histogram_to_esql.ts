/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { esql } from '@elastic/esql';
import moment from 'moment-timezone';
import { TIME_SYSTEM_PARAMS } from '@kbn/esql-language';
import { getCalculateAutoTimeExpression } from '@kbn/data-plugin/common';
import type { DateHistogramIndexPatternColumn } from '../../datasources/operations';
import { AUTO_TARGET_NUMBER_OF_BUCKETS, DEFAULT_TIME_FIELD } from '../constants';
import { usesImplicitTimeFilter } from '../uses_implicit_time_filter';
import { convertToAbsoluteDateRange } from '../date_range';
import {
  AUTO_INTERVAL,
  DEFAULT_DATE_HISTOGRAM_INTERVAL,
  getTimeZoneAndInterval,
  hasDateRange,
  mapToEsqlInterval,
} from './date_histogram_helpers';
import type { GetSerializedFormatFn, ToEsqlFn } from './types';

export const getDateHistogramSerializedFormat: GetSerializedFormatFn<
  DateHistogramIndexPatternColumn
> = (column, _targetColumn, indexPattern, uiSettings, dateRange) => {
  if (!indexPattern || !dateRange || !uiSettings)
    return {
      id: 'date',
    };
  const { interval } = getTimeZoneAndInterval(column, indexPattern);
  const calcAutoInterval = getCalculateAutoTimeExpression((key) => uiSettings.get(key));
  const usedInterval =
    calcAutoInterval(
      { from: dateRange.fromDate, to: dateRange.toDate },
      interval,
      false
    )?.asMilliseconds() || 3600000;
  const rules = uiSettings?.get<Array<[string, string]>>('dateFormat:scaled');
  let pattern: string = uiSettings?.get('dateFormat');
  for (let i = rules.length - 1; i >= 0; i--) {
    const rule = rules[i];
    if (!Array.isArray(rule) || rule.length !== 2) continue;
    if (!rule[0] || (usedInterval && usedInterval >= moment.duration(rule[0]).asMilliseconds())) {
      pattern = rule[1];
      break;
    }
  }

  const absDateRange = convertToAbsoluteDateRange(dateRange, new Date());
  if (/[Hhk]/.test(pattern) && !/D/.test(pattern)) {
    const rawTz = uiSettings?.get<string>('dateFormat:tz');
    const tz = !rawTz || rawTz === 'Browser' ? moment.tz.guess() : rawTz;
    const fromInTz = moment.tz(absDateRange.fromDate, tz);
    const toInTz = moment.tz(absDateRange.toDate, tz);
    if (!fromInTz.isSame(toInTz, 'day')) {
      pattern = `YYYY-MM-DD ${pattern}`;
    }
  }

  return { id: 'date', params: { pattern } };
};

export const dateHistogramToESQL: ToEsqlFn<DateHistogramIndexPatternColumn> = (
  column,
  _columnId,
  indexPattern,
  layer,
  _uiSettings,
  dateRange
) => {
  if (column.params?.includeEmptyRows) return;
  const { interval } = getTimeZoneAndInterval(column, indexPattern);
  const esqlColumnNode = esql.col(column.sourceField);
  // TBUCKET reads the implicit `@timestamp` field, so it only replaces BUCKET for that field.
  const useTbucket =
    column.sourceField === DEFAULT_TIME_FIELD &&
    usesImplicitTimeFilter({ indexPattern, columns: Object.values(layer.columns) });

  if (interval === AUTO_INTERVAL) {
    if (hasDateRange(dateRange)) {
      if (useTbucket) {
        return { template: `TBUCKET(${AUTO_TARGET_NUMBER_OF_BUCKETS})` };
      }
      const [ESQL_TIME_RANGE_START, ESQL_TIME_RANGE_END] = TIME_SYSTEM_PARAMS;
      return {
        template: `BUCKET(${esqlColumnNode}, ${AUTO_TARGET_NUMBER_OF_BUCKETS}, ${ESQL_TIME_RANGE_START}, ${ESQL_TIME_RANGE_END})`,
      };
    }
    // Fall back to default 1h when date range is missing
    const fallbackInterval = mapToEsqlInterval(DEFAULT_DATE_HISTOGRAM_INTERVAL);
    return {
      template: useTbucket
        ? `TBUCKET(${fallbackInterval})`
        : `BUCKET(${esqlColumnNode}, ${fallbackInterval})`,
    };
  }

  const esqlInterval = mapToEsqlInterval(interval);
  return {
    template: useTbucket
      ? `TBUCKET(${esqlInterval})`
      : `BUCKET(${esqlColumnNode}, ${esqlInterval})`,
  };
};
