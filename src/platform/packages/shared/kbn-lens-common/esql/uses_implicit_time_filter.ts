/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { GenericIndexPatternColumn } from '../datasources/types';
import type { DateHistogramIndexPatternColumn } from '../datasources/operations';
import { isColumnOfType } from '../datasources/form_based/helpers';
import type { IndexPattern } from '../types';
import { DEFAULT_TIME_FIELD } from './constants';

/**
 * True when the ES|QL request applies the dashboard time range to the data view time field, so
 * the query can omit `WHERE @timestamp >= ?_tstart ...` and use `TBUCKET`.
 *
 * Only `@timestamp` qualifies, because `TBUCKET` reads it implicitly. A date histogram bound to
 * the time picker on another field makes the request filter that field instead, so the query
 * keeps its explicit WHERE on the data view time field to constrain both.
 */
export const usesImplicitTimeFilter = ({
  indexPattern,
  columns,
}: {
  indexPattern: Pick<IndexPattern, 'timeFieldName'>;
  columns: readonly GenericIndexPatternColumn[];
}): boolean => {
  if (indexPattern.timeFieldName !== DEFAULT_TIME_FIELD) return false;

  return columns.every(
    (column) =>
      !isColumnOfType<DateHistogramIndexPatternColumn>('date_histogram', column) ||
      column.params.ignoreTimeRange ||
      column.sourceField === DEFAULT_TIME_FIELD
  );
};
