/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  FilterStateStore,
  buildCustomFilter,
  fromKueryExpression,
  toElasticsearchQuery,
} from '@kbn/es-query';
import type { LogsLocatorParams } from '@kbn/logs-shared-plugin/common';
import type { LocatorPublic } from '@kbn/share-plugin/common';

import { Aggregators } from './types';
import type { GetViewInAppUrlArgs } from './get_view_in_app_url';
import { getViewInAppUrl } from './get_view_in_app_url';

const metricFilterChip = (dataViewId: string, filter: string, disabled: boolean) =>
  buildCustomFilter(
    dataViewId,
    toElasticsearchQuery(fromKueryExpression(filter)),
    disabled,
    false,
    null,
    FilterStateStore.APP_STATE
  );

describe('getViewInAppUrl', () => {
  const logsLocator = {
    getRedirectUrl: jest.fn(() => 'mockedGetRedirectUrl'),
  } as unknown as LocatorPublic<LogsLocatorParams>;
  const startedAt = '2023-12-07T16:30:15.403Z';
  const endedAt = '2023-12-07T20:30:15.403Z';
  const returnedTimeRange = {
    // Duration 4 hour, time range will be extended it with 30 minutes from each side
    from: '2023-12-07T16:00:15.403Z',
    to: '2023-12-07T21:00:15.403Z',
  };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('Should return empty string if logsLocator is not provided', () => {
    const args: GetViewInAppUrlArgs = {
      metrics: [],
      startedAt,
      endedAt,
    };

    expect(getViewInAppUrl(args)).toBe('');
  });

  it('should call getRedirectUrl with data view, time range and filters', () => {
    const args: GetViewInAppUrlArgs = {
      metrics: [
        {
          name: 'A',
          aggType: Aggregators.COUNT,
          filter: 'mockedCountFilter',
        },
      ],
      logsLocator,
      startedAt,
      endedAt,
      searchConfiguration: {
        index: {},
        query: {
          language: '',
          query: 'mockedFilter',
        },
      },
      dataViewId: 'mockedDataViewId',
    };

    expect(getViewInAppUrl(args)).toBe('mockedGetRedirectUrl');
    expect(logsLocator.getRedirectUrl).toHaveBeenCalledWith(
      {
        dataViewId: args.dataViewId,
        dataViewSpec: undefined,
        timeRange: returnedTimeRange,
        filters: [],
        query: {
          query: '(mockedFilter) and (mockedCountFilter)',
          language: 'kuery',
        },
      },
      {}
    );
  });

  it('should extend the time range with the lookback window', () => {
    const mockDateNow = jest
      .spyOn(global.Date, 'now')
      .mockImplementation(() => new Date('2026-01-01T00:00:00.000Z').valueOf());

    const args: GetViewInAppUrlArgs = {
      logsLocator,
      startedAt,
      endedAt,
      timeSize: 7,
      timeUnit: 'd',
    };

    expect(getViewInAppUrl(args)).toBe('mockedGetRedirectUrl');
    expect(logsLocator.getRedirectUrl).toHaveBeenCalledWith(
      {
        dataset: undefined,
        dataViewSpec: undefined,
        timeRange: {
          // startedAt - 7d * 20 = 2023-12-07 - 140d = 2023-07-20
          from: '2023-07-20T16:30:15.403Z',
          // endedAt + 7d * 20 = 2023-12-07 + 140d = 2024-04-25
          to: '2024-04-25T20:30:15.403Z',
        },
        filters: [],
        query: {
          query: '',
          language: 'kuery',
        },
      },
      {}
    );

    mockDateNow.mockRestore();
  });

  it('should call getRedirectUrl with only count filter', () => {
    const args: GetViewInAppUrlArgs = {
      metrics: [
        {
          name: 'A',
          aggType: Aggregators.COUNT,
          filter: 'mockedCountFilter',
        },
      ],
      dataViewId: 'mockedDataViewId',
      logsLocator,
      startedAt,
      endedAt,
    };

    expect(getViewInAppUrl(args)).toBe('mockedGetRedirectUrl');
    expect(logsLocator.getRedirectUrl).toHaveBeenCalledWith(
      {
        dataViewId: 'mockedDataViewId',
        dataViewSpec: undefined,
        timeRange: returnedTimeRange,
        filters: [],
        query: {
          query: 'mockedCountFilter',
          language: 'kuery',
        },
      },
      {}
    );
  });

  it('should call getRedirectUrl with only filter', () => {
    const args: GetViewInAppUrlArgs = {
      logsLocator,
      startedAt,
      endedAt,
      searchConfiguration: {
        index: {},
        query: {
          language: '',
          query: 'mockedFilter',
        },
      },
    };

    expect(getViewInAppUrl(args)).toBe('mockedGetRedirectUrl');
    expect(logsLocator.getRedirectUrl).toHaveBeenCalledWith(
      {
        dataViewId: undefined,
        dataViewSpec: undefined,
        timeRange: returnedTimeRange,
        filters: [],
        query: {
          query: 'mockedFilter',
          language: 'kuery',
        },
      },
      {}
    );
  });

  it('should call getRedirectUrl with empty query if metrics and filter are not not provided', () => {
    const args: GetViewInAppUrlArgs = {
      logsLocator,
      startedAt,
      endedAt,
    };

    expect(getViewInAppUrl(args)).toBe('mockedGetRedirectUrl');
    expect(logsLocator.getRedirectUrl).toHaveBeenCalledWith(
      {
        dataset: undefined,
        dataViewSpec: undefined,
        timeRange: returnedTimeRange,
        filters: [],
        query: {
          query: '',
          language: 'kuery',
        },
      },
      {}
    );
  });

  it('should call getRedirectUrl with empty if there are multiple metrics', () => {
    const args: GetViewInAppUrlArgs = {
      metrics: [
        {
          name: 'A',
          aggType: Aggregators.COUNT,
          filter: 'mockedCountFilter',
        },
        {
          name: 'B',
          aggType: Aggregators.AVERAGE,
          field: 'mockedAvgField',
          filter: 'mockedAvgFilter',
        },
      ],
      dataViewId: 'mockedDataViewId',
      logsLocator,
      startedAt,
      endedAt,
      searchConfiguration: {
        index: {},
        query: {
          language: '',
          query: 'mockedFilter',
        },
      },
    };

    expect(getViewInAppUrl(args)).toBe('mockedGetRedirectUrl');
    expect(logsLocator.getRedirectUrl).toHaveBeenCalledWith(
      {
        dataViewId: 'mockedDataViewId',
        dataViewSpec: undefined,
        timeRange: returnedTimeRange,
        filters: [
          metricFilterChip('mockedDataViewId', 'mockedCountFilter', true),
          metricFilterChip('mockedDataViewId', 'mockedAvgFilter', true),
        ],
        query: {
          query: 'mockedFilter',
          language: 'kuery',
        },
      },
      {}
    );
  });

  it('applies a single non-count metric filter to the query', () => {
    const args: GetViewInAppUrlArgs = {
      metrics: [
        {
          name: 'A',
          aggType: Aggregators.AVERAGE,
          field: 'mockedAvgField',
          filter: 'mockedAvgFilter',
        },
      ],
      dataViewId: 'mockedDataViewId',
      logsLocator,
      startedAt,
      endedAt,
    };

    expect(getViewInAppUrl(args)).toBe('mockedGetRedirectUrl');
    expect(logsLocator.getRedirectUrl).toHaveBeenCalledWith(
      {
        dataViewId: 'mockedDataViewId',
        dataViewSpec: undefined,
        timeRange: returnedTimeRange,
        filters: [],
        query: {
          query: 'mockedAvgFilter',
          language: 'kuery',
        },
      },
      {}
    );
  });

  it('parenthesizes both sides so an OR in the rule query is not split by the metric filter', () => {
    const args: GetViewInAppUrlArgs = {
      metrics: [
        {
          name: 'A',
          aggType: Aggregators.COUNT,
          filter: 'container.id:x',
        },
      ],
      dataViewId: 'mockedDataViewId',
      logsLocator,
      startedAt,
      endedAt,
      searchConfiguration: {
        index: {},
        query: {
          language: 'kuery',
          query: 'host.name:a or host.name:b',
        },
      },
    };

    expect(getViewInAppUrl(args)).toBe('mockedGetRedirectUrl');
    expect(logsLocator.getRedirectUrl).toHaveBeenCalledWith(
      expect.objectContaining({
        query: {
          query: '(host.name:a or host.name:b) and (container.id:x)',
          language: 'kuery',
        },
      }),
      {}
    );
  });

  it('disables the metric filter chip when another metric contributes no filter', () => {
    const args: GetViewInAppUrlArgs = {
      metrics: [
        {
          name: 'A',
          aggType: Aggregators.COUNT,
          filter: 'mockedCountFilter',
        },
        {
          name: 'B',
          aggType: Aggregators.AVERAGE,
          field: 'mockedAvgField',
        },
      ],
      dataViewId: 'mockedDataViewId',
      logsLocator,
      startedAt,
      endedAt,
    };

    expect(getViewInAppUrl(args)).toBe('mockedGetRedirectUrl');
    expect(logsLocator.getRedirectUrl).toHaveBeenCalledWith(
      expect.objectContaining({
        filters: [metricFilterChip('mockedDataViewId', 'mockedCountFilter', true)],
      }),
      {}
    );
  });

  it('should call getRedirectUrl with filters if group and searchConfiguration filter are provided', () => {
    const args: GetViewInAppUrlArgs = {
      metrics: [
        {
          name: 'A',
          aggType: Aggregators.COUNT,
          filter: 'mockedCountFilter',
        },
        {
          name: 'A',
          aggType: Aggregators.AVERAGE,
          field: 'mockedAvgField',
        },
      ],
      dataViewId: 'mockedDataViewId',
      logsLocator,
      startedAt,
      endedAt,
      searchConfiguration: {
        index: {},
        query: {
          language: '',
          query: 'mockedFilter',
        },
        filter: [
          {
            meta: {},
            query: {
              term: {
                field: {
                  value: 'justTesting',
                },
              },
            },
          },
        ],
      },
      groups: [
        {
          field: 'host.name',
          value: 'host-1',
        },
      ],
    };

    expect(getViewInAppUrl(args)).toBe('mockedGetRedirectUrl');
    expect(logsLocator.getRedirectUrl).toHaveBeenCalledWith(
      {
        dataViewId: 'mockedDataViewId',
        dataViewSpec: undefined,
        timeRange: returnedTimeRange,
        filters: [
          {
            meta: {},
            query: {
              term: {
                field: {
                  value: 'justTesting',
                },
              },
            },
          },
          {
            meta: {
              index: 'mockedDataViewId',
              type: 'phrase',
              key: 'host.name',
              params: { query: 'host-1' },
              disabled: false,
              negate: false,
            },
            query: {
              match_phrase: {
                'host.name': 'host-1',
              },
            },
          },
          metricFilterChip('mockedDataViewId', 'mockedCountFilter', true),
        ],
        query: {
          query: 'mockedFilter',
          language: 'kuery',
        },
      },
      {}
    );
  });

  it('should call getRedirectUrl with spaceId', () => {
    const spaceId = 'mocked-space-id';
    const args: GetViewInAppUrlArgs = {
      metrics: [
        {
          name: 'A',
          aggType: Aggregators.COUNT,
          filter: 'mockedCountFilter',
        },
      ],
      dataViewId: 'mockedDataViewId',
      logsLocator,
      startedAt,
      endedAt,
      spaceId,
    };

    expect(getViewInAppUrl(args)).toBe('mockedGetRedirectUrl');
    expect(logsLocator.getRedirectUrl).toHaveBeenCalledWith(
      {
        dataViewId: 'mockedDataViewId',
        dataViewSpec: undefined,
        timeRange: returnedTimeRange,
        filters: [],
        query: {
          query: 'mockedCountFilter',
          language: 'kuery',
        },
      },
      { spaceId }
    );
  });
  it('should call getRedirectUrl with dataViewSpec of the AD-HOC data view', () => {
    const spaceId = 'mocked-space-id';
    const dataViewSpec = {
      id: 'mockedDataViewId',
      title: 'mockedDataViewTitle',
      timeFieldName: '@timestamp',
      sourceFilters: [],
      fieldFormats: {},
      runtimeFieldMap: {},
      allowNoIndex: false,
      name: 'mockedDataViewName',
      allowHidden: false,
    };
    const args: GetViewInAppUrlArgs = {
      searchConfiguration: {
        index: dataViewSpec,
        query: {
          language: '',
          query: 'mockedFilter',
        },
        filter: [],
      },
      logsLocator,
      startedAt,
      endedAt,
      spaceId,
    };

    expect(getViewInAppUrl(args)).toBe('mockedGetRedirectUrl');
    expect(logsLocator.getRedirectUrl).toHaveBeenCalledWith(
      {
        dataset: undefined,
        dataViewSpec,
        timeRange: returnedTimeRange,
        filters: [],
        query: {
          query: 'mockedFilter',
          language: 'kuery',
        },
      },
      { spaceId }
    );
  });
  it('should call getRedirectUrl with the id of the SAVED data view ', () => {
    const spaceId = 'mocked-space-id';
    const mockedDataViewId = 'uuid-mocked-dataView-id';
    const args: GetViewInAppUrlArgs = {
      dataViewId: mockedDataViewId,
      searchConfiguration: {
        index: 'uuid-mockedDataViewId',
        query: {
          language: '',
          query: 'mockedFilter',
        },
        filter: [],
      },
      logsLocator,
      startedAt,
      endedAt,
      spaceId,
    };

    expect(getViewInAppUrl(args)).toBe('mockedGetRedirectUrl');
    expect(logsLocator.getRedirectUrl).toHaveBeenCalledWith(
      {
        dataset: undefined,
        dataViewSpec: undefined,
        dataViewId: mockedDataViewId,
        timeRange: returnedTimeRange,
        filters: [],
        query: {
          query: 'mockedFilter',
          language: 'kuery',
        },
      },
      { spaceId }
    );
  });
});
