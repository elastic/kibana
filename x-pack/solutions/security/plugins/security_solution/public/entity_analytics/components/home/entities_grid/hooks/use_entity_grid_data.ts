/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useMemo } from 'react';
import { useQuery } from '@kbn/react-query';
import type { UseQueryResult } from '@kbn/react-query';
import { i18n } from '@kbn/i18n';
import { useErrorToast } from '../../../../../common/hooks/use_error_toast';
import { isMissingIndexError } from '../../is_missing_index_error';
import type { QueryArgs, Row } from '../common';
import { ANOMALY_COUNT_FIELD, ENTITY_GRID_QUERY_KEY, getNumber } from '../common';
import { findSortPageFetcher } from '../grid_columns';
import { buildEntitiesInViewCountQuery } from '../queries/entities_in_view';
import { createEsqlRunner } from '../queries/esql';
import {
  applyResolvedEntityFilterOverrides,
  fetchResolvedEntityOverrides,
  isFilteringByGroupValue,
} from '../queries/resolved_entities';
import type { ResolvedEntityConditions } from '../queries/resolved_entities';
import { useEntityGridRowsEnrichment } from './use_entity_grid_rows_enrichment';
import {
  buildQueryArgs,
  getKeyScope,
  getReadyContext,
  getViewKey,
  useGridContext,
} from './use_entity_grid_context';
import type {
  EntityGridKeyScope,
  GridContext,
  UseEntityGridDataOptions,
} from './use_entity_grid_context';

const GRID_QUERY_ERROR_TITLE = i18n.translate(
  'xpack.securitySolution.entityAnalytics.home.entitiesGrid.queryError',
  { defaultMessage: 'Error loading entities table' }
);

/** The body renders and enriches only the rows in view, so the grid can load this many. */
export const MAX_LOADED_ROWS = 1_000;

/** Prefix of every query of expanded groups' records, e.g. for `useIsFetching`. */
export const ENTITY_GRID_CHILDREN_QUERY_KEY = [ENTITY_GRID_QUERY_KEY, 'children'] as const;

/**
 * How long loaded rows stay fresh. A group's records rarely change while it is expanded, so
 * prefetched records are still fresh when the row expands, and aren't read twice.
 */
const ROWS_STALE_TIME_MS: Readonly<Record<EntityGridKeyScope, number>> = {
  page: 0,
  children: 60_000,
};

const isAnomalySort = ({ sortField }: UseEntityGridDataOptions) =>
  sortField === ANOMALY_COUNT_FIELD;

const getRowsKey = (context: GridContext, options: UseEntityGridDataOptions) =>
  [
    ENTITY_GRID_QUERY_KEY,
    getKeyScope(options),
    'rows',
    {
      ...getViewKey(context, options),
      sortDirection: options.sortDirection,
      pageSize: options.pageSize,
      keepFields: options.keepFields.join('\0'),
      // Only the anomaly sort reads the anomaly jobs; other sorts don't wait for them.
      anomalyJobIds: isAnomalySort(options) ? context.anomalyJobIds.join('\0') : '',
    },
  ] as const;

/**
 * The count is keyed by its query text: every sort counts the entities in view, so they share
 * one cached total per filter set. It must not embed time-dependent values.
 */
const getCountKey = (
  context: GridContext,
  options: UseEntityGridDataOptions,
  countQuery: readonly string[]
) =>
  [
    ENTITY_GRID_QUERY_KEY,
    getKeyScope(options),
    'count',
    { spaceId: context.spaceId, countQuery: countQuery.join('\n') },
  ] as const;

const getQueryArgs = (context: GridContext, options: UseEntityGridDataOptions): QueryArgs => {
  const ready = getReadyContext(context);
  if (!ready) throw new Error('entities index not resolved');
  return buildQueryArgs(ready, options);
};

/** The count query of the view, or `null` until the space and the index resolve. */
const buildCountQuery = (context: GridContext, options: UseEntityGridDataOptions) =>
  getReadyContext(context) ? buildEntitiesInViewCountQuery(getQueryArgs(context, options)) : null;

const fetchCount = async (
  { searchService }: GridContext,
  countQuery: readonly string[],
  signal?: AbortSignal
): Promise<number> => {
  const [countRow] = await createEsqlRunner(
    searchService,
    'entities_grid_count',
    signal
  )(countQuery);
  return (countRow && getNumber(countRow, 'total')) ?? 0;
};

