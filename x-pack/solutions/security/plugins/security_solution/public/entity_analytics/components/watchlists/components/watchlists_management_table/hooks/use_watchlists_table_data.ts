/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useQuery } from '@kbn/react-query';
import { i18n } from '@kbn/i18n';

import {
  entity_analytics_watchlists_constants_WATCHLISTS_URL as WATCHLISTS_URL,
  type api_entity_analytics_watchlists_data_source_common_gen_MonitoringEntitySource as MonitoringEntitySource,
} from '@kbn/security-solution-entity-analytics-common';
import { useEntityAnalyticsRoutes } from '../../../../../api/api';
import {
  buildExecutionContext,
  EA_EXECUTION_CONTEXT_NAMES,
} from '../../../../../../common/utils/execution_context';
import type { WatchlistTableItemType } from '../types';

const WATCHLISTS_MANAGEMENT_TABLE_LIST_CONTEXT = buildExecutionContext(
  EA_EXECUTION_CONTEXT_NAMES.WATCHLISTS,
  'watchlists_management_table_list'
);
const WATCHLISTS_ENTITY_SOURCES_LIST_CONTEXT = buildExecutionContext(
  EA_EXECUTION_CONTEXT_NAMES.WATCHLISTS,
  'watchlists_entity_sources_list'
);

/**
 * Derives a human-readable source label from an entity source.
 *  - store  → "Entity Store"
 *  - index  → "Index"
 *  - entity_analytics_integration → the integration name (e.g. "AWS CloudTrail")
 */
const getSourceLabel = (source: MonitoringEntitySource): string => {
  if (source.type === 'store') {
    return 'Entity Store';
  }
  if (source.type === 'index') {
    return 'Index';
  }
  if (source.type === 'entity_analytics_integration') {
    return source.integrationName ?? 'Integration';
  }
  return source.name ?? '';
};

const MANUAL_SOURCE_LABEL = i18n.translate(
  'xpack.securitySolution.entityAnalytics.watchlistsManagement.table.source.manual',
  {
    defaultMessage: 'Manual',
  }
);

export const useWatchlistsTableData = (
  spaceId: string,
  pageIndex: number,
  toggleStatus: boolean
) => {
  const { fetchWatchlists, listWatchlistEntitySources } = useEntityAnalyticsRoutes();

  const {
    data: watchlists,
    isLoading: isWatchlistsLoading,
    isError,
    isRefetchError,
    refetch,
  } = useQuery({
    queryKey: ['watchlists-management-table', spaceId],
    enabled: toggleStatus,
    queryFn: ({ signal }) =>
      fetchWatchlists({ signal, context: WATCHLISTS_MANAGEMENT_TABLE_LIST_CONTEXT }),
  });

  // Fetch entity sources for every watchlist that has entitySourceIds
  const { data: enrichedRecords, isLoading: isEnriching } = useQuery({
    queryKey: ['watchlists-management-table-sources', spaceId, watchlists],
    enabled: Boolean(watchlists?.length),
    queryFn: async ({ signal }) => {
      const list = Array.isArray(watchlists) ? watchlists : [];

      const results = await Promise.allSettled(
        list.map(async (watchlist): Promise<WatchlistTableItemType> => {
          if (!watchlist.id) {
            return watchlist;
          }

          const labels = watchlist.hasManualEntities ? [MANUAL_SOURCE_LABEL] : [];

          if (!watchlist.entitySourceIds?.length) {
            return labels.length ? { ...watchlist, source: labels.join(', ') } : watchlist;
          }

          try {
            const { sources } = await listWatchlistEntitySources({
              watchlistId: watchlist.id,
              signal,
              context: WATCHLISTS_ENTITY_SOURCES_LIST_CONTEXT,
            });

            labels.push(
              ...(sources?.map(getSourceLabel).filter((label): label is string => Boolean(label)) ??
                [])
            );
            return {
              ...watchlist,
              source: labels.length ? labels.join(', ') : undefined,
            };
          } catch {
            // If fetching sources fails, preserve any known manual assignment label.
            return labels.length ? { ...watchlist, source: labels.join(', ') } : watchlist;
          }
        })
      );

      return results.map((r) =>
        r.status === 'fulfilled' ? r.value : ({} as WatchlistTableItemType)
      );
    },
  });

  const isLoading = isWatchlistsLoading || (Boolean(watchlists?.length) && isEnriching);
  const visibleRecords: WatchlistTableItemType[] =
    enrichedRecords ?? (Array.isArray(watchlists) ? watchlists : []);

  const inspect = {
    dsl: [
      JSON.stringify(
        {
          method: 'GET',
          path: `${WATCHLISTS_URL}/list`,
        },
        null,
        2
      ),
    ],
    response: watchlists ? [JSON.stringify(watchlists, null, 2)] : [],
  };

  return {
    visibleRecords,
    isLoading,
    hasError: isError || isRefetchError,
    refetch,
    inspect,
    hasNextPage: false,
  };
};
