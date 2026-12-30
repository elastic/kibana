/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { esql } from '@elastic/esql';
import type { MetricColumn } from '../../datasources/operations';
import { layerFillsEmptyBuckets } from './date_histogram_helpers';
import type { ToEsqlFn } from './types';

const typeToESQLFn: Record<string, string> = {
  min: 'MIN',
  max: 'MAX',
  average: 'AVG',
  sum: 'SUM',
  median: 'MEDIAN',
  standard_deviation: 'STD_DEV',
};

/**
 * Builds the DSL-to-ES|QL conversion for a basic field metric operation
 * (min, max, average, sum, median, standard_deviation).
 */
export const buildMetricToESQL =
  (type: string): ToEsqlFn<MetricColumn<string>> =>
  (column, _columnId, _indexPattern, layer) => {
    if (column.timeShift) return;
    if (!typeToESQLFn[type]) return;
    const template = `${typeToESQLFn[type]}(${esql.col(column.sourceField)})`;

    // ES|QL returns null for the sum of an empty bucket, where DSL returns 0 unless "Hide zero
    // values" is on. A filter is appended to the whole expression, so it cannot be combined
    // with the wrapper.
    if (type === 'sum' && !column.params?.emptyAsNull && layerFillsEmptyBuckets(layer)) {
      if (column.filter?.query) return;
      return { template: `COALESCE(${template}, 0)` };
    }
    return { template };
  };
