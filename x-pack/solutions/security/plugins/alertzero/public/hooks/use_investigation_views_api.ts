/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { UseMutationResult, UseQueryResult } from '@kbn/react-query';
import { useMutation, useQuery, useQueryClient } from '@kbn/react-query';
import { useKibana } from '@kbn/kibana-react-plugin/public';
import type { CoreStart } from '@kbn/core/public';
import { AGENTIC_INVESTIGATIONS_API_VERSION } from '@kbn/agentic-investigations-plugin/common';
import {
  INVESTIGATION_VIEW_BY_ID_URL,
  INVESTIGATION_VIEWS_URL,
} from '@kbn/agentic-investigations-plugin/common/investigations/constants';
import type {
  CreateInvestigationViewRequest,
  InvestigationView,
  ListInvestigationViewsResponse,
  UpdateInvestigationViewRequest,
} from '@kbn/agentic-investigations-plugin/common/investigations/saved_view';
import { queryKeys } from '../query_keys';
import { retryOnTransientError } from './retry_on_transient_error';

const viewUrl = (id: string): string =>
  INVESTIGATION_VIEW_BY_ID_URL.replace('{id}', encodeURIComponent(id));

/** The viewing user's saved views of the investigations queue. */
export const useInvestigationViews = (
  enabled: boolean = true
): UseQueryResult<InvestigationView[]> => {
  const { services } = useKibana<CoreStart>();

  return useQuery({
    queryKey: queryKeys.investigationViews.list(),
    queryFn: async (): Promise<InvestigationView[]> => {
      const { views } = await services.http.get<ListInvestigationViewsResponse>(
        INVESTIGATION_VIEWS_URL,
        { version: AGENTIC_INVESTIGATIONS_API_VERSION }
      );
      return views;
    },
    enabled,
    retry: retryOnTransientError,
  });
};

/** Saves a new view, then refreshes the list. */
export const useCreateInvestigationView = (): UseMutationResult<
  InvestigationView,
  unknown,
  CreateInvestigationViewRequest
> => {
  const { services } = useKibana<CoreStart>();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (body: CreateInvestigationViewRequest) =>
      services.http.post<InvestigationView>(INVESTIGATION_VIEWS_URL, {
        version: AGENTIC_INVESTIGATIONS_API_VERSION,
        body: JSON.stringify(body),
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.investigationViews.all }),
  });
};

export interface UpdateViewVariables {
  id: string;
  body: UpdateInvestigationViewRequest;
}

/** Renames a view or replaces what it stores, then refreshes the list. */
export const useUpdateInvestigationView = (): UseMutationResult<
  InvestigationView,
  unknown,
  UpdateViewVariables
> => {
  const { services } = useKibana<CoreStart>();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ id, body }: UpdateViewVariables) =>
      services.http.put<InvestigationView>(viewUrl(id), {
        version: AGENTIC_INVESTIGATIONS_API_VERSION,
        body: JSON.stringify(body),
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.investigationViews.all }),
  });
};

/** Deletes a view, then refreshes the list. */
export const useDeleteInvestigationView = (): UseMutationResult<unknown, unknown, string> => {
  const { services } = useKibana<CoreStart>();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (id: string) =>
      services.http.delete(viewUrl(id), { version: AGENTIC_INVESTIGATIONS_API_VERSION }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.investigationViews.all }),
  });
};
