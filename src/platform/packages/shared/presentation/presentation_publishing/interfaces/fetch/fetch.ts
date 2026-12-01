/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { useEffect, useMemo } from 'react';
import {
  BehaviorSubject,
  combineLatest,
  combineLatestWith,
  distinctUntilChanged,
  filter,
  map,
  merge,
  of,
  switchMap,
  withLatestFrom,
  type Observable,
} from 'rxjs';

import type { Filter, TimeRange } from '@kbn/es-query';
import {
  apiPublishesESQLVariables,
  type ESQLControlVariable,
  type PublishesESQLVariables,
} from '@kbn/esql-types';

import { useStateFromPublishingSubject } from '../../publishing_subject';
import { apiHasParentApi, type HasParentApi } from '../has_parent_api';
import { apiHasUniqueId } from '../has_uuid';
import {
  isReloadTimeFetchContextEqual,
  type FetchContext,
  type ReloadTimeFetchContext,
} from './fetch_context';
import { apiPublishesPauseFetch } from './publishes_pause_fetch';
import { apiPublishesReload } from './publishes_reload';
import { apiPublishesSearchSession, type PublishesSearchSession } from './publishes_search_session';
import {
  apiPublishesResolvedTimeRange,
  apiPublishesTimeRange,
  apiPublishesUnifiedSearch,
  type PublishesResolvedTimeRange,
  type PublishesTimeRange,
  type PublishesUnifiedSearch,
} from './publishes_unified_search';
import { apiPublishesProjectRouting } from './publishes_project_routing';
import { apiPublishesApproximation } from './publishes_approximation';
import { apiHasSections } from '../containers/presentation_container';

function filterByMetaData<FilterType extends ESQLControlVariable | Filter>(
  api: unknown,
  sectionId: string | undefined,
  filters: FilterType[] | undefined
): FilterType[] | undefined {
  const uuid = apiHasUniqueId(api) ? api.uuid : undefined;
  return filters?.filter(
    (current) =>
      current.meta?.controlledBy !== uuid &&
      (current.meta?.group ? sectionId === current.meta.group : true)
  );
}

function getParentTimeRange$(parentApi: PublishesTimeRange): Observable<TimeRange | undefined> {
  // resolved time range is the absolute range used during a replayed (cached) load.
  // it comes from the replay cache and needs to be used in requests to hit the response cache.
  if (!apiPublishesResolvedTimeRange(parentApi)) return parentApi.timeRange$;

  return combineLatest([parentApi.resolvedTimeRange$, parentApi.timeRange$]).pipe(
    map(([resolvedTimeRange, timeRange]) => resolvedTimeRange ?? timeRange),
    distinctUntilChanged()
  );
}

/**
 * While the parent publishes a resolved range, a panel's own range is resolved against the same
 * reference time, so it is stable for a session.
 */
function resolveLocalTimeRange(parentApi: PublishesTimeRange, local: TimeRange): TimeRange {
  return apiPublishesResolvedTimeRange(parentApi) && parentApi.resolvedTimeRange$.value
    ? parentApi.resolveTimeRange(local)
    : local;
}

function getFetchContext$(api: unknown): Observable<Omit<FetchContext, 'isReload'>> {
  const observables: {
    [key in keyof Omit<FetchContext, 'isReload' | 'timeRange' | 'timeslice'>]: Observable<
      FetchContext[key]
    >;
  } = {
    filters: of(undefined),
    query: of(undefined),
    searchSessionId: of(undefined),
    esqlVariables: of(undefined),
    projectRouting: of(undefined),
    isApproximate: of(false),
  };

  const sectionId$ =
    apiHasUniqueId(api) && apiHasParentApi(api) && apiHasSections(api.parentApi)
      ? api.parentApi.panelSection$(api.uuid)
      : of(undefined);

  if (apiHasParentApi(api) && apiPublishesUnifiedSearch(api.parentApi)) {
    observables.filters = combineLatest([api.parentApi.filters$, sectionId$]).pipe(
      map(([allFilters, sectionId]) => filterByMetaData(api, sectionId, allFilters))
    );
    observables.query = api.parentApi.query$;
  }

  if (apiHasParentApi(api) && apiPublishesProjectRouting(api.parentApi)) {
    observables.projectRouting = api.parentApi.projectRouting$;
  }

  const parentTimeRange =
    apiHasParentApi(api) && apiPublishesTimeRange(api.parentApi) ? api.parentApi : undefined;
  // Derived together, so setting or clearing a panel's own time range changes both in one context:
  // a panel with its own time range ignores the dashboard's slice.
  const time$ = combineLatest({
    local: apiPublishesTimeRange(api) ? api.timeRange$ : of(undefined),
    parent: parentTimeRange ? getParentTimeRange$(parentTimeRange) : of(undefined),
    timeslice: parentTimeRange?.timeslice$ ?? of(undefined),
  }).pipe(
    map(({ local, parent, timeslice }) => ({
      timeRange:
        local && parentTimeRange
          ? resolveLocalTimeRange(parentTimeRange, local)
          : (local ?? parent),
      timeslice: local ? undefined : timeslice,
    }))
  );

  if (apiHasParentApi(api) && apiPublishesESQLVariables(api.parentApi)) {
    observables.esqlVariables = combineLatest([api.parentApi.esqlVariables$, sectionId$]).pipe(
      map(([allVariables, sectionId]) => filterByMetaData(api, sectionId, allVariables))
    );
  }

  if (apiHasParentApi(api) && apiPublishesApproximation(api.parentApi)) {
    observables.isApproximate = api.parentApi.isApproximate$;
  }

  return combineLatest({ ...observables, time: time$ }).pipe(
    map(({ time, ...context }) => ({ ...context, ...time }))
  );
}

