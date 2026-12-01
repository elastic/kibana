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
  merge,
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

/** Whether two filter lists hold the same filters; no list and an empty list are the same. */
const areFiltersEqual = (filtersA: Filter[] = [], filtersB: Filter[] = []): boolean =>
  deepEqual(filtersA, filtersB);

/** Joins several filter lists into one, or `undefined` when there are no filters at all. */
const flattenFilters = (filterLists: Array<Filter[] | undefined>): Filter[] | undefined => {
  const allFilters = filterLists.flatMap((filters) => filters ?? []);
  return allFilters.length > 0 ? allFilters : undefined;
};

const anyTrue = (values: boolean[]): boolean => values.some(Boolean);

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

  // `unpublishedChildFilters$` is what the children output, staged. `publishFilters` copies it into
  // `publishedChildFilters$`, and `awaitingRequiredFilters$` follows from what is published.
  const publishedChildFilters$ = new BehaviorSubject<Filter[] | undefined>(undefined);
  const unpublishedChildFilters$ = new BehaviorSubject<Filter[] | undefined>(undefined);

  const pinnedPanelIds$ = layout$.pipe(
    map(({ pinnedPanels }) => Object.keys(pinnedPanels)),
    distinctUntilChanged<string[]>(deepEqual)
  );

  /**
   * IDs of the pinned children that must output a filter before the grid is shown. Only pinned panels can be
   * required, and a child with a blocking error can never output a filter, so it is not waited on.
   */
  const mountedRequiredChildIds$ = combineLatest([children$, pinnedPanelIds$]).pipe(
    // children can only report that they are required once mounted, so the last known IDs stand until then
    filter(([children, pinnedIds]) => pinnedIds.every((uuid) => children[uuid])),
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
  );

  /**
   * The filters that the children are currently outputting. While required filters are awaited the grid is
   * hidden, so only the pinned children apply filters: a hidden grid control's filter can't leave a required
   * control with no values it could select.
   */
  const childFilters$ = combineCompatibleChildrenApis<AppliesFilters, Filter[] | undefined>(
    {
      children$: combineLatest([children$, pinnedPanelIds$, awaitingRequiredFilters$]).pipe(
        map(([children, pinnedIds, awaiting]) => (awaiting ? pick(children, pinnedIds) : children))
      ),
    },
    'appliedFilters$',
    apiAppliesFilters,
    [],
    flattenFilters
  ).pipe(distinctUntilChanged(deepEqual));

  /** `true` while any rendered child is still computing its filters */
  const anyChildFiltersLoading$ = combineCompatibleChildrenApis<AppliesFilters, boolean>(
    { children$: renderedChildren$ },
    'filtersLoading$',
    apiAppliesFilters,
    false,
    anyTrue
  ).pipe(distinctUntilChanged());

  /** `true` while any rendered child's API is pending or any child is still computing its filters */
  const childFiltersLoading$ = combineLatest([childApisPending$, anyChildFiltersLoading$]).pipe(
    map(([apisPending, filtersLoading]) => apisPending || filtersLoading),
    distinctUntilChanged()
  );

  /**
   * Emits what the children output once, as soon as every rendered child has registered and is done computing
   * its filters. `setState` only emits after every child has applied its new state, and a control flags
   * `filtersLoading$` as soon as its state changes, so this waits for the controls' new filters when there
   * are any, and emits right away when nothing filter-related changed.
   */
  const settledChildFilters$ = combineLatest([childFilters$, childFiltersLoading$]).pipe(
    debounceTime(0),
    first(([, loading]) => !loading),
    map(([childFilters]) => childFilters)
  );

  /** Stages what the children output once they are done computing their filters. */
  const unpublishedFiltersSubscription = combineLatest([childFilters$, anyChildFiltersLoading$])
    .pipe(
      skip(1),
      debounceTime(0),
      filter(([, loading]) => !loading)
    )
    .subscribe(([childFilters]) => unpublishedChildFilters$.next(childFilters));

  /** `undefined` until every pinned child has mounted; the awaiting state resolved from the saved state stands until then */
  const requiredChildIds$ = new BehaviorSubject<string[] | undefined>(undefined);

  /**
   * Publishes the given child filters, and with them whether required filters are still awaited: a required
   * child is satisfied once one of its filters is published.
   */
  const publishChildFilters = (childFilters: Filter[] | undefined) => {
    const requiredChildIds = requiredChildIds$.getValue();
    const awaiting = requiredChildIds
      ? requiredChildIds.some(
          (uuid) => !childFilters?.some((childFilter) => isFilterFromChild(childFilter, [uuid]))
        )
      : awaitingRequiredFilters$.getValue();
    // The grid is hidden while awaiting, so its controls' filters are dropped rather than published: users
    // could no longer see or change them, yet they would keep narrowing the required controls' choices.
    const pinnedIds = Object.keys(layout$.getValue().pinnedPanels);
    const toPublish = awaiting
      ? flattenFilters([
          childFilters?.filter((childFilter) => isFilterFromChild(childFilter, pinnedIds)),
        ])
      : childFilters;

    const publishAwaiting = () => {
      if (awaiting !== awaitingRequiredFilters$.getValue()) awaitingRequiredFilters$.next(awaiting);
    };
    // emitted back to back: the grid is hidden before its filters are dropped, and shown after they are published
    if (awaiting) publishAwaiting();
    if (!areFiltersEqual(publishedChildFilters$.getValue(), toPublish)) {
      publishedChildFilters$.next(toPublish);
    }
    if (!awaiting) publishAwaiting();
  };

  const publishFilters = () => publishChildFilters(unpublishedChildFilters$.getValue());

  /**
   * The initial publish. On load, and again each time the grid opens, the filters of the rendered children are
   * published once without the user applying, as soon as they have settled. `initialPublishPending$` is `true`
   * until then, which keeps fetching paused so that panels don't fetch with filters that are still incomplete.
   */
  const initialPublishPending$ = new BehaviorSubject<boolean>(true);
  const initialPublishSubscription = awaitingRequiredFilters$
    .pipe(
      distinctUntilChanged(),
      // `switchMap` drops the wait in flight whenever the grid opens or is hidden, including when it is the
      // initial publish itself that opens the grid
      switchMap((awaiting, index) =>
        awaiting && index > 0
          ? of(false) // hiding the grid leaves only the pinned children, which were published with the awaiting state
          : settledChildFilters$.pipe(
              tap((childFilters) => {
                // stage and publish filters
                unpublishedChildFilters$.next(childFilters);
                publishFilters();
              }),
              map(() => false),
              startWith(true)
            )
      ),
      distinctUntilChanged()
    )
    .subscribe((pending) => initialPublishPending$.next(pending));

  /**
   * Which children are required can change without any filter changing (e.g. a required control is made
   * optional, unpinned or deleted), so what is published is evaluated again. Before the initial publish there
   * is nothing to evaluate yet.
   */
  const requiredChildIdsSubscription = mountedRequiredChildIds$.subscribe((childIds) => {
    requiredChildIds$.next(childIds);
    if (!initialPublishPending$.getValue()) publishChildFilters(publishedChildFilters$.getValue());
  });

  /**
   * `true` while the staged child filters differ from what is published.
   *
   * What is staged is out of date while the children are loading, until their settled output is staged, and
   * until the initial publish. Nothing is emitted in the meantime, so the last value stands instead of
   * flipping back and forth while a selection is changed or undone.
   */
  const hasUnpublishedFilters$ = combineLatest([
    unpublishedChildFilters$,
    publishedChildFilters$,
    childFilters$,
    childFiltersLoading$,
    initialPublishPending$,
  ]).pipe(
    filter(
      ([staged, , childFilters, loading, initialPublishPending]) =>
        !loading && !initialPublishPending && areFiltersEqual(staged, childFilters)
    ),
    map(([staged, published]) => !areFiltersEqual(staged, published)),
    distinctUntilChanged()
  );

  const publishSubscription = merge(
    // auto-apply: publish every staged change right away
    unpublishedChildFilters$.pipe(
      combineLatestWith(autoApplyFilters$),
      filter(([, autoApplyFilters]) => autoApplyFilters)
    ),
    // reset: publish once the children have settled; `switchMap` drops the wait if another reset starts first
    forcePublish$.pipe(
      switchMap(() => settledChildFilters$),
      tap((childFilters) => unpublishedChildFilters$.next(childFilters))
    )
  ).subscribe(() => publishFilters());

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
      childFiltersLoading$,
      publishFilters,
      awaitingRequiredFilters$,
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
      publishSubscription.unsubscribe();
      filtersSubscription.unsubscribe();
    },
  };
};
