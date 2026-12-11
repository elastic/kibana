/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useEffect, useMemo } from 'react';
import { buildEsQuery } from '@kbn/es-query';
import type { Filter, Query } from '@kbn/es-query';
import { getEsQueryConfig } from '@kbn/data-plugin/common';
import type { estypes } from '@elastic/elasticsearch';
import { useKibana } from '../../../../../common/lib/kibana';
import { useGlobalTime } from '../../../../../common/containers/use_global_time';
import type { AlertsQueryName } from '../../../../containers/detection_engine/alerts/use_query';
import { useQueryAlerts } from '../../../../containers/detection_engine/alerts/use_query';
import { fetchQueryUnifiedAlerts } from '../../../../containers/detection_engine/alerts/api';
import { useInspectButton } from '../../../alerts_kpis/common/hooks';
import { useDataView } from '../../../../../data_view_manager/hooks/use_data_view';
import { PageScope } from '../../../../../data_view_manager/constants';

export interface UseAlertsAggregationProps {
  /** Optional array of filters to apply to the query */
  filters?: Filter[];
  /** Optional query object */
  query?: Query;
  /** Aggregation body */
  aggs: Record<string, estypes.AggregationsAggregationContainer>;
  /** Name of the query for APM tracking */
  queryName: AlertsQueryName;
  /** Optional unique ID for global query registration (defaults to queryName) */
  uniqueQueryId?: string;
  /** Optional size for the query (defaults to 0 as this is an aggregation query) */
  size?: number;
}

/**
 * Generic hook for fetching aggregations from alerts
 * @param props - The props for the hook
 * @returns The query result
 */
export const useAlertsAggregation = <Aggs>({
  filters,
  query,
  aggs,
  queryName,
  uniqueQueryId,
  size = 0,
}: UseAlertsAggregationProps) => {
  const { from, to, deleteQuery, setQuery } = useGlobalTime();
  const { uiSettings } = useKibana().services;
  const { dataView, status: dataViewStatus } = useDataView(PageScope.attacks);
  // The data view starts as an empty placeholder, so a query sent before it loads is aborted and sent again.
  const skip = dataViewStatus !== 'ready';

  const additionalFilters = useMemo(() => {
    try {
      const config = getEsQueryConfig(uiSettings);
      return [
        buildEsQuery(
          // filters on nested fields only match once wrapped in a nested query, which needs the field mappings
          dataView,
          query != null ? [query] : [],
          filters?.filter((f) => f.meta.disabled === false) ?? [],
          config
        ),
      ];
    } catch (e) {
      return [];
    }
  }, [dataView, query, filters, uiSettings]);

  // Get the alerts query
  const alertsQuery = useMemo(
    () => ({
      size,
      query: {
        bool: {
          filter: [...additionalFilters, { range: { '@timestamp': { gte: from, lte: to } } }],
        },
      },
      aggs,
    }),
    [additionalFilters, from, to, aggs, size]
  );

  // Get the aggregation data
  const {
    data,
    loading,
    refetch: refetchQuery,
    request,
    response,
    setQuery: setAlertsQuery,
  } = useQueryAlerts<{}, Aggs>({
    fetchMethod: fetchQueryUnifiedAlerts,
    query: alertsQuery,
    skip,
    queryName,
  });

  // Set the aggregation query
  useEffect(() => {
    setAlertsQuery(alertsQuery);
  }, [alertsQuery, setAlertsQuery]);

  const refetch = useCallback(() => {
    if (!skip && refetchQuery) {
      refetchQuery();
    }
  }, [skip, refetchQuery]);

  useInspectButton({
    deleteQuery,
    loading,
    response,
    setQuery,
    refetch,
    request,
    uniqueQueryId: uniqueQueryId ?? queryName,
  });

  return {
    data,
    loading,
    refetch,
  };
};
