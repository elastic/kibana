/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { TableListViewFindItemsFn } from '@kbn/content-list-provider-client';
import type { HttpStart } from '@kbn/core-http-browser';
import { useQuery } from '@kbn/react-query';
import { useCallback } from 'react';
import type { ListAiIndexResponse } from '../../../common/http_api/ai_indices';
import { listAiIndices } from '../api/ai_indices';
import { createFindAiIndices } from '../utils/ai_index_content_list_utils';
import { contextEngineQueryKeys } from './query_keys';
import { useKibana } from './use_kibana';

export const getAiIndexListQueryOptions = (http: HttpStart) => ({
  queryKey: contextEngineQueryKeys.aiIndex.list(),
  queryFn: async ({ signal }: { signal?: AbortSignal }) => listAiIndices(http, { signal }),
});

export interface ListAiIndicesResult {
  findItems: TableListViewFindItemsFn;
  hasCustomAiIndices: boolean;
  isLoading: boolean;
  /** How many AI Indexes the list returned, out of how many the space registers. */
  shown: number;
  total: number;
}

export const useListAiIndices = (): ListAiIndicesResult => {
  const {
    services: { http },
  } = useKibana();

  const { data, isLoading } = useQuery<ListAiIndexResponse, Error>(
    getAiIndexListQueryOptions(http)
  );

  const findItems = useCallback<TableListViewFindItemsFn>(
    async (searchQuery) => {
      const { ai_indices } = await listAiIndices(http);
      return createFindAiIndices(ai_indices)(searchQuery);
    },
    [http]
  );

  const aiIndices = data?.ai_indices ?? [];

  return {
    findItems,
    hasCustomAiIndices: aiIndices.some((aiIndex) => !aiIndex.managed),
    isLoading,
    shown: aiIndices.length,
    total: data?.total ?? aiIndices.length,
  };
};
