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
  index: string;
  enabled?: boolean;
}

interface UseKiConnectionsResult {
  connections: KiConnection[] | undefined;
  error: Error | undefined;
  isTruncated: boolean;
}

export const useKiConnections = ({
  aiIndexId,
  kiId,
  index,
  enabled = true,
}: UseKiConnectionsArgs): UseKiConnectionsResult => {
  const {
    services: { http },
  } = useKibana();

  const { data, error } = useQuery<ListKiConnectionsResponse, Error>({
    queryKey: contextEngineQueryKeys.aiIndex.kiConnections(aiIndexId, index, kiId),
    queryFn: ({ signal }) => getKiConnections(http, { aiIndexId, kiId, index, signal }),
    staleTime: VIEW_KI_QUERY_STALE_TIME_MS,
    enabled: enabled && index.length > 0,
  });

  return {
    connections: data?.connections,
    error: error ?? undefined,
    isTruncated: data?.truncated ?? false,
  };
};
