/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useQuery } from '@kbn/react-query';
import { NIGHTSHIFT_INVESTIGATIONS_QUERY_KEY } from './use_fetch_investigations';
import {
  SHARED_INVESTIGATIONS_API_VERSION,
  SHARED_INVESTIGATIONS_TAGS_URL,
} from './shared_investigations_api';
import { useKibana } from '../../hooks/use_kibana';

export interface InvestigationTagCount {
  tag: string;
  count: number;
}

interface InvestigationTagsResponse {
  tags: InvestigationTagCount[];
  truncated: boolean;
}

/** Tags in use across the space's investigations, with counts, for the Tags filter. */
export const useFetchInvestigationTags = () => {
  const { http, agenticInvestigations } = useKibana().services;
  const { data, isLoading, isError } = useQuery({
    queryKey: [...NIGHTSHIFT_INVESTIGATIONS_QUERY_KEY, 'tags'],
    enabled: agenticInvestigations != null,
    queryFn: ({ signal }) =>
      http.get<InvestigationTagsResponse>(SHARED_INVESTIGATIONS_TAGS_URL, {
        version: SHARED_INVESTIGATIONS_API_VERSION,
        signal,
      }),
    staleTime: 30_000,
  });
  return { tags: data?.tags ?? [], truncated: data?.truncated ?? false, isLoading, isError };
};
