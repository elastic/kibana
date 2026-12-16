/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { IndexPattern } from '../types';
import type { FormBasedLayer, GenericIndexPatternColumn } from '../datasources/types';
import { generateEsqlQuery } from './generate_esql_query';
import { defaultUiSettingsGet } from './__mocks__/ui_settings';
import { mockDateRange, mockIndexPattern, mockLayer } from './__mocks__/esql_query_mocks';

const mockUiSettings = { get: defaultUiSettingsGet } as unknown as Parameters<
  typeof generateEsqlQuery
>[3];

const countColumn = {
  operationType: 'count',
  sourceField: '___records___',
  isBucketed: false,
  label: 'Count',
  dataType: 'number',
} as unknown as GenericIndexPatternColumn;

const convert = ({ title, fields }: { title: string; fields: Array<Record<string, unknown>> }) => {
  const result = generateEsqlQuery(
    [['col1', countColumn]],
    mockLayer as unknown as FormBasedLayer,
    { ...mockIndexPattern, title, fields } as unknown as IndexPattern,
    mockUiSettings,
    mockDateRange,
    new Date('2021-01-02T00:00:00.000Z')
  );
  return result.success ? result.esql : result.reason;
};

describe('generateEsqlQuery source command', () => {
  it('uses TS for a time series dimension field', () => {
    expect(
      convert({ title: 'metrics-*', fields: [{ name: 'host', timeSeriesDimension: true }] })
    ).toMatch(/^TS metrics-\*/);
  });

  it('uses TS for a time series metric field', () => {
    expect(
      convert({ title: 'metrics-*', fields: [{ name: 'cpu', timeSeriesMetric: 'gauge' }] })
    ).toMatch(/^TS metrics-\*/);
  });

  it('uses FROM when no field is a time series field', () => {
    expect(convert({ title: 'logs-*', fields: [{ name: 'message' }] })).toMatch(/^FROM logs-\*/);
  });

  it('uses FROM for an overly broad index pattern even with time series fields', () => {
    expect(convert({ title: '*', fields: [{ name: 'host', timeSeriesDimension: true }] })).toMatch(
      /^FROM \*/
    );
  });
});
