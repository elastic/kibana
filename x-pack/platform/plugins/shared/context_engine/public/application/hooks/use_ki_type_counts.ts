/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useQuery, type UseQueryResult } from '@kbn/react-query';
import type { ListKiTypeCountsResponse } from '../../../common/http_api/knowledge_indicators';
import { listKiTypeCounts } from '../api/knowledge_indicators';
import { contextEngineQueryKeys } from './query_keys';
import { useKibana } from './use_kibana';

interface UseKiTypeCountsArgs {
  aiIndexId: string;
  types?: readonly string[];
}

export const useKiTypeCounts = ({
  aiIndexId,
  types,
}: UseKiTypeCountsArgs): UseQueryResult<ListKiTypeCountsResponse, Error> => {
  const {
    services: { http },
  } = useKibana();

  return useQuery<ListKiTypeCountsResponse, Error>({
    queryKey: contextEngineQueryKeys.aiIndex.kiTypeCounts(aiIndexId, types),
    queryFn: ({ signal }) =>
      listKiTypeCounts(http, {
        aiIndexId,
        ...(types !== undefined && types.length > 0 ? { types: [...types] } : {}),
        signal,
      }),
    refetchOnWindowFocus: false,
  });
};
