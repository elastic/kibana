/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback } from 'react';
import { useQuery, useQueryClient } from '@kbn/react-query';
import { useKibana } from '../../../../../../common/lib/kibana';

const FORBIDDEN_STATUS_CODE = 403;
const MAX_FAILURE_COUNT = 3;

interface MaybeHttpError {
  body?: { statusCode?: number };
  response?: { status?: number };
}

const isForbiddenError = (error: unknown): boolean => {
  const { body, response } = (error ?? {}) as MaybeHttpError;

  return (body?.statusCode ?? response?.status) === FORBIDDEN_STATUS_CODE;
};

export const WORKFLOWS_QUERY_KEY = ['attack_discovery', 'workflows', 'list'];

interface WorkflowSearchResult {
  description: string;
  enabled: boolean;
  id: string;
  managed?: boolean;
  name: string;
  tags?: string[];
  definition?: { tags?: string[] } | null;
}

interface WorkflowSearchResponse {
  results: WorkflowSearchResult[];
  total: number;
}

export const useListWorkflows = () => {
  const { http } = useKibana().services;

  const result = useQuery({
    enabled: !!http,
    queryFn: async () => {
      if (!http) {
        throw new Error('HTTP service not available');
      }
      return http.get<WorkflowSearchResponse>('/api/workflows', {
        query: {
          managed: 'all',
          page: 1,
          size: 10000,
        },
        version: '2023-10-31',
      });
    },
    queryKey: WORKFLOWS_QUERY_KEY,
    refetchOnWindowFocus: true,
    // A missing privilege will not resolve by retrying, so surface it right away
    retry: (failureCount, error) => !isForbiddenError(error) && failureCount < MAX_FAILURE_COUNT,
  });

  return {
    ...result,
    /** `true` when listing workflows was rejected because the user lacks the Workflows read privilege */
    isForbidden: result.isError && isForbiddenError(result.error),
    data: result.data?.results.map((r) => ({
      ...r,
      managed: r.managed,
      tags: r.definition?.tags,
    })),
  };
};

/**
 * Returns a callback that invalidates the list workflows query cache,
 * causing the workflow list to refetch.
 */
export const useInvalidateListWorkflows = () => {
  const queryClient = useQueryClient();

  return useCallback(() => {
    queryClient.invalidateQueries(WORKFLOWS_QUERY_KEY, {
      refetchType: 'all',
    });
  }, [queryClient]);
};
