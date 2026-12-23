/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useQuery } from '@kbn/react-query';
import type {
  KiConnection,
  ListKiConnectionsResponse,
} from '../../../common/http_api/knowledge_indicators';
import { getKiConnections } from '../api/knowledge_indicators';
import { VIEW_KI_QUERY_STALE_TIME_MS } from './ki_query_options';
import { contextEngineQueryKeys } from './query_keys';
import { useKibana } from './use_kibana';

interface UseKiConnectionsArgs {
  aiIndexId: string;
  kiId: string;
  enabled?: boolean;
}

interface UseKiConnectionsResult {
  connections: KiConnection[] | undefined;
  /** More relationships link the KI than `connections` holds. */
  truncated: boolean;
  error: Error | undefined;
  isLoading: boolean;
}

export const useKiConnections = ({
  aiIndexId,
  kiId,
  enabled = true,
}: UseKiConnectionsArgs): UseKiConnectionsResult => {
  const {
    services: { http },
  } = useKibana();

  const { data, error, isInitialLoading } = useQuery<ListKiConnectionsResponse, Error>({
    queryKey: contextEngineQueryKeys.aiIndex.kiConnections(aiIndexId, kiId),
    queryFn: ({ signal }) => getKiConnections(http, { aiIndexId, kiId, signal }),
    staleTime: VIEW_KI_QUERY_STALE_TIME_MS,
    enabled,
    retry: 1,
  });

  return {
    connections: data?.connections,
    truncated: data?.truncated ?? false,
    error: error ?? undefined,
    isLoading: isInitialLoading,
  };
};
