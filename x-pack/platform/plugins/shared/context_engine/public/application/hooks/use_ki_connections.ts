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
import { listKiConnections } from '../api/knowledge_indicators';
import { VIEW_KI_QUERY_STALE_TIME_MS } from './ki_query_options';
import { contextEngineQueryKeys } from './query_keys';
import { useKibana } from './use_kibana';

interface UseKiConnectionsArgs {
  aiIndexId: string;
  kiId: string;
  enabled?: boolean;
}

interface UseKiConnectionsResult {
  connections: KiConnection[];
  truncated: boolean;
  isLoading: boolean;
  error: Error | undefined;
}

const EMPTY_CONNECTIONS: KiConnection[] = [];

/** The relationships that link a KI, read from that KI's side. */
export const useKiConnections = ({
  aiIndexId,
  kiId,
  enabled = true,
}: UseKiConnectionsArgs): UseKiConnectionsResult => {
  const {
    services: { http },
  } = useKibana();

  const { data, isLoading, error } = useQuery<ListKiConnectionsResponse, Error>({
    queryKey: contextEngineQueryKeys.aiIndex.kiConnections(aiIndexId, kiId),
    queryFn: ({ signal }) => listKiConnections(http, { aiIndexId, kiId, signal }),
    enabled,
    staleTime: VIEW_KI_QUERY_STALE_TIME_MS,
  });

  return {
    connections: data?.connections ?? EMPTY_CONNECTIONS,
    truncated: data?.truncated ?? false,
    isLoading,
    error: error ?? undefined,
  };
};
