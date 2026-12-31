/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useMemo } from 'react';
import { useQuery } from '@kbn/react-query';
import type { SecurityAppError } from '@kbn/securitysolution-t-grid';
import { runEsqlQuery } from '../../queries/run_esql_query';
import { useKibana } from '../../../../../common/lib/kibana';
import { useTileQueryInputs } from './use_tile_query_inputs';
import { EMPTY_ENTITY_IDS } from '../data';
import { buildNewEntityCountQuery } from '../queries/new_entity_query';
import { EMPTY_ENTITY_FILTERS } from '../../entities_grid/common';
import type { TimeRange } from '../../queries/time_range';
import type { EntityFilters } from '../../entities_grid/common';
import { QUERY_CACHE_OPTIONS } from '../../queries/query_cache';
import {
  isQueryTimeout,
  retryUnlessTimedOut,
  runWithQueryTimeout,
} from '../../queries/query_timeout';

export const useNewEntityCount = ({
  spaceId,
  skip,
  timeRange = '7d',
  entityFilters = EMPTY_ENTITY_FILTERS,
}: {
  spaceId: string;
  skip?: boolean;
  timeRange?: TimeRange;
  entityFilters?: EntityFilters;
}) => {
  const { data } = useKibana().services;
  const {
    data: resolvedIndex,
    isLoading: isIndexLoading,
    entityFilterClauses,
    error: indexError,
  } = useTileQueryInputs(spaceId, entityFilters);

  const index = resolvedIndex?.indexName;

  const query = useMemo(
    () => (index ? buildNewEntityCountQuery(index, timeRange, entityFilterClauses) : null),
    [index, timeRange, entityFilterClauses]
  );

  const isEnabled = !skip && !isIndexLoading && Boolean(index);

  const queryKey = useMemo(() => ['newEntityCount', query], [query]);

  const {
    data: result,
    isInitialLoading: isLoading,
    isFetching,
    error,
  } = useQuery(
    queryKey,
    async ({ signal }) => {
      if (!query) return { count: 0, entityIds: [] };
      const rawResponse = await runWithQueryTimeout(signal, (tileSignal) =>
        runEsqlQuery(
          data.search,
          query,
          { id: 'needs_attention_tile_new_entity_count', meta: { timeRange } },
          tileSignal
        )
      );

      const row = rawResponse.values?.[0];
      const valueIndex = rawResponse.columns?.findIndex((c) => c.name === 'value') ?? 0;
      const entityIdsIndex = rawResponse.columns?.findIndex((c) => c.name === 'entity_ids') ?? 1;
      const rawIds = row?.[entityIdsIndex];
      return {
        count: typeof row?.[valueIndex] === 'number' ? (row[valueIndex] as number) : 0,
        entityIds: Array.isArray(rawIds)
          ? (rawIds as string[]).filter(Boolean)
          : typeof rawIds === 'string' && rawIds
            ? [rawIds]
            : [],
      };
    },
    {
      keepPreviousData: true,
      ...QUERY_CACHE_OPTIONS,
      refetchOnWindowFocus: false,
      enabled: isEnabled,
      retry: retryUnlessTimedOut,
    }
  );

  // The inputs can time out too (the group filter overrides). Either way the tile says so, and a
  // timed-out refetch does not leave the last count on show as if it were current.
  const isTimedOut = isQueryTimeout(error) || isQueryTimeout(indexError);
  const shownResult = isTimedOut ? undefined : result;

  return {
    count: shownResult?.count ?? 0,
    // True only when the count query returned a result. A skipped, failed, timed-out or no-access
    // count is not a genuine 0, so the tile must not show `count` (0) for it.
    hasCount: shownResult !== undefined && !error && !indexError,
    entityIds: isFetching ? EMPTY_ENTITY_IDS : (shownResult?.entityIds ?? EMPTY_ENTITY_IDS),
    // A query that can never run (no index, failed inputs) is not loading: react-query reports a
    // disabled query with no data as loading for ever.
    isLoading: isIndexLoading || (isEnabled && (isLoading || isFetching)),
    // True while the count is on its way, not when its query can never run (skipped, no index, no job).
    isCountPending: isIndexLoading || (isEnabled && (isLoading || isFetching)),
    error: (error as SecurityAppError | undefined) ?? indexError,
    isTimedOut,
  };
};
