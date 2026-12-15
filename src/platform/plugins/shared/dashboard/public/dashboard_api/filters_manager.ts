/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import deepEqual from 'fast-deep-equal';
import { pick } from 'lodash';
import {
  BehaviorSubject,
  combineLatest,
  combineLatestWith,
  debounceTime,
  defaultIfEmpty,
  distinctUntilChanged,
  filter,
  first,
  map,
  of,
  skip,
  startWith,
  switchMap,
  tap,
  type Observable,
  type Subject,
} from 'rxjs';

import { apiPublishesRequired } from '@kbn/controls-renderer';
import type { Filter } from '@kbn/es-query';
import {
  apiAppliesFilters,
  apiPublishesBlockingError,
  combineCompatibleChildrenApis,
  type AppliesFilters,
} from '@kbn/presentation-publishing';

import type { initializeLayoutManager } from './layout_manager';
import type { initializeSettingsManager } from './settings_manager';
import type { initializeUnifiedSearchManager } from './unified_search_manager';

/** Joins several filter lists into one, or `undefined` when there are no filters at all. */
const flattenFilters = (filterLists: Array<Filter[] | undefined>): Filter[] | undefined => {
  const allFilters = filterLists.flatMap((filters) => filters ?? []);
  return allFilters.length > 0 ? allFilters : undefined;
};

/** Whether a filter was output by one of the given children. */
const isFilterFromChild = ({ meta }: Filter, childIds: string[]): boolean =>
  meta.controlledBy !== undefined && childIds.includes(meta.controlledBy);

