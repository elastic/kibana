/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ReportingAPIClient } from '../../reporting_api_client';
import { getSearchCsvJobParams } from './get_search_csv_job_params';

const apiClient = {
  getDecoratedJobParams: jest.fn((params) => params),
} as unknown as ReportingAPIClient;

describe('getSearchCsvJobParams', () => {
  it('uses csv_v2 with the locator params', () => {
    const locatorParams = [{ id: 'DISCOVER_APP_LOCATOR', version: 'test', params: {} }];

    const { reportType, decoratedJobParams } = getSearchCsvJobParams({
      apiClient,
      searchModeParams: { reportType: 'csv_v2', locatorParams },
      title: 'title',
    });

    expect(reportType).toBe('csv_v2');
    expect(decoratedJobParams).toEqual({ title: 'title', objectType: 'search', locatorParams });
  });

  it('uses csv_searchsource with the search source and the columns', () => {
    const { reportType, decoratedJobParams } = getSearchCsvJobParams({
      apiClient,
      searchModeParams: { reportType: 'csv_searchsource', searchSource: {}, columns: ['a'] },
      title: 'title',
    });

    expect(reportType).toBe('csv_searchsource');
    expect(decoratedJobParams).toEqual({
      title: 'title',
      objectType: 'search',
      searchSource: {},
      columns: ['a'],
    });
  });
});
