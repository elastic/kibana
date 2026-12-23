/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useQuery } from '@kbn/react-query';
import type {
  InvestigationSummary,
  ListInvestigationsResponse,
} from '@kbn/agentic-investigations-plugin/common';
import { isHttpClientError } from '../../../common/http_error';
import { NIGHTSHIFT_INVESTIGATIONS_QUERY_KEY } from '../../../data/investigations/use_fetch_investigations';
import {
  SHARED_INVESTIGATIONS_API_VERSION,
  SHARED_INVESTIGATIONS_URL,
} from '../../../data/investigations/shared_investigations_api';
import { useKibana } from '../../../hooks/use_kibana';

export const RECENT_INVESTIGATIONS_COUNT = 5;

const REFETCH_INTERVAL_MS = 30_000;

/**
 * The newest investigations, open or closed, from the shared investigations list API the
 * Investigations page reads.
 */
export const useRecentInvestigations = () => {
  const { http, agenticInvestigations } = useKibana().services;

  return useQuery<InvestigationSummary[], Error>({
    queryKey: [...NIGHTSHIFT_INVESTIGATIONS_QUERY_KEY, 'homepageV2Recent'],
    // The list API belongs to agenticInvestigations, an optional dependency.
    enabled: agenticInvestigations != null,
    queryFn: async ({ signal }) => {
      const response = await http.get<ListInvestigationsResponse>(SHARED_INVESTIGATIONS_URL, {
        version: SHARED_INVESTIGATIONS_API_VERSION,
        query: {
          sort_field: 'created_at',
          sort_order: 'desc',
          page: 1,
          per_page: RECENT_INVESTIGATIONS_COUNT,
        },
        signal,
      });
      return response.results;
    },
    refetchInterval: REFETCH_INTERVAL_MS,
    // 4xx errors are permanent (the API is unavailable); retry only on network/5xx.
    retry: (failureCount, err) => !isHttpClientError(err) && failureCount < 3,
  });
};
