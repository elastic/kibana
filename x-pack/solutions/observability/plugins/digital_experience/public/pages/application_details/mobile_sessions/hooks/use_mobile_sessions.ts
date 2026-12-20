/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useMemo, useRef } from 'react';
import { useAbortableAsync } from '@kbn/react-hooks';
import type {
  MobileSessionListResponse,
  MobileSessionsHistogramResponse,
} from '../../../../../common/mobile/sessions';
import { useApiClient } from '../../../../hooks/use_api_client';
import {
  useMobileFiltersQuery,
  type MobileFiltersQuery,
} from '../../mobile_overview/use_mobile_filters_query';
import type { MobileSessionsListState } from './use_mobile_sessions_query';

const toListApiQuery = (baseQuery: MobileFiltersQuery, state: MobileSessionsListState) => ({
  ...baseQuery,
  ...(state.experience ? { experience: state.experience } : {}),
  ...(state.withCrashes ? { withCrashes: 'true' } : {}),
  ...(state.withFreezes ? { withFreezes: 'true' } : {}),
  ...(state.withErrors ? { withErrors: 'true' } : {}),
  ...(state.withFailedRequests ? { withFailedRequests: 'true' } : {}),
  ...(state.includeBackground ? { includeBackground: 'true' } : {}),
  ...(state.minDurationMs !== undefined ? { minDurationMs: state.minDurationMs } : {}),
  ...(state.maxDurationMs !== undefined ? { maxDurationMs: state.maxDurationMs } : {}),
});

/**
 * Resolves one absolute time window shared by both the sessions list and histogram. Paging and
 * sorting reuse this window so offsets don't drift and table/chart periods stay aligned; changing
 * scope filters or explicitly refreshing re-resolves relative ranges like `now-15m`.
 */
export const useResolvedMobileSessionsScope = (
  serviceName: string,
  state: MobileSessionsListState,
  refreshId: number
): { resolvedQuery: MobileFiltersQuery; scopeKey: string; filtersKey: string } => {
  const { toQuery, key: filtersKey } = useMobileFiltersQuery({ tab: 'sessions' });
  const scopeKey = JSON.stringify([
    serviceName,
    filtersKey,
    state.experience,
    state.withCrashes,
    state.withFreezes,
    state.withErrors,
    state.withFailedRequests,
    state.includeBackground,
    state.minDurationMs,
    state.maxDurationMs,
    refreshId,
  ]);
  // Re-resolve relative timestamps only when the scope or explicit refresh counter changes.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const resolvedQuery = useMemo(() => toQuery(), [scopeKey]);
  return { resolvedQuery, scopeKey, filtersKey };
};

export interface MobileSessionsDataState {
  data: MobileSessionListResponse | undefined;
  isLoading: boolean;
  error: Error | undefined;
  updatedAt: number | undefined;
  refresh: () => void;
}

export const useMobileSessions = (
  serviceName: string,
  state: MobileSessionsListState,
  resolvedQuery: MobileFiltersQuery,
  scopeKey: string
): MobileSessionsDataState => {
  const apiClient = useApiClient();
  const updatedAtRef = useRef<number | undefined>(undefined);

  const listKey = JSON.stringify([
    scopeKey,
    state.sortField,
    state.sortDirection,
    state.page,
    state.perPage,
  ]);

  const { value, loading, error, refresh } = useAbortableAsync(
    async ({ signal }) => {
      const response = await apiClient.fetch(
        'GET /internal/digital_experience/mobile_applications/{serviceName}/sessions',
        {
          signal,
          params: {
            path: { serviceName },
            query: {
              ...toListApiQuery(resolvedQuery, state),
              sortField: state.sortField,
              sortDirection: state.sortDirection,
              page: state.page,
              perPage: state.perPage,
            },
          },
        }
      );
      updatedAtRef.current = Date.now();
      return response;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [apiClient, listKey],
    { unsetValueOnError: false }
  );

  const isLoading = loading || (!value && !error);
  return {
    data: value,
    isLoading,
    error: loading ? undefined : error,
    updatedAt: value ? updatedAtRef.current : undefined,
    refresh,
  };
};

export interface MobileSessionsHistogramState {
  histogram: MobileSessionsHistogramResponse | undefined;
  isLoading: boolean;
  error: Error | undefined;
  refresh: () => void;
}

export const useMobileSessionsHistogram = (
  serviceName: string,
  state: MobileSessionsListState,
  resolvedQuery: MobileFiltersQuery,
  scopeKey: string,
  enabled: boolean
): MobileSessionsHistogramState => {
  const apiClient = useApiClient();

  const histogramKey = JSON.stringify([scopeKey, enabled]);

  const { value, loading, error, refresh } = useAbortableAsync(
    async ({ signal }) => {
      if (!enabled) {
        return undefined;
      }
      return apiClient.fetch(
        'GET /internal/digital_experience/mobile_applications/{serviceName}/sessions_histogram',
        {
          signal,
          params: {
            path: { serviceName },
            query: toListApiQuery(resolvedQuery, state),
          },
        }
      );
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [apiClient, histogramKey],
    { unsetValueOnError: true }
  );

  const refreshIfEnabled = useCallback(() => {
    if (enabled) {
      refresh();
    }
  }, [enabled, refresh]);

  return {
    histogram: value,
    isLoading: enabled && (loading || (!value && !error)),
    error: loading ? undefined : error,
    refresh: refreshIfEnabled,
  };
};
