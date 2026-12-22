/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useQuery } from '@kbn/react-query';
import { useKibana } from '../../../../common/lib/kibana';
import { useResolvedLatestEntitiesIndexName } from '../../../../common/hooks/use_resolved_latest_entities_index_name';
import { createEsqlRunner } from '../../home/entities_grid/queries/esql';
import { fetchWatchlistRiskCounts } from './watchlist_risk_counts_query';

export const WATCHLIST_RISK_COUNTS_QUERY_KEY = 'overview-watchlist-risk-counts';

export const useWatchlistRiskCounts = (spaceId: string | undefined) => {
  const { data: dataServices } = useKibana().services;
  const indexQuery = useResolvedLatestEntitiesIndexName(spaceId);
  const concreteEntityIndexName = indexQuery.data?.indexName;
  // A disabled query reports isLoading, so wait on what is actually in flight.
  const isWaitingForIndex = !spaceId || indexQuery.isInitialLoading;
  // The lookup finished without an index to read (it failed, or none is readable).
  const isIndexUnavailable = !isWaitingForIndex && (indexQuery.isError || !concreteEntityIndexName);

  const query = useQuery({
    queryKey: [WATCHLIST_RISK_COUNTS_QUERY_KEY, spaceId, concreteEntityIndexName],
    enabled: !!spaceId && !!concreteEntityIndexName,
    retry: 1,
    queryFn: ({ signal }) =>
      fetchWatchlistRiskCounts(
        {
          namespace: spaceId as string,
          concreteEntityIndexName: concreteEntityIndexName as string,
        },
        createEsqlRunner(dataServices.search, 'overview_watchlist_risk_counts', signal)
      ),
  });

  return {
    counts: query.data?.byWatchlist,
    distinctByLevel: query.data?.distinctByLevel,
    isLoading:
      isWaitingForIndex || (!isIndexUnavailable && !query.isError && query.data === undefined),
    isError: isIndexUnavailable || query.isError,
    refetch: query.refetch,
  };
};
