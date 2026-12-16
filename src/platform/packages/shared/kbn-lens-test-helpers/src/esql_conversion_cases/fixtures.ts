/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { EsqlConversionCase, EsqlConversionDataset, EsqlConversionDatasetId } from './types';

export const ESQL_CONVERSION_DATASETS: Record<EsqlConversionDatasetId, EsqlConversionDataset> = {
  ecommerce: {
    id: 'ecommerce',
    index: 'ft_ecommerce',
    timeField: 'order_date',
    fieldTypes: {
      order_date: 'date',
      taxful_total_price: 'number',
      total_quantity: 'number',
      'products.base_price': 'number',
      customer_id: 'string',
      'category.keyword': 'string',
    },
  },
  logs: {
    id: 'logs',
    index: 'kibana_sample_data_logstsdb',
    timeField: 'timestamp',
    fieldTypes: {
      timestamp: 'date',
      bytes: 'number',
      memory: 'number',
      'host.keyword': 'string',
      'machine.os.keyword': 'string',
      'geo.src': 'string',
      'geo.dest': 'string',
      'agent.keyword': 'string',
    },
  },
  // Same index as `logs`, but addressed through its real `@timestamp` field instead of the
  // `timestamp` alias. Lens only drops the time range WHERE and emits TBUCKET for `@timestamp`.
  logsAtTimestamp: {
    id: 'logsAtTimestamp',
    index: 'kibana_sample_data_logstsdb',
    timeField: '@timestamp',
    fieldTypes: {
      '@timestamp': 'date',
      bytes: 'number',
      memory: 'number',
      'host.keyword': 'string',
      'machine.os.keyword': 'string',
      'geo.src': 'string',
      'geo.dest': 'string',
      'agent.keyword': 'string',
    },
  },
  // The sample logs index is a time series (TSDB) index, so this dataset converts with TS.
  logsTimeSeries: {
    id: 'logsTimeSeries',
    index: 'kibana_sample_data_logstsdb',
    timeField: '@timestamp',
    timeSeries: true,
    fieldTypes: {
      '@timestamp': 'date',
      bytes: 'number',
      memory: 'number',
      'host.keyword': 'string',
      request: 'string',
    },
  },
};

export const ESQL_CONVERSION_DATE_RANGE = {
  fromDate: '2023-04-16T00:00:00.000Z',
  toDate: '2023-06-16T00:00:00.000Z',
} as const;

export const ESQL_CONVERSION_NOW = new Date('2023-06-16T00:00:00.000Z');

export const createEsqlConversionUiSettings = () => ({
  get: <T = unknown>(key: string): T => {
    const settings: Record<string, unknown> = {
      dateFormat: 'MMM D, YYYY @ HH:mm:ss.SSS',
      'dateFormat:scaled': [[]],
      'dateFormat:tz': 'UTC',
      'histogram:barTarget': 50,
      'histogram:maxBars': 100,
    };
    return settings[key] as T;
  },
});

export const createEsqlConversionIndexPattern = (dataset: EsqlConversionDataset) => ({
  id: dataset.index,
  title: dataset.index,
  timeFieldName: dataset.timeField,
  // `request` is the time_series_dimension of the sample logs TSDB index.
  fields: dataset.timeSeries
    ? [{ name: 'request', type: 'string', timeSeriesDimension: true }]
    : [],
  getFieldByName: (fieldName: string) => {
    const type = dataset.fieldTypes[fieldName];
    if (!type) return undefined;
    return { name: fieldName, displayName: fieldName, type };
  },
  getFormatterForField: () => ({ convertToText: (value: unknown) => String(value) }),
});

export const createEsqlConversionInput = (conversionCase: EsqlConversionCase) => {
  const columns = conversionCase.columns;

  return {
    esAggEntries: conversionCase.columnOrder.map(
      (columnId) => [columnId, columns[columnId]] as const
    ),
    layer: {
      indexPatternId: conversionCase.dataset.index,
      columns,
      columnOrder: [...conversionCase.columnOrder],
      sampling: conversionCase.sampling,
    },
    indexPattern: createEsqlConversionIndexPattern(conversionCase.dataset),
    uiSettings: createEsqlConversionUiSettings(),
    dateRange: conversionCase.omitDateRange
      ? { fromDate: undefined, toDate: undefined }
      : ESQL_CONVERSION_DATE_RANGE,
    now: ESQL_CONVERSION_NOW,
    columnRoles: conversionCase.columnRoles ? { ...conversionCase.columnRoles } : undefined,
  };
};

export const createEsqlConversionCaseContext = () => {
  const ecommerce = ESQL_CONVERSION_DATASETS.ecommerce;
  const logs = ESQL_CONVERSION_DATASETS.logs;
  const logsAtTimestamp = ESQL_CONVERSION_DATASETS.logsAtTimestamp;
  const logsTimeSeries = ESQL_CONVERSION_DATASETS.logsTimeSeries;
  const ecommerceWithoutTimeField: EsqlConversionDataset = {
    ...ecommerce,
    timeField: undefined,
  };

  return {
    ecommerce,
    ecommerceWithoutTimeField,
    logs,
    ecommerceFrom: `FROM ${ecommerce.index}`,
    ecommerceWhere: `WHERE ${ecommerce.timeField} >= ?_tstart AND ${ecommerce.timeField} <= ?_tend`,
    logsFrom: `FROM ${logs.index}`,
    logsAtTimestamp,
    logsTimeSeries,
    logsTimeSeriesFrom: `TS ${logsTimeSeries.index}`,
    logsTimeSeriesSubqueryFrom: `FROM ${logsTimeSeries.index}`,
    // No WHERE counterpart: the request-level time filter covers `@timestamp` datasets.
    logsAtTimestampFrom: `FROM ${logsAtTimestamp.index}`,
    logsWhere: `WHERE ${logs.timeField} >= ?_tstart AND ${logs.timeField} <= ?_tend`,
  };
};
