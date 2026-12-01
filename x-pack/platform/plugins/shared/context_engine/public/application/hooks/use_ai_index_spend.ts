/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useQuery } from '@kbn/react-query';
import type { AiIndexSpendResponse } from '../../../common/spend';
import { getAiIndexSpend } from '../api/spend';
import { contextEngineQueryKeys } from './query_keys';
import { useKibana } from './use_kibana';

const SPEND_REFRESH_INTERVAL_MS = 60_000;

interface UseAiIndexSpendResult {
  spend: AiIndexSpendResponse | undefined;
  isLoading: boolean;
  error: Error | undefined;
}

/** Month-to-date AI spend of an AI index and of its space. */
export const useAiIndexSpend = (
  aiIndexId: string | undefined,
  { enabled = true }: { enabled?: boolean } = {}
): UseAiIndexSpendResult => {
  const {
    services: { http },
  } = useKibana();

  const { data, isLoading, error } = useQuery<AiIndexSpendResponse, Error>({
    queryKey: contextEngineQueryKeys.spend.aiIndex(aiIndexId ?? ''),
    queryFn: ({ signal }) => getAiIndexSpend(http, { aiIndexId: aiIndexId ?? '', signal }),
    enabled: aiIndexId !== undefined && enabled,
    staleTime: SPEND_REFRESH_INTERVAL_MS,
    refetchInterval: SPEND_REFRESH_INTERVAL_MS,
  });

  return {
    spend: data,
    isLoading: aiIndexId !== undefined && enabled && isLoading,
    error: error ?? undefined,
  };
};
