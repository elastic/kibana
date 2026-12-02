/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { from } from 'rxjs';
import moment from 'moment-timezone';
import type { MockedKeys } from '@kbn/utility-types-jest';
import type { Filter } from '@kbn/es-query';
import type { IAggConfigs } from '../../aggs';
import type { ISearchSource } from '../../search_source';
import { searchSourceCommonMock, searchSourceInstanceMock } from '../../search_source/mocks';
import type { DataView } from '@kbn/data-views-plugin/common';

import { handleRequest } from './request_handler';

jest.mock('../../tabify', () => ({
  tabifyAggResponse: jest.fn(),
}));

import { tabifyAggResponse } from '../../tabify';
import { of } from 'rxjs';
import { toArray } from 'rxjs';

describe('esaggs expression function - public', () => {
  let mockParams: MockedKeys<Parameters<typeof handleRequest>[0]>;

  beforeEach(() => {
    jest.clearAllMocks();

    searchSourceInstanceMock.fetch$ = jest.fn().mockReturnValue(
      of({
        rawResponse: {},
      })
    );

    mockParams = {
      abortSignal: jest.fn() as unknown as jest.Mocked<AbortSignal>,
      aggs: {
        aggs: [{ type: { name: 'terms', postFlightRequest: jest.fn().mockResolvedValue({}) } }],
        partialRows: false,
        setTimeRange: jest.fn(),
        toDsl: jest.fn().mockReturnValue({ aggs: {} }),
        onSearchRequestStart: jest.fn(),
        setTimeFields: jest.fn(),
        setForceNow: jest.fn(),
      } as unknown as jest.Mocked<IAggConfigs>,
      filters: undefined,
      indexPattern: { id: 'logstash-*' } as unknown as jest.Mocked<DataView>,
      inspectorAdapters: {},
      query: undefined,
      searchSessionId: 'abc123',
      searchSourceService: searchSourceCommonMock,
      disableWarningToasts: false,
      timeFields: ['@timestamp', 'utc_time'],
      timeRange: undefined,
    };
  });

  test('should create a new search source instance', async () => {
    await handleRequest(mockParams).toPromise();
    expect(mockParams.searchSourceService.create).toHaveBeenCalledTimes(1);
  });

  describe('sets the expected fields on search source', () => {
    let searchSource: MockedKeys<ISearchSource>;

    beforeEach(async () => {
      await handleRequest(mockParams).toPromise();
      searchSource = await mockParams.searchSourceService.create();
    });

    test('setField(index)', () => {
      expect(searchSource.setField).toHaveBeenCalledTimes(5);
      expect((searchSource.setField as jest.Mock).mock.calls[0]).toEqual([
        'index',
        mockParams.indexPattern,
      ]);
    });

    test('setField(size)', () => {
      expect(searchSource.setField).toHaveBeenCalledTimes(5);
      expect((searchSource.setField as jest.Mock).mock.calls[1]).toEqual(['size', 0]);
    });

    test('setField(aggs)', async () => {
      expect(searchSource.setField).toHaveBeenCalledTimes(5);
      expect((searchSource.setField as jest.Mock).mock.calls[2][1]).toEqual(mockParams.aggs);
    });

    test('setField(filter)', async () => {
      expect(searchSource.setField).toHaveBeenCalledTimes(5);
      expect((searchSource.setField as jest.Mock).mock.calls[3]).toEqual([
        'filter',
        mockParams.filters,
      ]);

      // make sure param is passed through
      jest.clearAllMocks();
      const mockFilters = [{ meta: {} }] as Filter[];
      await handleRequest({
        ...mockParams,
        filters: mockFilters,
      }).toPromise();
      searchSource = await mockParams.searchSourceService.create();
      expect((searchSource.setField as jest.Mock).mock.calls[3]).toEqual(['filter', mockFilters]);
    });

    test('setField(query)', async () => {
      expect(searchSource.setField).toHaveBeenCalledTimes(5);
      expect((searchSource.setField as jest.Mock).mock.calls[4]).toEqual([
        'query',
        mockParams.query,
      ]);

      // make sure param is passed through
      jest.clearAllMocks();
      const mockQuery = { query: 'foo', language: 'bar' };
      await handleRequest({
        ...mockParams,
        query: mockQuery,
      }).toPromise();
      searchSource = await mockParams.searchSourceService.create();
      expect((searchSource.setField as jest.Mock).mock.calls[4]).toEqual(['query', mockQuery]);
    });
  });

  test('calls searchSource.fetch', async () => {
    await handleRequest(mockParams).toPromise();
    const searchSource = await mockParams.searchSourceService.create();

    expect(searchSource.fetch$).toHaveBeenCalledWith({
      abortSignal: mockParams.abortSignal,
      sessionId: mockParams.searchSessionId,
      inspector: {
        title: 'Data',
        description: 'This request queries Elasticsearch to fetch the data for the visualization.',
        adapter: undefined,
      },
      disableWarningToasts: false,
    });
  });

  test('calls searchSource.fetch with custom inspector params', async () => {
    await handleRequest({
      ...mockParams,
      title: 'MyTitle',
      description: 'MyDescription',
    }).toPromise();
    const searchSource = await mockParams.searchSourceService.create();

    expect(searchSource.fetch$).toHaveBeenCalledWith({
      abortSignal: mockParams.abortSignal,
      sessionId: mockParams.searchSessionId,
      inspector: {
        title: 'MyTitle',
        description: 'MyDescription',
        adapter: undefined,
      },
      disableWarningToasts: false,
    });
  });

  test('tabifies response data', async () => {
    await handleRequest(mockParams).toPromise();
    expect(tabifyAggResponse).toHaveBeenCalledWith(
      mockParams.aggs,
      {},
      {
        partialRows: mockParams.aggs.partialRows,
        timeRange: mockParams.timeRange,
      }
    );
  });

  test('calculates timerange bounds for tabify', async () => {
    // The expected bounds are New York times. Set the timezone here instead of relying on another
    // module having loaded moment-timezone, whose Jest mock sets it.
    moment.tz.setDefault('America/New_York');
    await handleRequest({
      ...mockParams,
      timeRange: { from: '2020-12-01', to: '2020-12-31' },
    }).toPromise();
    expect((tabifyAggResponse as jest.Mock).mock.calls[0][2].timeRange).toMatchInlineSnapshot(`
      Object {
        "from": "2020-12-01T05:00:00.000Z",
        "timeFields": Array [
          "@timestamp",
          "utc_time",
        ],
        "to": "2020-12-31T05:00:00.000Z",
      }
    `);
  });

  test('returns partial results', async () => {
    const searchSource = await mockParams.searchSourceService.create();

    (searchSource.fetch$ as jest.MockedFunction<typeof searchSource.fetch$>).mockReturnValue(
      from([
        {
          rawResponse: {},
        },
        {
          rawResponse: {},
        },
      ]) as ReturnType<typeof searchSource.fetch$>
    );

    const result = await handleRequest({
      ...mockParams,
      query: { query: 'foo', language: 'bar' },
    })
      .pipe(toArray())
      .toPromise();

    expect(result).toHaveLength(2);
    expect(tabifyAggResponse).toHaveBeenCalledTimes(2);
  });
});