/** The sort query reads one extra row, only to tell whether the view has more. */
const fetchRows = async (
  context: GridContext,
  options: UseEntityGridDataOptions,
  signal?: AbortSignal
): Promise<{ rows: Row[]; isAtLoadLimit: boolean }> => {
  const fetchSortPage = findSortPageFetcher(options.sortField);
  if (!fetchSortPage) throw new Error(`Column ${options.sortField} is not sortable`);
  const args = getQueryArgs(context, options);
  const rowsWithLookahead = await fetchSortPage(args, {
    runQuery: createEsqlRunner(
      context.searchService,
      {
        id: 'entities_grid_rows',
        meta: {
          rowsMode: options.rowsMode,
          sortField: options.sortField,
          sortDirection: options.sortDirection,
          timeRange: options.timeRange,
        },
      },
      signal
    ),
  });
  return {
    rows: rowsWithLookahead.slice(0, args.pageSize),
    isAtLoadLimit: rowsWithLookahead.length > args.pageSize,
  };
};

type OverridesOptions = Pick<
  UseEntityGridDataOptions,
  'rowsMode' | 'entityExpression' | 'keyScope'
>;

/** What the grid has left to load, for the load telemetry. */
export interface EntityGridLoadState {
  isRowsPending: boolean;
  isCountPending: boolean;
  /** The rows asked for first (those in view) wait for their computed columns. */
  isEnrichPending: boolean;
  hasError: boolean;
}

/** A query that failed has settled; one that is disabled, or shows another key's data, has not. */
const isQueryPending = ({
  error,
  isFetching,
  isPreviousData,
  data,
}: Pick<UseQueryResult, 'error' | 'isFetching' | 'isPreviousData' | 'data'>): boolean =>
  error == null && (isFetching || isPreviousData || data == null);

const limitPageSize = (options: UseEntityGridDataOptions): UseEntityGridDataOptions =>
  options.pageSize <= MAX_LOADED_ROWS ? options : { ...options, pageSize: MAX_LOADED_ROWS };

/** The overrides for `conditions`: `undefined` until fetched, or without conditions. */
export const useResolvedEntityOverrides = (
  context: GridContext,
  conditions: ResolvedEntityConditions | undefined,
  keyScope: EntityGridKeyScope = 'page'
) => {
  const ready = getReadyContext(context);
  return useQuery(
    [
      ENTITY_GRID_QUERY_KEY,
      keyScope,
      'resolved-entity-overrides',
      {
        spaceId: context.spaceId,
        concreteEntityIndexName: context.concreteEntityIndexName,
        conditions,
      },
    ],
    ({ signal }) => {
      if (!ready || !conditions) throw new Error('entities index not resolved');
      return fetchResolvedEntityOverrides(
        {
          namespace: ready.spaceId,
          concreteEntityIndexName: ready.concreteEntityIndexName,
          ...conditions,
        },
        createEsqlRunner(context.searchService, 'entities_grid_resolved_entity_overrides', signal)
      );
    },
    { enabled: !!conditions && ready != null }
  );
};

/** The overrides for the entity filters, when they filter on a group value. */
const useResolvedEntityFilterOverrides = (context: GridContext, options: OverridesOptions) =>
  useResolvedEntityOverrides(
    context,
    options.entityExpression && isFilteringByGroupValue(options)
      ? { own: options.entityExpression, group: options.entityExpression }
      : undefined,
    getKeyScope(options)
  );

const useRowsQuery = (context: GridContext, options: UseEntityGridDataOptions, isReady: boolean) =>
  useQuery(getRowsKey(context, options), ({ signal }) => fetchRows(context, options, signal), {
    enabled:
      isReady &&
      getReadyContext(context) != null &&
      !(isAnomalySort(options) && context.isAnomalyJobsLoading),
    // Keep painting the loaded rows while a new sort or filter loads.
    keepPreviousData: true,
    staleTime: ROWS_STALE_TIME_MS[getKeyScope(options)],
  });

