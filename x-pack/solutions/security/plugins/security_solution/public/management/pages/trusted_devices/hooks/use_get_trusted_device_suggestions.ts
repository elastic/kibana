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

/** Retries for a field's default (empty query) list, to ride out brief failures */
const DEFAULT_SUGGESTIONS_RETRIES = 2;

export interface UseGetTrustedDeviceSuggestionsOptions {
  field: string;
  query?: string;
  enabled?: boolean;
}

/**
 * Hook to fetch autocomplete suggestions for trusted device fields
 * Uses React Query to handle race conditions when field changes rapidly
 * A field's default list is retried; a request that gives up is reported with one error toast
 */
export const useGetTrustedDeviceSuggestions = (
  { field, query = '', enabled = true }: UseGetTrustedDeviceSuggestionsOptions,
  options: UseQueryOptions<string[], IHttpFetchError> = {}
): UseQueryResult<string[], IHttpFetchError> => {
  const http = useHttp();
  const toasts = useToasts();

  return useQuery<string[], IHttpFetchError>({
    queryKey: ['trustedDevices', 'suggestions', field, query],
    // Only the default (empty query) list is retried; a typed search is replaced by the next one
    // anyway. The toast is raised here once the request gives up: `retry` runs once per shared
    // request, while `onError` runs once per observer (condition rows sharing a field and query).
    retry: (failureCount, error) => {
      const willRetry = query === '' && failureCount < DEFAULT_SUGGESTIONS_RETRIES;

      if (!willRetry) {
        toasts.addError(error, { title: SUGGESTIONS_FETCH_ERROR_TITLE });
      }

      return willRetry;
    },
    keepPreviousData: false,
    ...options,
    // Consuming the signal lets React Query abort the request once no row uses it (field changed,
    // form closed), so an abandoned request is neither retried nor reported with a toast.
    queryFn: ({ signal }) =>
      new TrustedDevicesApiClient(http).getSuggestions({ field, query }, signal),
    enabled: !!field && enabled,
  });
};
