/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderHook } from '@testing-library/react';
import { useAttackCorrelationsCounts } from './use_attack_correlations_counts';
import { useQueryAlerts } from '../../../../detections/containers/detection_engine/alerts/use_query';

jest.mock('../../../../detections/containers/detection_engine/alerts/use_query', () => ({
  useQueryAlerts: jest.fn(),
}));

describe('useAttackCorrelationsCounts', () => {
  const mockUseQueryAlerts = jest.mocked(useQueryAlerts);
  const setQuery = jest.fn();

  const mockResponse = (aggregations: unknown, loading = false) =>
    mockUseQueryAlerts.mockReturnValue({
      loading,
      data: { aggregations },
      setQuery,
      response: '',
      request: '',
      refetch: null,
    } as unknown as ReturnType<typeof useQueryAlerts>);

  beforeEach(() => {
    jest.clearAllMocks();
    mockUseQueryAlerts.mockReturnValue({
      loading: false,
      data: null,
      setQuery,
      response: '',
      request: '',
      refetch: null,
    });
  });

  it('skips the query and returns zero counts without alert ids', () => {
    const { result } = renderHook(() => useAttackCorrelationsCounts([]));

    expect(mockUseQueryAlerts).toHaveBeenCalledWith(expect.objectContaining({ skip: true }));
    expect(result.current).toEqual({
      alertsRelatedBySourceEvent: 0,
      alertsRelatedBySession: 0,
      alertsRelatedByAncestry: 0,
      loading: false,
      error: false,
    });
  });

  it('looks for values shared by at least two alerts of the attack', () => {
    renderHook(() => useAttackCorrelationsCounts(['id1', 'id2']));

    expect(mockUseQueryAlerts).toHaveBeenCalledWith(
      expect.objectContaining({
        skip: false,
        query: expect.objectContaining({
          query: { ids: { values: ['id1', 'id2'] } },
          size: 0,
          aggs: {
            by_source_event: {
              terms: { field: 'kibana.alert.original_event.id', size: 1000, min_doc_count: 2 },
            },
            by_session: {
              terms: { field: 'process.entry_leader.entity_id', size: 1000, min_doc_count: 2 },
            },
            by_ancestry: {
              terms: { field: 'kibana.alert.ancestors.id', size: 1000, min_doc_count: 2 },
            },
          },
        }),
      })
    );
  });

  it('counts the alerts in the shared values', () => {
    mockResponse({
      by_source_event: { buckets: [{ doc_count: 2 }] },
      by_session: { buckets: [{ doc_count: 4 }, { doc_count: 3 }, { doc_count: 3 }] },
      by_ancestry: { buckets: [] },
    });

    const { result } = renderHook(() => useAttackCorrelationsCounts(['id1']));

    expect(result.current.alertsRelatedBySourceEvent).toBe(2);
    expect(result.current.alertsRelatedBySession).toBe(10);
    expect(result.current.alertsRelatedByAncestry).toBe(0);
  });

  it('reports loading while the query runs', () => {
    mockResponse(undefined, true);

    const { result } = renderHook(() => useAttackCorrelationsCounts(['id1']));

    expect(result.current.loading).toBe(true);
  });

  it('reports an error when there is no response', () => {
    const { result } = renderHook(() => useAttackCorrelationsCounts(['id1']));

    expect(result.current.error).toBe(true);
  });
});
