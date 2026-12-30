/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useMemo } from 'react';
import { useAbortableAsync } from '@kbn/react-hooks';
import { getDateRange } from '@kbn/timerange';
import { getHistogramInterval, supportsSessionTrends } from '../../../../../common/histogram';
import type { ApplicationTrendSourceResponse } from '../../../../../common/types/overview';
import { useApiClient } from '../../../../hooks/use_api_client';
import { useEnvironment } from '../../../../hooks/use_environment';
import { useIndices } from '../../../../hooks/use_indices';
import { useKibanaServices } from '../../../../hooks/use_kibana_services';
import { useTimeRange } from '../../../../hooks/use_time_range';
import { toTimeRangeQuery } from '../../../../utils/time_range_query';

const EVENTS = { summariesQuery: null };

export interface TrendChartProps {
  serviceName: string;
  /** Undefined until the first source check for this scope completes. */
  source: ApplicationTrendSourceResponse | undefined;
  lastReloadRequestTime?: number;
}

/** Keep Lens mounted on refresh, but never start a query with a previous selection's scope. */
export const useTrendSource = ({
  serviceName,
  filters,
  hasUnappliedFilters,
  lastReloadRequestTime,
}: {
  serviceName: string;
  filters?: string;
  hasUnappliedFilters: boolean;
  lastReloadRequestTime?: number;
}): { chartProps: TrendChartProps; error?: Error; refresh: () => void } => {
  const apiClient = useApiClient();
  const { lens } = useKibanaServices();
  const { environment } = useEnvironment();
  const { timeRange } = useTimeRange();
  const { indices } = useIndices();
  const request = useMemo(() => {
    if (
      !lens ||
      hasUnappliedFilters ||
      indices.remoteClusters.length > 0 ||
      indices.isCrossProjectSearch
    ) {
      return undefined;
    }
    const { startDate, endDate } = getDateRange({
      from: timeRange.rangeFrom,
      to: timeRange.rangeTo,
    });
    if (!supportsSessionTrends(getHistogramInterval(startDate, endDate))) {
      return undefined;
    }
    return (signal: AbortSignal) =>
      apiClient.fetch(
        'GET /internal/digital_experience/applications/{serviceName}/overview/trend-source',
        {
          signal,
          params: {
            path: { serviceName },
            query: { ...toTimeRangeQuery(timeRange, environment), filters },
          },
        }
      );
  }, [apiClient, lens, hasUnappliedFilters, indices, timeRange, environment, serviceName, filters]);

  const { value, loading, error, refresh } = useAbortableAsync(
    ({ signal }) =>
      request?.(signal).then((source) => ({ request, source, lastReloadRequestTime })),
    [request, lastReloadRequestTime],
    { unsetValueOnError: true }
  );
  if (!request) {
    return { chartProps: { serviceName, source: EVENTS, lastReloadRequestTime }, refresh };
  }
  const current = value?.request === request ? value : undefined;
  return {
    chartProps: {
      serviceName,
      source: current?.source,
      lastReloadRequestTime: current?.lastReloadRequestTime,
    },
    error: loading ? undefined : error,
    refresh,
  };
};
