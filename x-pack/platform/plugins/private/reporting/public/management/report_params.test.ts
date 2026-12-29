/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import rison from '@kbn/rison';
import type { ReportingAPIClient } from '@kbn/reporting-public';
import { getReportParams } from './report_params';

const apiClient = {
  getDecoratedJobParams: jest.fn((params) => params),
} as unknown as ReportingAPIClient;

const locatorParams = [
  {
    id: 'DISCOVER_APP_LOCATOR',
    version: 'test',
    params: { timeRange: { from: 'now-15m', to: 'now' } },
  },
];

const sharingData = {
  isTextBased: false,
  title: 'test',
  columns: ['message'],
  locatorParams,
  getSearchSource: jest.fn(() => ({ query: { query: '', language: 'kuery' } })),
};

// The server validates the job params with a strict schema, so there can not be other keys than the ones it
// allows, such as the report type
const expectedCommonParams = { objectType: 'search', title: 'test' };

describe('getReportParams for Discover CSV', () => {
  const getParams = (reportTypeId: 'csv_searchsource' | 'csv_v2') =>
    rison.decode(
      getReportParams({ apiClient, reportTypeId, objectType: 'search', sharingData, title: 'test' })
    ) as Record<string, unknown>;

  beforeEach(() => {
    sharingData.getSearchSource.mockClear();
  });

  it('keeps describing csv_searchsource schedules with a search source, such as when editing an existing one', () => {
    const params = getParams('csv_searchsource');

    expect(params).toEqual({
      ...expectedCommonParams,
      columns: ['message'],
      searchSource: { query: { query: '', language: 'kuery' } },
    });
    expect(sharingData.getSearchSource).toHaveBeenCalledWith(
      expect.objectContaining({ absoluteTime: false })
    );
  });

  it('describes csv_v2 schedules with locator params and a relative time range', () => {
    const params = getParams('csv_v2');

    expect(params).toEqual({ ...expectedCommonParams, locatorParams });
    expect(sharingData.getSearchSource).not.toHaveBeenCalled();
  });
});
