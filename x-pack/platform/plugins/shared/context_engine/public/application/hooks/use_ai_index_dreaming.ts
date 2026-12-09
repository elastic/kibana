/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useQuery } from '@kbn/react-query';
import type { AiIndexDreamingConfig } from '../../../common/dreaming';
import type { AiIndexBudget } from '../../../common/dreaming_budget';
import { getAiIndexDreaming } from '../api/ai_indices';
import { contextEngineQueryKeys } from './query_keys';
import { useKibana } from './use_kibana';

interface UseAiIndexDreamingResult {
  dreaming: AiIndexDreamingConfig | undefined;
  /** `custom` until the config is loaded. */
  budget: AiIndexBudget;
  workflowIds: string[];
  isLoading: boolean;
  /** True when the request failed. `dreaming` is then unknown, not off. */
  isError: boolean;
}

/** Fetches an AI index's dreaming config, when `enabled`. `retry` overrides the client default. */
export const useAiIndexDreaming = (
  aiIndexId: string,
  { enabled, retry }: { enabled: boolean; retry?: number }
): UseAiIndexDreamingResult => {
  const {
    services: { http },
  } = useKibana();

  const { data, isInitialLoading, isError } = useQuery({
    queryKey: contextEngineQueryKeys.aiIndex.dreaming(aiIndexId),
    queryFn: ({ signal }) => getAiIndexDreaming(http, { aiIndexId, signal }),
    enabled,
    ...(retry !== undefined ? { retry } : {}),
  });

  return {
    dreaming: data?.dreaming,
    budget: data?.budget ?? 'custom',
    workflowIds: data?.workflow_ids ?? [],
    isLoading: isInitialLoading,
    isError,
  };
};