export function fetch$(api: unknown): Observable<FetchContext> {
  const fetchContext$ = getFetchContext$(api);

  const parentPauseFetch =
    apiHasParentApi(api) && apiPublishesPauseFetch(api.parentApi)
      ? api.parentApi.isFetchPaused$
      : of(false);
  const apiPauseFetch = apiPublishesPauseFetch(api) ? api.isFetchPaused$ : of(false);
  const isFetchPaused$ = combineLatest([parentPauseFetch, apiPauseFetch]).pipe(
    map(
      ([parentRequestingPause, apiRequestingPause]) => parentRequestingPause || apiRequestingPause
    )
  );

  const reload$: Observable<ReloadTimeFetchContext> = (
    apiHasParentApi(api) && apiPublishesReload(api.parentApi) ? api.parentApi.reload$ : of()
  ).pipe(
    withLatestFrom(fetchContext$),
    map(([, context]) => ({
      ...context,
      reloadTimestamp: Date.now(),
    }))
  );

  return merge(fetchContext$, reload$).pipe(
    combineLatestWith(isFetchPaused$),
    filter(([, isFetchPaused]) => !isFetchPaused),
    map(([fetchContext]) => fetchContext as ReloadTimeFetchContext),
    distinctUntilChanged((prevContext, nextContext) =>
      isReloadTimeFetchContextEqual(prevContext, nextContext)
    ),
    switchMap(async (reloadTimeFetchContext) => {
      let searchSessionId;
      if (apiHasParentApi(api) && apiPublishesSearchSession(api.parentApi)) {
        searchSessionId =
          (await api.parentApi.requestSearchSessionId?.()) ??
          api.parentApi.searchSessionId$.getValue();
      }
      const { reloadTimestamp, ...rest } = reloadTimeFetchContext;
      return {
        ...rest,
        searchSessionId,
        isReload: Boolean(reloadTimestamp),
      };
    })
  );
}

const getInitialTimeRange = (
  api:
    | Partial<
        PublishesTimeRange &
          HasParentApi<Partial<PublishesUnifiedSearch & PublishesResolvedTimeRange>>
      >
    | undefined
): TimeRange | undefined => {
  const resolvedTimeRange = api?.parentApi?.resolvedTimeRange$?.value;
  const localTimeRange = api?.timeRange$?.value;
  if (localTimeRange) {
    return resolvedTimeRange
      ? (api?.parentApi?.resolveTimeRange?.(localTimeRange) ?? localTimeRange)
      : localTimeRange;
  }
  return resolvedTimeRange ?? api?.parentApi?.timeRange$?.value;
};

export const useFetchContext = (api: unknown): FetchContext => {
  const context$ = useMemo(() => {
    const typeApi = api as Partial<
      PublishesTimeRange &
        HasParentApi<
          Partial<
            PublishesUnifiedSearch &
              PublishesResolvedTimeRange &
              PublishesSearchSession &
              PublishesESQLVariables
          >
        >
    >;
    return new BehaviorSubject<FetchContext>({
      filters: typeApi?.parentApi?.filters$?.value,
      query: typeApi?.parentApi?.query$?.value,
      esqlVariables: typeApi.parentApi?.esqlVariables$?.value,
      searchSessionId: typeApi?.parentApi?.searchSessionId$?.value,
      timeRange: getInitialTimeRange(typeApi),
      timeslice: typeApi?.timeRange$?.value ? undefined : typeApi?.parentApi?.timeslice$?.value,
      isReload: false,
      projectRouting: undefined,
      isApproximate: false,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const subscription = fetch$(api).subscribe((nextContext) => context$.next(nextContext));

    return () => subscription.unsubscribe();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return useStateFromPublishingSubject(context$);
};
