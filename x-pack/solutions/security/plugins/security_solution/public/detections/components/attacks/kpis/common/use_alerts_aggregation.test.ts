/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderHook } from '@testing-library/react';
import type { Filter, Query } from '@kbn/es-query';
import type { estypes } from '@elastic/elasticsearch';
import { useAlertsAggregation } from './use_alerts_aggregation';
import { useQueryAlerts } from '../../../../containers/detection_engine/alerts/use_query';
import { useGlobalTime } from '../../../../../common/containers/use_global_time';
import { useKibana } from '../../../../../common/lib/kibana';
import { ALERTS_QUERY_NAMES } from '../../../../containers/detection_engine/alerts/constants';
import { fetchQueryUnifiedAlerts } from '../../../../containers/detection_engine/alerts/api';
import { useInspectButton } from '../../../alerts_kpis/common/hooks';
import { useDataView } from '../../../../../data_view_manager/hooks/use_data_view';
import { PageScope } from '../../../../../data_view_manager/constants';

jest.mock('../../../../containers/detection_engine/alerts/use_query');
jest.mock('../../../../../common/containers/use_global_time');
jest.mock('../../../../../common/lib/kibana');
jest.mock('../../../alerts_kpis/common/hooks');
jest.mock('../../../../../data_view_manager/hooks/use_data_view');

describe('useAlertsAggregation', () => {
  const mockFrom = 'now-15m';
  const mockTo = 'now';
  const mockUiSettings = {
    get: jest.fn().mockReturnValue(true),
  };
  const mockRefetch = jest.fn();
  const mockSetAlertsQuery = jest.fn();
  const mockDeleteQuery = jest.fn();
  const mockSetGlobalQuery = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
    (useGlobalTime as jest.Mock).mockReturnValue({
      from: mockFrom,
      to: mockTo,
      deleteQuery: mockDeleteQuery,
      setQuery: mockSetGlobalQuery,
    });
    (useKibana as jest.Mock).mockReturnValue({ services: { uiSettings: mockUiSettings } });
    (useDataView as jest.Mock).mockReturnValue({
      dataView: { title: 'attacks', fields: [] },
      status: 'ready',
    });
    (useQueryAlerts as jest.Mock).mockReturnValue({
      data: undefined,
      loading: false,
      refetch: mockRefetch,
      request: 'request',
      response: 'response',
      setQuery: mockSetAlertsQuery,
    });
  });

  it('constructs query with time range and filters', () => {
    const filters = [{ meta: { disabled: false }, query: { match_all: {} } }] as Filter[];
    const query = { query: 'test' } as unknown as Query;
    const aggs = { my_agg: { terms: { field: 'test' } } } as Record<
      string,
      estypes.AggregationsAggregationContainer
    >;

    renderHook(() =>
      useAlertsAggregation({
        filters,
        query,
        aggs,
        queryName: ALERTS_QUERY_NAMES.COUNT_ATTACKS_IDS,
      })
    );

    expect(useQueryAlerts).toHaveBeenCalledWith(
      expect.objectContaining({
        fetchMethod: fetchQueryUnifiedAlerts,
        query: expect.objectContaining({
          query: expect.objectContaining({
            bool: expect.objectContaining({
              filter: expect.arrayContaining([
                expect.objectContaining({
                  range: {
                    '@timestamp': {
                      gte: mockFrom,
                      lte: mockTo,
                    },
                  },
                }),
              ]),
            }),
          }),
          aggs,
          size: 0,
        }),
      })
    );
  });

  it('skips the query until the attacks data view has loaded', () => {
    (useDataView as jest.Mock).mockReturnValue({
      dataView: { title: '', fields: [] },
      status: 'loading',
    });

    renderHook(() =>
      useAlertsAggregation({ aggs: {}, queryName: ALERTS_QUERY_NAMES.COUNT_ATTACKS_IDS })
    );

    expect(useQueryAlerts).toHaveBeenCalledWith(expect.objectContaining({ skip: true }));
  });

  it('wraps a filter on a nested field of the attacks data view in a nested query', () => {
    (useDataView as jest.Mock).mockReturnValue({
      dataView: {
        title: 'attacks',
        fields: [
          {
            name: 'threat.enrichments.matched.atomic',
            type: 'string',
            subType: { nested: { path: 'threat.enrichments' } },
          },
        ],
      },
      status: 'ready',
    });
    const filters = [
      {
        meta: { disabled: false, key: 'threat.enrichments.matched.atomic' },
        query: { match_phrase: { 'threat.enrichments.matched.atomic': 'evil1.com' } },
      },
    ] as Filter[];

    renderHook(() =>
      useAlertsAggregation({ filters, aggs: {}, queryName: ALERTS_QUERY_NAMES.COUNT_ATTACKS_IDS })
    );

    expect(useDataView).toHaveBeenCalledWith(PageScope.attacks);
    const [{ query }] = (useQueryAlerts as jest.Mock).mock.calls[0];
    expect(query.query.bool.filter[0].bool.filter).toEqual([
      {
        nested: {
          path: 'threat.enrichments',
          query: { match_phrase: { 'threat.enrichments.matched.atomic': 'evil1.com' } },
        },
      },
    ]);
  });

  it('updates query when dependencies change', () => {
    const { rerender } = renderHook(
      ({ size }) =>
        useAlertsAggregation({
          aggs: {},
          queryName: ALERTS_QUERY_NAMES.COUNT_ATTACKS_IDS,
          size,
        }),
      {
        initialProps: { size: 0 },
      }
    );

    expect(mockSetAlertsQuery).toHaveBeenCalledWith(expect.objectContaining({ size: 0 }));

    rerender({ size: 10 });

    expect(mockSetAlertsQuery).toHaveBeenCalledWith(expect.objectContaining({ size: 10 }));
  });

  it('returns data, loading, and refetch from useQueryAlerts', () => {
    const mockData = { aggregations: { test: { value: 1 } } };
    (useQueryAlerts as jest.Mock).mockReturnValue({
      data: mockData,
      loading: true,
      refetch: mockRefetch,
      request: 'request',
      response: 'response',
      setQuery: mockSetAlertsQuery,
    });

    const { result } = renderHook(() =>
      useAlertsAggregation({
        aggs: {},
        queryName: ALERTS_QUERY_NAMES.COUNT_ATTACKS_IDS,
      })
    );

    expect(result.current.data).toBe(mockData);
    expect(result.current.loading).toBe(true);
    result.current.refetch();
    expect(mockRefetch).toHaveBeenCalled();
  });

  it('registers the query for global refetch after mutations', () => {
    renderHook(() =>
      useAlertsAggregation({
        aggs: {},
        queryName: ALERTS_QUERY_NAMES.COUNT_ATTACKS_IDS,
      })
    );

    expect(useInspectButton).toHaveBeenCalledWith(
      expect.objectContaining({
        deleteQuery: mockDeleteQuery,
        setQuery: mockSetGlobalQuery,
        uniqueQueryId: ALERTS_QUERY_NAMES.COUNT_ATTACKS_IDS,
      })
    );
  });

  it('uses custom uniqueQueryId when provided', () => {
    renderHook(() =>
      useAlertsAggregation({
        aggs: {},
        queryName: ALERTS_QUERY_NAMES.COUNT_ATTACKS_IDS,
        uniqueQueryId: 'attacks-kpi-attacks-list',
      })
    );

    expect(useInspectButton).toHaveBeenCalledWith(
      expect.objectContaining({
        uniqueQueryId: 'attacks-kpi-attacks-list',
      })
    );
  });
});