const useCountQuery = (
  context: GridContext,
  options: UseEntityGridDataOptions,
  isReady: boolean
) => {
  const countQuery = buildCountQuery(context, options);
  return useQuery(
    getCountKey(context, options, countQuery ?? []),
    ({ signal }) => fetchCount(context, countQuery ?? [], signal),
    // No keepPreviousData: a stale unfiltered total would show next to filtered rows.
    { enabled: isReady && countQuery != null }
  );
};

/** Fetches the rows of any view ahead of time, e.g. a group's records on hover. */
const usePrefetch = (context: GridContext) =>
  useCallback(
    (viewOptions: UseEntityGridDataOptions) => {
      if (!getReadyContext(context)) return;
      const options = limitPageSize(viewOptions);
      void context.queryClient.prefetchQuery({
        queryKey: getRowsKey(context, options),
        queryFn: ({ signal }) => fetchRows(context, options, signal),
        staleTime: ROWS_STALE_TIME_MS[getKeyScope(options)],
      });
    },
    [context]
  );

/** The rows of the sort column's query, the count of the view, and the computed columns of rows in view. */
/** The overrides the grid's rows read, for another view of the same rows (Group by). */
export const useEntityFilterOverrides = (options: OverridesOptions) =>
  useResolvedEntityFilterOverrides(useGridContext(), options);

export const useEntityGridData = (
  requestedOptions: UseEntityGridDataOptions,
  {
    enrichRowsInView = false,
    includeAnomalyJobs = true,
  }: {
    /** Enrich only the rows the grid reports in view, through `onRowsInViewChange`. */
    enrichRowsInView?: boolean;
    /** `false` for a view without anomaly columns: the jobs are not requested, nothing waits for them. */
    includeAnomalyJobs?: boolean;
  } = {}
) => {
  const options = useMemo(() => limitPageSize(requestedOptions), [requestedOptions]);
  const context = useGridContext({ includeAnomalyJobs });
  const resolvedEntityFilterOverrides = useResolvedEntityFilterOverrides(context, options);
  // Every query of the view waits for the overrides of its filters.
  const isReady =
    !options.isSearchOverridesPending &&
    (!isFilteringByGroupValue(options) || resolvedEntityFilterOverrides.data != null);
  // The filters judge resolved entities by their group's values, so the overrides join the filter.
  const viewOptions = useMemo(
    () => ({
      ...options,
      entityExpression:
        options.entityExpression &&
        applyResolvedEntityFilterOverrides(
          options.entityExpression,
          resolvedEntityFilterOverrides.data
        ),
    }),
    [options, resolvedEntityFilterOverrides.data]
  );
  const rowsQuery = useRowsQuery(context, viewOptions, isReady);
  const countQuery = useCountQuery(context, viewOptions, isReady);
  const enrichment = useEntityGridRowsEnrichment(
    context,
    viewOptions,
    rowsQuery.data?.rows,
    rowsQuery.isPreviousData,
    enrichRowsInView
  );
  const { rows, onRowsInViewChange } = enrichment;
  const prefetch = usePrefetch(context);
  // A missing index is empty data. Skip those and toast the first real failure.
  const gridError = [
    context.entitiesIndexError,
    resolvedEntityFilterOverrides.error,
    rowsQuery.error,
    countQuery.error,
    enrichment.error,
  ].find((error) => error != null && !isMissingIndexError(error));
  useErrorToast(GRID_QUERY_ERROR_TITLE, gridError);
  const loadState: EntityGridLoadState = {
    isRowsPending: isQueryPending(rowsQuery),
    isCountPending: isQueryPending(countQuery),
    // The first chunk asked for settles it: chunks that scrolling asks for later don't count.
    isEnrichPending: rows.length > 0 && !enrichment.hasEnrichedRows,
    hasError: gridError != null || enrichment.hasFailedColumns,
  };

  return {
    prefetch,
    onRowsInViewChange,
    rows,
    isEnriching: enrichment.isEnriching,
    total: countQuery.data,
    updatedAt: Math.max(rowsQuery.dataUpdatedAt, enrichment.dataUpdatedAt) || null,
    isAtLoadLimit: !!rowsQuery.data?.isAtLoadLimit,
    loadState,
    isFetching:
      !!options.isSearchOverridesPending ||
      resolvedEntityFilterOverrides.isFetching ||
      rowsQuery.isFetching ||
      countQuery.isFetching ||
      enrichment.isFetching ||
      context.isEntitiesIndexLoading,
  };
};
