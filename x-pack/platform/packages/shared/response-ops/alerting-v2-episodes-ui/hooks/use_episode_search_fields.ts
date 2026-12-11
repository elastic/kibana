/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useQuery } from '@kbn/react-query';
import type { HttpStart, IHttpFetchError } from '@kbn/core-http-browser';
import { ALERTING_V2_INTERNAL_SUGGESTIONS_RULE_EVENT_FIELDS_API_PATH } from '@kbn/alerting-v2-constants';
import {
  useAdditionalEpisodesDataSource,
  useQueryV2Source,
} from '../context/episode_data_source_context';
import { queryKeys } from '../query_keys';
import type { EpisodeSearchField } from '../types/episode_data_source';

const SEARCH_FIELDS_STALE_TIME_MS = 60_000;

const EMPTY_STRING_ARRAY: string[] = [];
const EMPTY_SEARCH_FIELDS: EpisodeSearchField[] = [];

const isAbortError = (error: unknown): boolean =>
  (error as Error | undefined)?.name === 'AbortError';

const handleFieldLoadError = (message: string, error: unknown): [] => {
  if (isAbortError(error)) {
    throw error;
  }
  const status = (error as IHttpFetchError | undefined)?.response?.status;
  if (status === 403) {
    return [];
  }
  window.console.warn(message, error);
  throw error;
};

export interface UseEpisodeSearchFieldsOptions {
  http: HttpStart;
  enabled?: boolean;
}

export interface UseEpisodeSearchFieldsResult {
  dataFieldNames: string[];
  additionalSourceFields: EpisodeSearchField[];
  isLoading: boolean;
}

export const useEpisodeSearchFields = ({
  http,
  enabled = true,
}: UseEpisodeSearchFieldsOptions): UseEpisodeSearchFieldsResult => {
  const additionalDataSource = useAdditionalEpisodesDataSource();
  const queryV2Source = useQueryV2Source();

  const fetchSearchFields = additionalDataSource?.fetchSearchFields;
  const v2Enabled = enabled && queryV2Source;
  const additionalEnabled = enabled && Boolean(fetchSearchFields);

  const ruleEventFieldsQuery = useQuery<string[]>({
    queryKey: queryKeys.ruleEventFields(),
    enabled: v2Enabled,
    staleTime: SEARCH_FIELDS_STALE_TIME_MS,
    refetchOnWindowFocus: false,
    retry: false,
    queryFn: ({ signal }) =>
      http
        .get<string[]>(ALERTING_V2_INTERNAL_SUGGESTIONS_RULE_EVENT_FIELDS_API_PATH, { signal })
        .catch((error) => handleFieldLoadError('Failed to load alert search fields.', error)),
  });

  const additionalFieldsQuery = useQuery<EpisodeSearchField[]>({
    queryKey: queryKeys.additionalSearchFields(additionalDataSource?.id),
    enabled: additionalEnabled,
    staleTime: SEARCH_FIELDS_STALE_TIME_MS,
    refetchOnWindowFocus: false,
    retry: false,
    queryFn: ({ signal }) => {
      if (!fetchSearchFields) {
        return [];
      }
      return fetchSearchFields({ services: { http }, abortSignal: signal }).catch((error) =>
        handleFieldLoadError('Failed to load additional alert search fields.', error)
      );
    },
  });

  return {
    dataFieldNames: queryV2Source
      ? (ruleEventFieldsQuery.data ?? EMPTY_STRING_ARRAY)
      : EMPTY_STRING_ARRAY,
    additionalSourceFields: fetchSearchFields
      ? (additionalFieldsQuery.data ?? EMPTY_SEARCH_FIELDS)
      : EMPTY_SEARCH_FIELDS,
    isLoading:
      (v2Enabled && ruleEventFieldsQuery.isLoading) ||
      (additionalEnabled && additionalFieldsQuery.isLoading),
  };
};
