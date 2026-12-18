/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useQuery, type UseQueryResult } from '@kbn/react-query';
import type { KiStatus } from '../../../common/ki_lifecycle_status';
import type { ListKiTypeCountsResponse } from '../../../common/http_api/knowledge_indicators';
import { listKiTypeCounts } from '../api/knowledge_indicators';
import { contextEngineQueryKeys } from './query_keys';
import { useKibana } from './use_kibana';

interface UseKiTypeCountsArgs {
  aiIndexId: string;
  types?: readonly string[];
  /** Counts only KIs with these statuses. Without it, every KI that is not deleted. */
  status?: readonly KiStatus[];
  /** Counts only KIs that match this search. */
  query?: string;
  /** Keeps the last counts while new filters load, so the caller doesn't flash empty. */
  keepPreviousData?: boolean;
}

export const useKiTypeCounts = ({
  aiIndexId,
  types,
  status,
  query,
  keepPreviousData = false,
}: UseKiTypeCountsArgs): UseQueryResult<ListKiTypeCountsResponse, Error> => {
  const {
    services: { http },
  } = useKibana();

  return useQuery<ListKiTypeCountsResponse, Error>({
    queryKey: contextEngineQueryKeys.aiIndex.kiTypeCounts(aiIndexId, types, status, query),
    queryFn: ({ signal }) =>
      listKiTypeCounts(http, {
        aiIndexId,
        ...(types !== undefined && types.length > 0 ? { types: [...types] } : {}),
        ...(status !== undefined ? { status: [...status] } : {}),
        ...(query !== undefined ? { query } : {}),
        signal,
      }),
    refetchOnWindowFocus: false,
    keepPreviousData,
  });
};
