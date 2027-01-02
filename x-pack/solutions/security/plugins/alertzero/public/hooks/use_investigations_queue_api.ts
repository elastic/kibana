/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { UseMutationResult, UseQueryResult } from '@kbn/react-query';
import { useMutation, useQuery } from '@kbn/react-query';
import { useKibana } from '@kbn/kibana-react-plugin/public';
import type { CoreStart } from '@kbn/core/public';
import {
  AGENTIC_INVESTIGATIONS_API_VERSION,
  INVESTIGATION_SEVERITY_URL,
  INVESTIGATIONS_INTERNAL_URL,
} from '@kbn/agentic-investigations-plugin/common';
import type {
  InvestigationSeverity,
  ListInvestigationsResponse,
  SetInvestigationSeverityResponse,
} from '@kbn/agentic-investigations-plugin/common';
import {
  INVESTIGATIONS_FACETS_URL,
  INVESTIGATIONS_HISTOGRAM_URL,
} from '@kbn/agentic-investigations-plugin/common/investigations/constants';
import type {
  InvestigationFacets,
  InvestigationsHistogram,
} from '@kbn/agentic-investigations-plugin/common/investigations/investigation';
import { getHistogramBucketCount } from '../pages/investigations/time_range';
import { queryKeys } from '../query_keys';
import {
  toFiltersQuery,
  toListQuery,
  type QueueFilters,
  type QueueState,
} from '../pages/investigations/queue_state';
import { retryOnTransientError } from './retry_on_transient_error';

export interface QueueQueryOptions {
  /** The viewing user's profile uid, which the `me` assignee resolves to. */
  currentUserUid?: string;
  enabled?: boolean;
}

/** One page of the investigations queue for the given search, filters, sort and paging. */
export const useListInvestigations = (
  state: QueueState,
  { currentUserUid, enabled = true }: QueueQueryOptions = {}
): UseQueryResult<ListInvestigationsResponse> => {
  const { services } = useKibana<CoreStart>();

  return useQuery({
    queryKey: queryKeys.investigationsQueue.list(state, currentUserUid),
    // Relative dates resolve when the request is made, so a poll moves the window forward.
    queryFn: () =>
      services.http.get<ListInvestigationsResponse>(INVESTIGATIONS_INTERNAL_URL, {
        version: AGENTIC_INVESTIGATIONS_API_VERSION,
        query: toListQuery(state, { currentUserUid }),
      }),
    enabled,
    // Paging and filtering keep the rows on screen until the next ones arrive.
    keepPreviousData: true,
    retry: retryOnTransientError,
  });
};

/** Counts per filter value for the given filters, each counted without its own filter. */
export const useInvestigationFacets = (
  filters: QueueFilters,
  { currentUserUid, enabled = true }: QueueQueryOptions = {}
): UseQueryResult<InvestigationFacets> => {
  const { services } = useKibana<CoreStart>();

  return useQuery({
    queryKey: queryKeys.investigationsQueue.facets(filters, currentUserUid),
    queryFn: () =>
      services.http.get<InvestigationFacets>(INVESTIGATIONS_FACETS_URL, {
        version: AGENTIC_INVESTIGATIONS_API_VERSION,
        query: toFiltersQuery(filters, { currentUserUid }),
      }),
    enabled,
    keepPreviousData: true,
    retry: retryOnTransientError,
  });
};

/** Investigations per creation-time bucket and severity for the given filters. */
export const useInvestigationsHistogram = (
  filters: QueueFilters,
  {
    currentUserUid,
    enabled = true,
    buckets,
  }: QueueQueryOptions & {
    /** How many columns the chart has room for. Defaults to one per hour, up to 48. */
    buckets?: number;
  } = {}
): UseQueryResult<InvestigationsHistogram> => {
  const { services } = useKibana<CoreStart>();
  const bucketCount = buckets ?? getHistogramBucketCount(filters.createdFrom, filters.createdTo);

  return useQuery({
    queryKey: queryKeys.investigationsQueue.histogram(filters, currentUserUid, bucketCount),
    queryFn: () =>
      services.http.get<InvestigationsHistogram>(INVESTIGATIONS_HISTOGRAM_URL, {
        version: AGENTIC_INVESTIGATIONS_API_VERSION,
        query: {
          ...toFiltersQuery(filters, { currentUserUid }),
          buckets: bucketCount,
        },
      }),
    enabled,
    keepPreviousData: true,
    retry: retryOnTransientError,
  });
};

export interface SetSeverityVariables {
  investigationId: string;
  severity: InvestigationSeverity;
}

/** Sets the severity a user chose for an investigation. */
export const useSetInvestigationSeverity = (): UseMutationResult<
  SetInvestigationSeverityResponse,
  unknown,
  SetSeverityVariables
> => {
  const { services } = useKibana<CoreStart>();

  return useMutation({
    mutationFn: ({ investigationId, severity }: SetSeverityVariables) =>
      services.http.put<SetInvestigationSeverityResponse>(
        INVESTIGATION_SEVERITY_URL.replace('{id}', encodeURIComponent(investigationId)),
        {
          version: AGENTIC_INVESTIGATIONS_API_VERSION,
          body: JSON.stringify({ severity }),
        }
      ),
  });
};