export const initializeFiltersManager = (
  unifiedSearchManager: ReturnType<typeof initializeUnifiedSearchManager>,
  layoutManager: ReturnType<typeof initializeLayoutManager>,
  settingsManager: ReturnType<typeof initializeSettingsManager>,
  forcePublish$: Subject<void>,
  awaitingRequiredFilters$: BehaviorSubject<boolean>
) => {
  const { children$, layout$ } = layoutManager.api;
  const { renderedChildren$, childApisPending$ } = layoutManager.internalApi;
  const { autoApplyFilters$ } = settingsManager.api.settings;

  const publishedChildFilters$ = new BehaviorSubject<Filter[] | undefined>(undefined);
  const unpublishedChildFilters$ = new BehaviorSubject<Filter[] | undefined>(undefined);

  const pinnedPanelIds$ = layout$.pipe(
    map(({ pinnedPanels }) => Object.keys(pinnedPanels)),
    distinctUntilChanged<string[]>(deepEqual)
  );

  /**
   * The filters that the children are currently outputting
   */
  const childFilters$ = combineCompatibleChildrenApis<AppliesFilters, Filter[] | undefined>(
    {
      children$: combineLatest([children$, pinnedPanelIds$, awaitingRequiredFilters$]).pipe(
        // when hidden after mounting, `children$` stick around with their last filters; exclude them
        // so that the staged filters match the published ones
        map(([children, pinnedIds, awaiting]) => (awaiting ? pick(children, pinnedIds) : children))
      ),
    },
    'appliedFilters$',
    apiAppliesFilters,
    undefined, // like `flattenFilters`, so that "no filters" is always `undefined`
    flattenFilters
  ).pipe(distinctUntilChanged(deepEqual));

  /** `true` while any rendered child is still computing its filters */
  const anyFiltersLoading$ = combineCompatibleChildrenApis<AppliesFilters, boolean>(
    { children$: renderedChildren$ },
    'filtersLoading$',
    apiAppliesFilters,
    false,
    (loading: boolean[]): boolean => loading.some(Boolean)
  ).pipe(distinctUntilChanged());

  /** `true` once every rendered child has registered its API and is done computing its filters */
  const childFiltersSettled$ = combineLatest([childApisPending$, anyFiltersLoading$]).pipe(
    map(([apisPending, filtersLoading]) => !apisPending && !filtersLoading),
    distinctUntilChanged()
  );

  /** Stages what the children output once they are done computing their filters */
  const unpublishedFiltersSubscription = combineLatest([childFilters$, anyFiltersLoading$])
    .pipe(
      skip(1),
      debounceTime(0),
      filter(([, loading]) => !loading)
    )
    .subscribe(([childFilters]) => unpublishedChildFilters$.next(childFilters));

  /** `undefined` until every pinned child has mounted; the awaiting state resolved from the saved state stands until then */
  const requiredChildIds$ = new BehaviorSubject<string[] | undefined>(undefined);

  /**
   * Publishes the given filters, and works out from them whether required filters are still awaited
   */
  const publishFilters = (filters: Filter[] | undefined) => {
    const requiredChildIds = requiredChildIds$.getValue();
    const awaiting = requiredChildIds
      ? requiredChildIds.some(
          (uuid) => !filters?.some((childFilter) => isFilterFromChild(childFilter, [uuid]))
        )
      : awaitingRequiredFilters$.getValue();
    // The grid is hidden while awaiting, so its controls' filters are dropped rather than published: users
    // could no longer see or change them, yet they would keep narrowing the required controls' choices.
    const pinnedIds = Object.keys(layout$.getValue().pinnedPanels);
    const toPublish = awaiting
      ? flattenFilters([
          filters?.filter((childFilter) => isFilterFromChild(childFilter, pinnedIds)),
        ])
      : filters;

    const publishAwaiting = () => {
      if (awaiting !== awaitingRequiredFilters$.getValue()) awaitingRequiredFilters$.next(awaiting);
    };
    // emitted back to back: the grid is hidden before its filters are dropped, and shown after they are published
    if (awaiting) publishAwaiting();
    if (!deepEqual(publishedChildFilters$.getValue(), toPublish)) {
      publishedChildFilters$.next(toPublish);
    }
    if (!awaiting) publishAwaiting();
  };

  /**
   * Waits for every rendered child to register and finish computing its filters, then stages and publishes them
   */
  const publishOnceSettled$ = combineLatest([childFilters$, childFiltersSettled$]).pipe(
    debounceTime(0), // gives the children a tick to flag that they are loading
    first(([, settled]) => settled),
    tap(([childFilters]) => {
      unpublishedChildFilters$.next(childFilters);
      publishFilters(childFilters);
    })
  );

  /**
   * On load, and each time the grid opens, the settled child filters are published once;
   * `initialPublishPending$` is `true` until then, which keeps fetching paused
   */
  const initialPublishPending$ = new BehaviorSubject<boolean>(true);
  const initialPublishSubscription = awaitingRequiredFilters$
    .pipe(
      distinctUntilChanged(),
      // `switchMap` drops the wait in flight whenever the grid opens or is hidden
      switchMap((awaiting, index) =>
        awaiting && index > 0
          ? of(false) // hiding the grid leaves only the pinned children, which were published with the awaiting state
          : publishOnceSettled$.pipe(
              map(() => false),
              startWith(true)
            )
      ),
      distinctUntilChanged()
    )
    .subscribe((pending) => initialPublishPending$.next(pending));

  /**
   * Keeps `requiredChildIds$` up to date, and re-checks the published filters when it changes (e.g. a control
   * is made optional or unpinned). Skipped until the initial publish
   */
  const requiredChildIdsSubscription = combineLatest([children$, pinnedPanelIds$])
    .pipe(
      // children can only report that they are required once mounted
      filter(([children, pinnedIds]) => pinnedIds.every((uuid) => children[uuid])),
      // get the IDs of the mounted pinned children that must output a filter before the grid is shown
      switchMap(([children, pinnedIds]) =>
        combineLatest(
          pinnedIds.map((uuid) => {
            const child = children[uuid];
            if (!apiPublishesRequired(child)) return of(false);
            const blockingError$: Observable<Error | undefined> = apiPublishesBlockingError(child)
              ? child.blockingError$
              : of(undefined);
            return combineLatest([child.required$, blockingError$]).pipe(
              map(([required, blockingError]) => Boolean(required && !blockingError))
            );
          })
        ).pipe(
          map((isRequired) => pinnedIds.filter((_, index) => isRequired[index])),
          defaultIfEmpty<string[], string[]>([]) // `combineLatest` emits nothing when no panel is pinned
        )
      ),
      distinctUntilChanged<string[]>(deepEqual)
    )
    .subscribe((childIds) => {
      requiredChildIds$.next(childIds);
      if (!initialPublishPending$.getValue()) publishFilters(publishedChildFilters$.getValue());
    });

  /**
   * `true` while the staged child filters differ from what is published
   */
  const hasUnpublishedFilters$ = combineLatest([
    unpublishedChildFilters$,
    publishedChildFilters$,
    childFilters$,
    childFiltersSettled$,
    initialPublishPending$,
  ]).pipe(
    /**
     * holds its last value while the staged filters are stale (children loading, not yet staged, or before the
     * initial publish) so that it doesn't flicker
     */
    filter(
      ([unpublishedFilters, publishedFilters, currentFilters, settled, initialPublishPending]) =>
        settled && !initialPublishPending && deepEqual(unpublishedFilters, currentFilters)
    ),
    map(([staged, published]) => !deepEqual(staged, published)),
    distinctUntilChanged()
  );

  /** Auto-apply: publish every staged change right away */
  const autoApplySubscription = unpublishedChildFilters$
    .pipe(
      combineLatestWith(autoApplyFilters$),
      filter(([, autoApplyFilters]) => autoApplyFilters)
    )
    .subscribe(([childFilters]) => publishFilters(childFilters));

  /** Reset: `switchMap` drops the wait if another reset starts first */
  const resetSubscription = forcePublish$.pipe(switchMap(() => publishOnceSettled$)).subscribe();

  const filters$ = new BehaviorSubject<Filter[] | undefined>(undefined);
  const filtersSubscription = combineLatest([
    publishedChildFilters$,
    unifiedSearchManager.internalApi.unifiedSearchFilters$,
  ]).subscribe(([childFilters, unifiedSearchFilters]) =>
    filters$.next([...(childFilters ?? []), ...(unifiedSearchFilters ?? [])])
  );

  return {
    api: {
      filters$,
      publishedChildFilters$,
      hasUnpublishedFilters$,
      childFiltersSettled$,
      publishFilters: () => publishFilters(unpublishedChildFilters$.getValue()),
      awaitingRequiredFilters$,
      supportsRequiredFilters: true as const,
    },
    internalApi: {
      initialPublishPending$: initialPublishPending$.asObservable(),
      unpublishedChildFilters$,
      requiredChildIds$,
    },
    cleanup: () => {
      unpublishedFiltersSubscription.unsubscribe();
      initialPublishSubscription.unsubscribe();
      requiredChildIdsSubscription.unsubscribe();
      autoApplySubscription.unsubscribe();
      resetSubscription.unsubscribe();
      filtersSubscription.unsubscribe();
    },
  };
};
