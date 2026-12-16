/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { EsqlConversionCase } from './types';
import { count, dateHistogram, metric, terms } from './columns';
import { createEsqlConversionCaseContext } from './fixtures';

/** Data views over a time series (TSDB) index start the converted query with TS, not FROM. */
export const buildTimeSeriesCases = (): EsqlConversionCase[] => {
  const { logsTimeSeries, logsTimeSeriesFrom, logsTimeSeriesSubqueryFrom } =
    createEsqlConversionCaseContext();

  return [
    {
      group: 'time_series',
      dataset: logsTimeSeries,
      description: 'time series: average of a numeric field uses TS',
      columns: { col1: metric('average', 'bytes') },
      columnOrder: ['col1'],
      expected: {
        success: true,
        esql: `${logsTimeSeriesFrom} | STATS AVG(bytes)`,
        columnNames: ['AVG(bytes)'],
        expectedSourceIds: { 'AVG(bytes)': ['col1'] },
      },
    },
    {
      group: 'time_series',
      dataset: logsTimeSeries,
      description: 'time series: date histogram (auto interval) uses TS and TBUCKET',
      columns: {
        col1: dateHistogram('@timestamp', { interval: 'auto' }),
        col2: count(),
      },
      columnOrder: ['col1', 'col2'],
      expected: {
        success: true,
        esql: `${logsTimeSeriesFrom} | STATS COUNT(*) BY TBUCKET(75)`,
        columnNames: ['COUNT(*)', 'TBUCKET(75)'],
        expectedSourceIds: { 'COUNT(*)': ['col2'], 'TBUCKET(75)': ['col1'] },
      },
    },
    {
      group: 'time_series',
      dataset: logsTimeSeries,
      description: 'time series: top values with other bucket keep FROM in the subquery',
      columns: {
        col1: terms('host.keyword', { size: 3, otherBucket: true }),
        col2: metric('average', 'bytes'),
      },
      columnOrder: ['col1', 'col2'],
      expected: {
        success: true,
        esql: `${logsTimeSeriesFrom} | WHERE host.keyword IS NOT NULL | EVAL key_host_keyword = CASE(host.keyword IN (${logsTimeSeriesSubqueryFrom} | WHERE host.keyword IS NOT NULL | STATS COUNT(*) BY host.keyword | SORT host.keyword ASC | LIMIT 3 | KEEP host.keyword), host.keyword, NULL) | STATS AVG(bytes) BY key_host_keyword | EVAL named_host_keyword = CASE(key_host_keyword IS NULL, 0::LONG, 1::LONG) | SORT named_host_keyword DESC, key_host_keyword ASC | LIMIT 4 | EVAL host.keyword = COALESCE(TO_STRING(key_host_keyword), "Other"::KEYWORD) | DROP named_host_keyword, key_host_keyword`,
        columnNames: ['AVG(bytes)', 'host.keyword'],
        expectedSourceIds: { 'AVG(bytes)': ['col2'], 'host.keyword': ['col1'] },
        expectedLastRow: { 'host.keyword': 'Other' },
      },
    },
  ];
};
