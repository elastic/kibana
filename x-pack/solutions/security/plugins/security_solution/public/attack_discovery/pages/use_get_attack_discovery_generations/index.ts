/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { HttpSetup, IHttpFetchError, ResponseErrorBody } from '@kbn/core/public';
import { API_VERSIONS, ATTACK_DISCOVERY_GENERATIONS } from '@kbn/elastic-assistant-common';
import type {
  GetAttackDiscoveryGenerationsRequestQuery,
  GetAttackDiscoveryGenerationsResponse,
} from '@kbn/elastic-assistant-common';
import type { QueryObserverResult, RefetchOptions, RefetchQueryFilters } from '@kbn/react-query';
import { useQuery, useQueryClient } from '@kbn/react-query';
import { useCallback, useRef } from 'react';

import { useAppToasts } from '../../../common/hooks/use_app_toasts';
import { getParsedDate } from '../utils/get_parsed_date';
import * as i18n from './translations';

type ServerError = IHttpFetchError<ResponseErrorBody>;

interface Props extends GetAttackDiscoveryGenerationsRequestQuery {
  http: HttpSetup;
  isAssistantEnabled: boolean;
  refetchOnWindowFocus?: boolean;
}

interface UseGetAttackDiscoveryGenerations {
  cancelRequest: () => void;
  data: GetAttackDiscoveryGenerationsResponse | undefined;
  error: unknown | undefined;
  isLoading: boolean;
  refetch: <TPageData>(
    options?: (RefetchOptions & RefetchQueryFilters<TPageData>) | undefined
  ) => Promise<QueryObserverResult<GetAttackDiscoveryGenerationsResponse, unknown>>;
  status: 'error' | 'idle' | 'loading' | 'success';
}

export const useGetAttackDiscoveryGenerations = ({
  end,
  http,
  isAssistantEnabled,
  scheduled,
  size,
  start,
  refetchOnWindowFocus = false,
}: Props): UseGetAttackDiscoveryGenerations => {
  const { addError } = useAppToasts();
  const abortController = useRef(new AbortController());

  const cancelRequest = useCallback(() => {
    abortController.current.abort();
    abortController.current = new AbortController(); // LOCAL MUTATION
  }, []);

  const queryFn = useCallback(async () => {
    const response = await http.fetch<GetAttackDiscoveryGenerationsResponse>(
      ATTACK_DISCOVERY_GENERATIONS,
      {
        method: 'GET',
        version: API_VERSIONS.public.v1,
        query: {
          end: end == null ? end : getParsedDate(end, true),
          scheduled,
          size,
          start: start == null ? start : getParsedDate(start),
        },
        signal: abortController.current.signal,
      }
    );

    return response;
  }, [end, http, scheduled, size, start]);

  const { data, error, isLoading, refetch, status } = useQuery(
    ['GET', ATTACK_DISCOVERY_GENERATIONS, end, isAssistantEnabled, scheduled, size, start],
    queryFn,
    {
      enabled: isAssistantEnabled,
      onError: (e: ServerError) => {
        addError(e.body && e.body.message ? new Error(e.body.message) : e, {
          title: i18n.ERROR_RETRIEVING_ATTACK_DISCOVERY_GENERATIONS,
        });
      },
      refetchOnWindowFocus,
    }
  );

  return {
    cancelRequest,
    data,
    error,
    isLoading,
    refetch,
    status,
  };
};

/**
 * We use this hook to invalidate the attack discovery generations cache.
 *
 * @returns A attack discovery schedule cache invalidation callback
 */
export const useInvalidateGetAttackDiscoveryGenerations = () => {
  const queryClient = useQueryClient();

  return useCallback(() => {
    queryClient.invalidateQueries(['GET', ATTACK_DISCOVERY_GENERATIONS], {
      refetchType: 'all',
    });
  }, [queryClient]);
};
