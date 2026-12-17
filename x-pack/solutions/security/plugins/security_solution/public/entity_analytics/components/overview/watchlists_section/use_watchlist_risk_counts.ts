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

export const useWatchlistRiskCounts = (spaceId: string | undefined) => {
  const { data: dataServices } = useKibana().services;
  const { data: resolvedIndex, isError: isIndexError } = useResolvedLatestEntitiesIndexName(spaceId);
  const concreteEntityIndexName = resolvedIndex?.indexName;

  const query = useQuery({
    queryKey: ['overview-watchlist-risk-counts', spaceId, concreteEntityIndexName],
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
    counts: query.data,
    isLoading: query.isLoading || (!isIndexError && !concreteEntityIndexName),
    isError: query.isError || isIndexError,
    refetch: query.refetch,
  };
};
