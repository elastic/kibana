/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useQuery } from '@kbn/react-query';
import { getSessionMemoryExists } from '../api/session_memory';
import { contextEngineQueryKeys } from './query_keys';
import { useKibana } from './use_kibana';

interface UseSessionMemoryExistsResult {
  /** False also while loading or after an error. */
  exists: boolean;
  isLoading: boolean;
  /** True when the request failed. The answer is then unknown, not false. */
  isError: boolean;
  /** Asks again. */
  refetch: () => void;
}

/**
 * Whether the current user saved a session memory for an AI index. Only the user's own memories
 * count, so another user's agent does not show here.
 */
export const useSessionMemoryExists = (
  aiIndexId: string | undefined,
  { enabled, retry }: { enabled: boolean; retry?: number }
): UseSessionMemoryExistsResult => {
  const {
    services: { http },
  } = useKibana();

  const { data, isInitialLoading, isError, refetch } = useQuery({
    queryKey: contextEngineQueryKeys.aiIndex.sessionMemoryExists(aiIndexId ?? ''),
    queryFn: ({ signal }) => getSessionMemoryExists(http, { aiIndexId: aiIndexId ?? '', signal }),
    enabled: enabled && aiIndexId !== undefined,
    ...(retry !== undefined ? { retry } : {}),
  });

  return {
    exists: data?.exists === true,
    isLoading: isInitialLoading,
    isError,
    refetch,
  };
};
