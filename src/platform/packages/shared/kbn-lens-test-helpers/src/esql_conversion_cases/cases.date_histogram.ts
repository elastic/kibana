/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { EsqlConversionCase, EsqlConversionDataset } from './types';
import { count, dateHistogram, metric, terms } from './columns';
import { createEsqlConversionCaseContext, ESQL_CONVERSION_SPARSE_LOGS_RANGE } from './fixtures';

export const buildDateHistogramCases = (): EsqlConversionCase[] => {
  const { ecommerce, ecommerceFrom, ecommerceWhere, logs, logsFrom, logsWhere } =
    createEsqlConversionCaseContext();
  const ecommerceWithHyphenatedDateField: EsqlConversionDataset = {
    ...ecommerce,
    timeField: 'order-date',
    fieldTypes: { ...ecommerce.fieldTypes, 'order-date': 'date' },
  };

  return [
    {
      group: 'date_histogram',
      dataset: ecommerce,
      description: 'date histogram (auto interval) with count',
      columns: {
        col1: dateHistogram('order_date', { interval: 'auto' }),
        col2: count(),
      },
      columnOrder: ['col1', 'col2'],
      expected: {
        success: true,
        esql: `${ecommerceFrom} | ${ecommerceWhere} | STATS COUNT(*) BY order_date = BUCKET(order_date, 100, ?_tstart, ?_tend)`,
        columnNames: ['COUNT(*)', 'order_date'],
        expectedSourceIds: {
          'COUNT(*)': ['col2'],
          order_date: ['col1'],
        },
      },
    },
    {
      group: 'date_histogram',
      dataset: ecommerce,
      description: 'date histogram (fixed interval) with average',
      columns: {
        col1: dateHistogram('order_date', { interval: '1h' }),
        col2: metric('average', 'taxful_total_price'),
      },
      columnOrder: ['col1', 'col2'],
      expected: {
        success: true,
        esql: `${ecommerceFrom} | ${ecommerceWhere} | STATS AVG(taxful_total_price) BY BUCKET(order_date, 1 hour)`,
        columnNames: ['AVG(taxful_total_price)', 'BUCKET(order_date, 1 hour)'],
        expectedSourceIds: {
          'AVG(taxful_total_price)': ['col2'],
          'BUCKET(order_date, 1 hour)': ['col1'],
        },
      },
    },
    {
      group: 'date_histogram',
      dataset: ecommerce,
      description: 'date histogram falls back to auto when interval param is missing',
      columns: {
        col1: dateHistogram('order_date', {}),
        col2: count(),
      },
      columnOrder: ['col1', 'col2'],
      expected: {
        success: true,
        esql: `${ecommerceFrom} | ${ecommerceWhere} | STATS COUNT(*) BY order_date = BUCKET(order_date, 100, ?_tstart, ?_tend)`,
        columnNames: ['COUNT(*)', 'order_date'],
        expectedSourceIds: {
          'COUNT(*)': ['col2'],
          order_date: ['col1'],
        },
      },
    },
    {
      group: 'date_histogram',
      dataset: ecommerce,
      description: 'date histogram (auto interval) falls back to 1 hour without a date range',
      columns: {
        col1: dateHistogram('order_date', { interval: 'auto' }),
        col2: count(),
      },
      columnOrder: ['col1', 'col2'],
      omitDateRange: true,
      expected: {
        success: true,
        esql: `${ecommerceFrom} | ${ecommerceWhere} | STATS COUNT(*) BY BUCKET(order_date, 1 hour)`,
        columnNames: ['COUNT(*)', 'BUCKET(order_date, 1 hour)'],
        expectedSourceIds: {
          'COUNT(*)': ['col2'],
          'BUCKET(order_date, 1 hour)': ['col1'],
        },
      },
    },
    {
      group: 'date_histogram',
      dataset: ecommerce,
      description: 'date histogram (fixed 30m interval) with count',
      columns: {
        col1: dateHistogram('order_date', { interval: '30m' }),
        col2: count(),
      },
      columnOrder: ['col1', 'col2'],
      expected: {
        success: true,
        esql: `${ecommerceFrom} | ${ecommerceWhere} | STATS COUNT(*) BY BUCKET(order_date, 30 minutes)`,
        columnNames: ['COUNT(*)', 'BUCKET(order_date, 30 minutes)'],
        expectedSourceIds: {
          'COUNT(*)': ['col2'],
          'BUCKET(order_date, 30 minutes)': ['col1'],
        },
      },
    },
    {
      group: 'date_histogram',
      dataset: ecommerce,
      description: 'date histogram (fixed 1d interval) with count',
      columns: {
        col1: dateHistogram('order_date', { interval: '1d' }),
        col2: count(),
      },
      columnOrder: ['col1', 'col2'],
      expected: {
        success: true,
        esql: `${ecommerceFrom} | ${ecommerceWhere} | STATS COUNT(*) BY BUCKET(order_date, 1 day)`,
        columnNames: ['COUNT(*)', 'BUCKET(order_date, 1 day)'],
        expectedSourceIds: {
          'COUNT(*)': ['col2'],
          'BUCKET(order_date, 1 day)': ['col1'],
        },
      },
    },
    {
      group: 'date_histogram',
      dataset: ecommerce,
      description: 'date histogram with drop partial buckets preserves the flag',
      columns: {
        col1: dateHistogram('order_date', { interval: 'auto', dropPartials: true }),
        col2: count(),
      },
      columnOrder: ['col1', 'col2'],
      expected: {
        success: true,
        esql: `${ecommerceFrom} | ${ecommerceWhere} | STATS COUNT(*) BY order_date = BUCKET(order_date, 100, ?_tstart, ?_tend)`,
        columnNames: ['COUNT(*)', 'order_date'],
        expectedSourceIds: {
          'COUNT(*)': ['col2'],
          order_date: ['col1'],
        },
        expectedDropPartials: { order_date: true },
      },
    },
    {
      group: 'date_histogram',
      dataset: ecommerce,
      description: 'date histogram (auto interval) with include empty rows and Count showing zeros',
      columns: {
        col1: dateHistogram('order_date', { interval: 'auto', includeEmptyRows: true }),
        col2: count(),
      },
      columnOrder: ['col1', 'col2'],
      expected: {
        success: true,
        expectedEmptyBucketRow: { 'COUNT(*)': 0 },
        forbiddenRow: { 'COUNT(*)': null },
        esql: `${ecommerceFrom} | ${ecommerceWhere} | STATS COUNT(*) BY order_date = BUCKET(order_date, 100, ?_tstart, ?_tend, {"include_empty_buckets": TRUE})`,
        columnNames: ['COUNT(*)', 'order_date'],
        expectedSourceIds: {
          'COUNT(*)': ['col2'],
          order_date: ['col1'],
        },
      },
    },
    {
      group: 'date_histogram',
      dataset: ecommerce,
      description:
        'date histogram (fixed interval) with include empty rows and Count showing zeros',
      columns: {
        col1: dateHistogram('order_date', { interval: '1h', includeEmptyRows: true }),
        col2: count(),
      },
      columnOrder: ['col1', 'col2'],
      expected: {
        success: true,
        expectedEmptyBucketRow: { 'COUNT(*)': 0 },
        forbiddenRow: { 'COUNT(*)': null },
        esql: `${ecommerceFrom} | ${ecommerceWhere} | STATS COUNT(*) BY order_date = BUCKET(order_date, 1 hour, ?_tstart, ?_tend, {"include_empty_buckets": TRUE})`,
        columnNames: ['COUNT(*)', 'order_date'],
        expectedSourceIds: {
          'COUNT(*)': ['col2'],
          order_date: ['col1'],
        },
      },
    },
    {
      group: 'date_histogram',
      dataset: ecommerce,
      description:
        'include empty rows with Count hiding zero values returns null for empty buckets',
      columns: {
        col1: dateHistogram('order_date', { interval: '1d', includeEmptyRows: true }),
        col2: count({ params: { emptyAsNull: true } }),
      },
      columnOrder: ['col1', 'col2'],
      expected: {
        success: true,
        expectedEmptyBucketRow: { 'CASE(COUNT(*) == 0, NULL, COUNT(*))': null },
        forbiddenRow: { 'CASE(COUNT(*) == 0, NULL, COUNT(*))': 0 },
        esql: `${ecommerceFrom} | ${ecommerceWhere} | STATS CASE(COUNT(*) == 0, NULL, COUNT(*)) BY order_date = BUCKET(order_date, 1 day, ?_tstart, ?_tend, {"include_empty_buckets": TRUE})`,
        columnNames: ['CASE(COUNT(*) == 0, NULL, COUNT(*))', 'order_date'],
        expectedSourceIds: {
          'CASE(COUNT(*) == 0, NULL, COUNT(*))': ['col2'],
          order_date: ['col1'],
        },
      },
    },
    {
      group: 'date_histogram',
      dataset: ecommerce,
      description: 'include empty rows with Sum showing zeros coalesces empty buckets to 0',
      columns: {
        col1: dateHistogram('order_date', { interval: '1d', includeEmptyRows: true }),
        col2: metric('sum', 'taxful_total_price', { params: { emptyAsNull: false } }),
      },
      columnOrder: ['col1', 'col2'],
      expected: {
        success: true,
        expectedEmptyBucketRow: { 'COALESCE(SUM(taxful_total_price), 0)': 0 },
        forbiddenRow: { 'COALESCE(SUM(taxful_total_price), 0)': null },
        esql: `${ecommerceFrom} | ${ecommerceWhere} | STATS COALESCE(SUM(taxful_total_price), 0) BY order_date = BUCKET(order_date, 1 day, ?_tstart, ?_tend, {"include_empty_buckets": TRUE})`,
        columnNames: ['COALESCE(SUM(taxful_total_price), 0)', 'order_date'],
        expectedSourceIds: {
          'COALESCE(SUM(taxful_total_price), 0)': ['col2'],
          order_date: ['col1'],
        },
      },
    },
    {
      group: 'date_histogram',
      dataset: ecommerce,
      description: 'include empty rows with Sum hiding zero values keeps null for empty buckets',
      columns: {
        col1: dateHistogram('order_date', { interval: '1d', includeEmptyRows: true }),
        col2: metric('sum', 'taxful_total_price', { params: { emptyAsNull: true } }),
      },
      columnOrder: ['col1', 'col2'],
      expected: {
        success: true,
        expectedEmptyBucketRow: { 'SUM(taxful_total_price)': null },
        esql: `${ecommerceFrom} | ${ecommerceWhere} | STATS SUM(taxful_total_price) BY order_date = BUCKET(order_date, 1 day, ?_tstart, ?_tend, {"include_empty_buckets": TRUE})`,
        columnNames: ['SUM(taxful_total_price)', 'order_date'],
        expectedSourceIds: {
          'SUM(taxful_total_price)': ['col2'],
          order_date: ['col1'],
        },
      },
    },
    {
      group: 'date_histogram',
      dataset: ecommerce,
      description: 'include empty rows with a filtered Count hiding zero values is not convertible',
      columns: {
        col1: dateHistogram('order_date', { interval: '1d', includeEmptyRows: true }),
        col2: count({
          params: { emptyAsNull: true },
          filter: { language: 'kuery', query: 'taxful_total_price >= 20' },
        }),
      },
      columnOrder: ['col1', 'col2'],
      expected: { success: false, reason: 'include_empty_rows_filtered_metric_not_supported' },
    },
    {
      group: 'date_histogram',
      dataset: ecommerce,
      description: 'include empty rows with a filtered Sum showing zeros is not convertible',
      columns: {
        col1: dateHistogram('order_date', { interval: '1d', includeEmptyRows: true }),
        col2: metric('sum', 'taxful_total_price', {
          params: { emptyAsNull: false },
          filter: { language: 'kuery', query: 'taxful_total_price >= 20' },
        }),
      },
      columnOrder: ['col1', 'col2'],
      expected: { success: false, reason: 'include_empty_rows_filtered_metric_not_supported' },
    },
    {
      group: 'date_histogram',
      dataset: logs,
      description: 'terms above a date histogram with include empty rows',
      columns: {
        col1: terms('host.keyword', {
          size: 2,
          orderBy: { type: 'column', columnId: 'col3' },
          orderDirection: 'desc',
        }),
        col2: dateHistogram('timestamp', { interval: '1d', includeEmptyRows: true }),
        col3: metric('average', 'bytes'),
      },
      columnOrder: ['col1', 'col2', 'col3'],
      dateRange: ESQL_CONVERSION_SPARSE_LOGS_RANGE,
      expected: {
        success: true,
        expectedEmptyBucketRow: { 'AVG(bytes)': null },
        esql: `${logsFrom} | ${logsWhere} | WHERE host.keyword IN (${logsFrom} | ${logsWhere} | WHERE host.keyword IS NOT NULL | STATS rank_host_keyword = AVG(bytes) BY host.keyword | SORT rank_host_keyword DESC, host.keyword ASC | LIMIT 2 | KEEP host.keyword) | INLINE STATS rank_host_keyword = AVG(bytes) BY host.keyword | STATS AVG(bytes) BY rank_host_keyword, host.keyword, timestamp = BUCKET(timestamp, 1 day, ?_tstart, ?_tend, {"include_empty_buckets": TRUE}) | SORT rank_host_keyword DESC, host.keyword ASC, timestamp ASC | DROP rank_host_keyword`,
        columnNames: ['AVG(bytes)', 'host.keyword', 'timestamp'],
        expectedSourceIds: {
          'AVG(bytes)': ['col3'],
          'host.keyword': ['col1'],
          timestamp: ['col2'],
        },
      },
    },
    {
      group: 'date_histogram',
      dataset: ecommerce,
      description: 'include empty rows with Unique count showing zeros',
      columns: {
        col1: dateHistogram('order_date', { interval: '1d', includeEmptyRows: true }),
        col2: {
          operationType: 'unique_count',
          sourceField: 'customer_id',
          label: 'Unique count of customer_id',
          dataType: 'number',
          isBucketed: false,
          params: { emptyAsNull: false },
        },
      },
      columnOrder: ['col1', 'col2'],
      expected: {
        success: true,
        expectedEmptyBucketRow: { 'COUNT_DISTINCT(customer_id)': 0 },
        forbiddenRow: { 'COUNT_DISTINCT(customer_id)': null },
        esql: `${ecommerceFrom} | ${ecommerceWhere} | STATS COUNT_DISTINCT(customer_id) BY order_date = BUCKET(order_date, 1 day, ?_tstart, ?_tend, {"include_empty_buckets": TRUE})`,
        columnNames: ['COUNT_DISTINCT(customer_id)', 'order_date'],
        expectedSourceIds: { 'COUNT_DISTINCT(customer_id)': ['col2'], order_date: ['col1'] },
      },
    },
    {
      group: 'date_histogram',
      dataset: ecommerce,
      description: 'include empty rows with a filtered Count showing zeros',
      columns: {
        col1: dateHistogram('order_date', { interval: '1d', includeEmptyRows: true }),
        col2: count({
          params: { emptyAsNull: false },
          filter: { language: 'kuery', query: 'taxful_total_price >= 20' },
        }),
      },
      columnOrder: ['col1', 'col2'],
      expected: {
        success: true,
        expectedEmptyBucketRow: { 'COUNT(*) WHERE KQL("taxful_total_price >= 20")': 0 },
        esql: `${ecommerceFrom} | ${ecommerceWhere} | STATS COUNT(*) WHERE KQL("taxful_total_price >= 20") BY order_date = BUCKET(order_date, 1 day, ?_tstart, ?_tend, {"include_empty_buckets": TRUE})`,
        columnNames: ['COUNT(*) WHERE KQL("taxful_total_price >= 20")', 'order_date'],
        expectedSourceIds: {
          'COUNT(*) WHERE KQL("taxful_total_price >= 20")': ['col2'],
          order_date: ['col1'],
        },
      },
    },
    {
      group: 'date_histogram',
      dataset: logs,
      description: 'terms above a date histogram with other bucket and include empty rows',
      columns: {
        col1: terms('host.keyword', {
          size: 2,
          orderBy: { type: 'column', columnId: 'col3' },
          orderDirection: 'desc',
          otherBucket: true,
        }),
        col2: dateHistogram('timestamp', { interval: '1d', includeEmptyRows: true }),
        col3: metric('average', 'bytes'),
      },
      columnOrder: ['col1', 'col2', 'col3'],
      dateRange: ESQL_CONVERSION_SPARSE_LOGS_RANGE,
      expected: {
        success: true,
        expectedEmptyBucketRow: { 'AVG(bytes)': null },
        esql: `${logsFrom} | ${logsWhere} | WHERE host.keyword IS NOT NULL | EVAL key_host_keyword = CASE(host.keyword IN (${logsFrom} | ${logsWhere} | WHERE host.keyword IS NOT NULL | STATS rank_host_keyword = AVG(bytes) BY host.keyword | SORT rank_host_keyword DESC, host.keyword ASC | LIMIT 2 | KEEP host.keyword), host.keyword, NULL) | INLINE STATS rank_host_keyword = AVG(bytes) BY key_host_keyword | STATS AVG(bytes) BY rank_host_keyword, key_host_keyword, timestamp = BUCKET(timestamp, 1 day, ?_tstart, ?_tend, {"include_empty_buckets": TRUE}) | EVAL named_host_keyword = CASE(key_host_keyword IS NULL, 0::LONG, 1::LONG) | SORT named_host_keyword DESC, rank_host_keyword DESC, key_host_keyword ASC, timestamp ASC | EVAL host.keyword = COALESCE(TO_STRING(key_host_keyword), "Other"::KEYWORD) | DROP named_host_keyword, key_host_keyword, rank_host_keyword`,
        columnNames: ['AVG(bytes)', 'timestamp', 'host.keyword'],
        expectedSourceIds: {
          'AVG(bytes)': ['col3'],
          'host.keyword': ['col1'],
          timestamp: ['col2'],
        },
      },
    },
    {
      group: 'date_histogram',
      dataset: logs,
      description: 'terms ranked by Count above a date histogram with include empty rows',
      columns: {
        col1: terms('host.keyword', {
          size: 2,
          orderBy: { type: 'column', columnId: 'col3' },
          orderDirection: 'desc',
        }),
        col2: dateHistogram('timestamp', { interval: '1d', includeEmptyRows: true }),
        col3: count({ params: { emptyAsNull: true } }),
      },
      columnOrder: ['col1', 'col2', 'col3'],
      dateRange: ESQL_CONVERSION_SPARSE_LOGS_RANGE,
      expected: {
        success: true,
        expectedEmptyBucketRow: { 'CASE(COUNT(*) == 0, NULL, COUNT(*))': null },
        forbiddenRow: { 'CASE(COUNT(*) == 0, NULL, COUNT(*))': 0 },
        esql: `${logsFrom} | ${logsWhere} | WHERE host.keyword IN (${logsFrom} | ${logsWhere} | WHERE host.keyword IS NOT NULL | STATS rank_host_keyword = CASE(COUNT(*) == 0, NULL, COUNT(*)) BY host.keyword | SORT rank_host_keyword DESC, host.keyword ASC | LIMIT 2 | KEEP host.keyword) | INLINE STATS rank_host_keyword = CASE(COUNT(*) == 0, NULL, COUNT(*)) BY host.keyword | STATS CASE(COUNT(*) == 0, NULL, COUNT(*)) BY rank_host_keyword, host.keyword, timestamp = BUCKET(timestamp, 1 day, ?_tstart, ?_tend, {"include_empty_buckets": TRUE}) | SORT rank_host_keyword DESC, host.keyword ASC, timestamp ASC | DROP rank_host_keyword`,
        columnNames: ['CASE(COUNT(*) == 0, NULL, COUNT(*))', 'host.keyword', 'timestamp'],
        expectedSourceIds: {
          'CASE(COUNT(*) == 0, NULL, COUNT(*))': ['col3'],
          'host.keyword': ['col1'],
          timestamp: ['col2'],
        },
      },
    },
    {
      group: 'date_histogram',
      dataset: ecommerceWithHyphenatedDateField,
      description: 'date histogram escapes a bucket alias that is not a bare identifier',
      columns: {
        col1: dateHistogram('order-date', { interval: 'auto' }),
        col2: count(),
      },
      columnOrder: ['col1', 'col2'],
      // The pinned ecommerce sample data has no synthetic `order-date` field.
      skipApiExecution: true,
      expected: {
        success: true,
        esql: `${ecommerceFrom} | WHERE \`order-date\` >= ?_tstart AND \`order-date\` <= ?_tend | STATS COUNT(*) BY \`order-date\` = BUCKET(\`order-date\`, 100, ?_tstart, ?_tend)`,
        columnNames: ['COUNT(*)', 'order-date'],
        expectedSourceIds: {
          'COUNT(*)': ['col2'],
          'order-date': ['col1'],
        },
      },
    },
  ];
};
