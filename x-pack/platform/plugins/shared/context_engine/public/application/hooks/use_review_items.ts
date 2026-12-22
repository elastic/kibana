/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useQuery } from '@kbn/react-query';
import type {
  ListReviewItemsResponse,
  ReviewItemHttp,
} from '../../../common/http_api/review_items';
import { listReviewItems } from '../api/review_items';
import { contextEngineQueryKeys } from './query_keys';
import { useKibana } from './use_kibana';

const RESOLVING_REFETCH_MS = 2000;

interface UseReviewItemsResult {
  items: ReviewItemHttp[];
  /** All review items of the AI index, also the ones not listed. */
  total: number;
  isLoading: boolean;
  error: Error | undefined;
}

/** The changed values and conflicts of an AI index that wait for a person. */
export const useReviewItems = (
  aiIndexId: string | undefined,
  { enabled }: { enabled: boolean }
): UseReviewItemsResult => {
  const {
    services: { http },
  } = useKibana();

  const { data, isInitialLoading, error } = useQuery<ListReviewItemsResponse, Error>({
    queryKey: contextEngineQueryKeys.aiIndex.reviewItems(aiIndexId ?? ''),
    queryFn: ({ signal }) => listReviewItems(http, { aiIndexId: aiIndexId ?? '', signal }),
    enabled: enabled && aiIndexId !== undefined,
    retry: false,
    refetchInterval: (latest) =>
      latest?.items.some(({ status }) => status === 'resolving') ? RESOLVING_REFETCH_MS : false,
  });

  return {
    items: data?.items ?? [],
    total: data?.total ?? 0,
    isLoading: isInitialLoading,
    error: error ?? undefined,
  };
};
