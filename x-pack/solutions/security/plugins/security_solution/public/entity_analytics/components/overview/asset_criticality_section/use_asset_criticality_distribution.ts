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
import {
  OVERVIEW_CRITICALITY_QUERY_KEY,
  useRefreshOnCriticalityChange,
} from '../use_refresh_on_criticality_change';
import { fetchCriticalityRiskCounts } from './asset_criticality_distribution_query';

export const useAssetCriticalityDistribution = (spaceId: string | undefined) => {
  const { data: dataServices } = useKibana().services;
  const indexQuery = useResolvedLatestEntitiesIndexName(spaceId);
  const concreteEntityIndexName = indexQuery.data?.indexName;
  useRefreshOnCriticalityChange();

  // A disabled query reports isLoading, so wait on what is actually in flight.
  const isWaitingForIndex = !spaceId || indexQuery.isInitialLoading;
  // The lookup finished without an index to read (it failed, or none is readable).
  const isIndexUnavailable = !isWaitingForIndex && (indexQuery.isError || !concreteEntityIndexName);

  const query = useQuery({
    queryKey: [
      OVERVIEW_CRITICALITY_QUERY_KEY,
      'asset-criticality-distribution',
      spaceId,
      concreteEntityIndexName,
    ],
    enabled: !!spaceId && !!concreteEntityIndexName,
    queryFn: ({ signal }) =>
      fetchCriticalityRiskCounts(
        {
          namespace: spaceId as string,
          concreteEntityIndexName: concreteEntityIndexName as string,
        },
        createEsqlRunner(dataServices.search, 'overview_asset_criticality_distribution', signal)
      ),
  });

  return {
    counts: query.data,
    isLoading:
      isWaitingForIndex || (!isIndexUnavailable && !query.isError && query.data === undefined),
    isError: isIndexUnavailable || query.isError,
  };
};
