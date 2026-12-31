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
import { createEsqlConversionCaseContext, ESQL_CONVERSION_SPARSE_LOGS_RANGE } from './fixtures';

/**
 * Datasets whose time field is `@timestamp`: the time range is applied by the request filter
 * (no WHERE with ?_tstart/?_tend) and date histograms use TBUCKET instead of BUCKET.
 */
export const buildAtTimestampCases = (): EsqlConversionCase[] => {
  const { logsAtTimestamp, logsAtTimestampFrom } = createEsqlConversionCaseContext();

  return [
    {
      group: 'at_timestamp',
      dataset: logsAtTimestamp,
      description: '@timestamp: count of records has no time range WHERE',
      columns: { col1: count() },
      columnOrder: ['col1'],
      expected: {
        success: true,
        esql: `${logsAtTimestampFrom} | STATS COUNT(*)`,
        columnNames: ['COUNT(*)'],
        expectedSourceIds: { 'COUNT(*)': ['col1'] },
      },
    },
    {
      group: 'at_timestamp',
      dataset: logsAtTimestamp,
      description: '@timestamp: date histogram (auto interval) uses TBUCKET',
      columns: {
        col1: dateHistogram('@timestamp', { interval: 'auto' }),
        col2: count(),
      },
      columnOrder: ['col1', 'col2'],
      expected: {
        success: true,
        esql: `${logsAtTimestampFrom} | STATS COUNT(*) BY TBUCKET(100)`,
        columnNames: ['COUNT(*)', 'TBUCKET(100)'],
        expectedSourceIds: { 'COUNT(*)': ['col2'], 'TBUCKET(100)': ['col1'] },
      },
    },
    {
      group: 'at_timestamp',
      dataset: logsAtTimestamp,
      description: '@timestamp: date histogram (fixed interval) uses TBUCKET',
      columns: {
        col1: dateHistogram('@timestamp', { interval: '1d' }),
        col2: metric('average', 'bytes'),
      },
      columnOrder: ['col1', 'col2'],
      expected: {
        success: true,
        esql: `${logsAtTimestampFrom} | STATS AVG(bytes) BY TBUCKET(1 day)`,
        columnNames: ['AVG(bytes)', 'TBUCKET(1 day)'],
        expectedSourceIds: { 'AVG(bytes)': ['col2'], 'TBUCKET(1 day)': ['col1'] },
      },
    },
    {
      group: 'at_timestamp',
      dataset: logsAtTimestamp,
      description:
        '@timestamp: date histogram (auto interval) with include empty rows uses TBUCKET',
      columns: {
        col1: dateHistogram('@timestamp', { interval: 'auto', includeEmptyRows: true }),
        col2: count(),
      },
      columnOrder: ['col1', 'col2'],
      dateRange: ESQL_CONVERSION_SPARSE_LOGS_RANGE,
      expected: {
        success: true,
        expectedEmptyBucketRow: { 'COUNT(*)': 0 },
        forbiddenRow: { 'COUNT(*)': null },
        esql: `${logsAtTimestampFrom} | STATS COUNT(*) BY time_bucket = TBUCKET(100, ?_tstart, ?_tend, {"include_empty_buckets": TRUE})`,
        columnNames: ['COUNT(*)', 'time_bucket'],
        expectedSourceIds: { 'COUNT(*)': ['col2'], time_bucket: ['col1'] },
      },
    },
    {
      group: 'at_timestamp',
      dataset: logsAtTimestamp,
      description:
        '@timestamp: date histogram (fixed interval) with include empty rows uses BUCKET because TBUCKET rejects a span with from/to',
      columns: {
        col1: dateHistogram('@timestamp', { interval: '1d', includeEmptyRows: true }),
        col2: metric('average', 'bytes'),
      },
      columnOrder: ['col1', 'col2'],
      dateRange: ESQL_CONVERSION_SPARSE_LOGS_RANGE,
      expected: {
        success: true,
        expectedEmptyBucketRow: { 'AVG(bytes)': null },
        esql: `${logsAtTimestampFrom} | STATS AVG(bytes) BY @timestamp = BUCKET(@timestamp, 1 day, ?_tstart, ?_tend, {"include_empty_buckets": TRUE})`,
        columnNames: ['AVG(bytes)', '@timestamp'],
        expectedSourceIds: { 'AVG(bytes)': ['col2'], '@timestamp': ['col1'] },
      },
    },
    {
      group: 'at_timestamp',
      dataset: logsAtTimestamp,
      description: '@timestamp: top values with other bucket keep the top-N subquery in range',
      // Over the full sample range the top 3 hosts by average bytes are artifacts.elastic.co,
      // cdn.elastic-elastic-elastic.org and www.elastic.co. In this week elastic-elastic-elastic.org
      // outranks www.elastic.co, so Other is www.elastic.co only if the request filter also
      // reaches the `IN (FROM ...)` subquery; otherwise Other would be elastic-elastic-elastic.org.
      dateRange: { fromDate: '2023-04-23T00:00:00.000Z', toDate: '2023-04-30T00:00:00.000Z' },
      columns: {
        col1: terms('host.keyword', {
          size: 3,
          orderBy: { type: 'column', columnId: 'col2' },
          orderDirection: 'desc',
          otherBucket: true,
        }),
        col2: metric('average', 'bytes'),
      },
      columnOrder: ['col1', 'col2'],
      expected: {
        success: true,
        esql: `${logsAtTimestampFrom} | WHERE host.keyword IS NOT NULL | EVAL key_host_keyword = CASE(host.keyword IN (${logsAtTimestampFrom} | WHERE host.keyword IS NOT NULL | STATS rank_host_keyword = AVG(bytes) BY host.keyword | SORT rank_host_keyword DESC, host.keyword ASC | LIMIT 3 | KEEP host.keyword), host.keyword, NULL) | STATS AVG(bytes) BY key_host_keyword | EVAL named_host_keyword = CASE(key_host_keyword IS NULL, 0::LONG, 1::LONG) | SORT named_host_keyword DESC, \`AVG(bytes)\` DESC, key_host_keyword ASC | LIMIT 4 | EVAL host.keyword = COALESCE(TO_STRING(key_host_keyword), "Other"::KEYWORD) | DROP named_host_keyword, key_host_keyword`,
        columnNames: ['AVG(bytes)', 'host.keyword'],
        expectedSourceIds: { 'AVG(bytes)': ['col2'], 'host.keyword': ['col1'] },
        // 576 www.elastic.co documents in the range.
        expectedLastRow: { 'host.keyword': 'Other', 'AVG(bytes)': 5196.40625 },
      },
    },
    {
      group: 'at_timestamp',
      dataset: logsAtTimestamp,
      description: '@timestamp: terms above a date histogram',
      columns: {
        col1: terms('host.keyword', {
          size: 5,
          orderBy: { type: 'column', columnId: 'col3' },
          orderDirection: 'desc',
        }),
        col2: dateHistogram('@timestamp', { interval: '1d' }),
        col3: metric('average', 'bytes'),
      },
      columnOrder: ['col1', 'col2', 'col3'],
      expected: {
        success: true,
        esql: `${logsAtTimestampFrom} | WHERE host.keyword IN (${logsAtTimestampFrom} | WHERE host.keyword IS NOT NULL | STATS rank_host_keyword = AVG(bytes) BY host.keyword | SORT rank_host_keyword DESC, host.keyword ASC | LIMIT 5 | KEEP host.keyword) | INLINE STATS rank_host_keyword = AVG(bytes) BY host.keyword | STATS AVG(bytes) BY rank_host_keyword, host.keyword, TBUCKET(1 day) | SORT rank_host_keyword DESC, host.keyword ASC, \`TBUCKET(1 day)\` ASC | DROP rank_host_keyword`,
        columnNames: ['AVG(bytes)', 'host.keyword', 'TBUCKET(1 day)'],
        expectedSourceIds: {
          'AVG(bytes)': ['col3'],
          'host.keyword': ['col1'],
          'TBUCKET(1 day)': ['col2'],
        },
      },
    },
  ];
};
