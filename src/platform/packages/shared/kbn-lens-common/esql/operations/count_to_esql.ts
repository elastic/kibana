/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { esql } from '@elastic/esql';
import type { CountIndexPatternColumn } from '../../datasources/operations';
import { layerFillsEmptyBuckets, needsEmptyBucketWrapper } from './date_histogram_helpers';
import type { GetSerializedFormatFn, ToEsqlFn } from './types';

export const getCountSerializedFormat: GetSerializedFormatFn<CountIndexPatternColumn> = (
  column,
  _targetColumn,
  indexPattern
) => {
  const field = indexPattern?.getFieldByName(column.sourceField);
  return field?.format ?? { id: 'number' };
};

export const countToESQL: ToEsqlFn<CountIndexPatternColumn> = (
  column,
  _columnId,
  indexPattern,
  layer
) => {
  if (column.timeShift) return;
  const fillsEmptyBuckets = layerFillsEmptyBuckets(layer);
  // Without empty buckets ES|QL has no rows for empty groups, so DSL zeros cannot be reproduced.
  if (column.params?.emptyAsNull === false && !fillsEmptyBuckets) return;

  const field = indexPattern.getFieldByName(column.sourceField);
  const count =
    !field || field?.type === 'document' ? 'COUNT(*)' : `COUNT(${esql.col(field.name)})`;

  if (needsEmptyBucketWrapper(column, layer)) {
    // ES|QL counts an empty bucket as 0, where DSL "Hide zero values" returns null. A filter
    // is appended to the whole expression, so it cannot be combined with the wrapper.
    if (column.filter?.query) return;
    return { template: `CASE(${count} == 0, NULL, ${count})` };
  }
  return { template: count };
};
