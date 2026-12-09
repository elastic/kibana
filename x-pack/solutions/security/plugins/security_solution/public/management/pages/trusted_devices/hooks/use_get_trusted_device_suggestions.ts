/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { UseQueryOptions, UseQueryResult } from '@kbn/react-query';
import type { IHttpFetchError } from '@kbn/core-http-browser';
import { useQuery } from '@kbn/react-query';
import { useHttp, useToasts } from '../../../../common/lib/kibana/hooks';
import { TrustedDevicesApiClient } from '../service/api_client';
import { SUGGESTIONS_FETCH_ERROR_TITLE } from '../view/translations';

export interface UseGetTrustedDeviceSuggestionsOptions {
  field: string;
  query?: string;
  enabled?: boolean;
}

/**
 * Hook to fetch autocomplete suggestions for trusted device fields
 * Uses React Query to handle race conditions when field changes rapidly
 * Failed requests are not retried and are reported with an error toast
 */
export const useGetTrustedDeviceSuggestions = (
  { field, query = '', enabled = true }: UseGetTrustedDeviceSuggestionsOptions,
  options: UseQueryOptions<string[], IHttpFetchError> = {}
): UseQueryResult<string[], IHttpFetchError> => {
  const http = useHttp();
  const toasts = useToasts();

  return useQuery<string[], IHttpFetchError>({
    queryKey: ['trustedDevices', 'suggestions', field, query],
    retry: false,
    keepPreviousData: false,
    ...options,
    // Toast from the queryFn rather than `onError`, which runs once per observer: condition rows
    // sharing a field and query share one request and must produce a single toast.
    queryFn: async () => {
      const apiClient = new TrustedDevicesApiClient(http);

      try {
        return await apiClient.getSuggestions({ field, query });
      } catch (error) {
        toasts.addError(error, { title: SUGGESTIONS_FETCH_ERROR_TITLE });
        throw error;
      }
    },
    enabled: !!field && enabled,
  });
};
