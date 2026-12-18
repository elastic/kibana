/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { QueryFunctionContext } from '@kbn/react-query';
import { useQuery } from '@kbn/react-query';
import type { KnowledgeIndicatorVisualization } from '@kbn/significant-events-schema';
import { useKibana } from '../../hooks/use_kibana';
import { VISUALIZATIONS_QUERY_KEY } from '../query_keys';

const ERROR_REFETCH_INTERVAL_MS = 60_000;

/** The live visualization KIs (stored charts) of a source. */
export const useSourceVisualizations = (
  sourceId: string,
  deps: unknown[] = [],
  { refetchInterval = false }: { refetchInterval?: number | false } = {}
) => {
  const { significantEventsRepositoryClient } = useKibana().services.significantEvents;

  const { data, isLoading, isError, isFetched } = useQuery<
    { visualizations: KnowledgeIndicatorVisualization[]; total: number },
    Error
  >({
    queryKey: [...VISUALIZATIONS_QUERY_KEY, sourceId, ...deps],
    queryFn: ({ signal }: QueryFunctionContext) =>
      significantEventsRepositoryClient.fetch('GET /internal/streams/{sourceId}/visualizations', {
        params: { path: { sourceId } },
        signal: signal ?? null,
      }),
    refetchInterval: (_data, query) =>
      refetchInterval && query.state.status === 'error'
        ? Math.max(refetchInterval, ERROR_REFETCH_INTERVAL_MS)
        : refetchInterval,
  });

  return {
    visualizations: data?.visualizations ?? [],
    total: data?.total ?? 0,
    isLoading,
    // An initial failed query returns to loading during retries without cached data.
    hasError: isError || (isLoading && isFetched),
  };
};
