/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { Observable } from 'rxjs';
import {
  BehaviorSubject,
  filter,
  map,
  mergeMap,
  ReplaySubject,
  share,
  Subject,
  switchMap,
  tap,
} from 'rxjs';
import type { AutoRefreshDoneFn } from '@kbn/data-plugin/public';
import type { IKbnUrlStateStorage } from '@kbn/kibana-utils-browser';
import { RequestAdapter } from '@kbn/inspector-plugin/common';
import type { AggregateQuery, Query, TimeRange } from '@kbn/es-query';
import { isEmptyEsqlQuery, isOfAggregateQueryType } from '@kbn/es-query';
import type { SearchResponseWarning } from '@kbn/search-response-warnings';
import type { DataTableRecord } from '@kbn/discover-utils/types';
import type { IDslPagination } from '@kbn/search-types';
import {
  DEFAULT_COLUMNS_SETTING,
  SEARCH_ON_PAGE_LOAD_SETTING,
  getChartHidden,
  getTableHidden,
  getSidebarHidden,
} from '@kbn/discover-utils';
import type { DataSource } from '@kbn/data-source';
import { AbortReason } from '@kbn/kibana-utils-common';
import { getESQLStatsQueryMeta } from '@kbn/esql-utils';
import { isEqual, sortBy } from 'lodash';
import type { DiscoverServices } from '../../../build_services';
import type { DiscoverSearchSessionManager } from './discover_search_session';
import { FetchStatus } from '../../types';
import { validateTimeRange } from './utils/validate_time_range';
import { fetchAll, type CommonFetchParams, fetchMoreDocuments } from '../data_fetching/fetch_all';
import { sendResetMsg } from '../hooks/use_saved_search_messages';
import { getFetch$ } from '../data_fetching/get_fetch_observable';
import { getProfileAppStateDefaults } from './utils/profile_app_state_defaults';
import type { InternalStateStore, RuntimeStateManager, TabActionInjector, TabState } from './redux';
import {
  getDataViewOfSource,
  internalStateActions,
  selectCurrentProfileUrlState,
  selectTabRuntimeState,
} from './redux';
import { buildEsqlFetchSubscribe } from './utils/build_esql_fetch_subscribe';
import { createSearchSource } from './utils/create_search_source';
import { PROFILE_STATE_URL_KEY } from '../../../../common/constants';
import type { ProfileStateMap } from '../../../../common/context_awareness';
import { getReplayCacheContextKey } from './utils/get_replay_cache_context_key';
import { isReplayedLoad } from './utils/is_replayed_load';
import {
  CascadeEventDataKeys,
  CascadeEventName,
  TRACKED_CASCADE_EXCLUSION_REASONS,
} from '../components/layout/cascaded_documents/telemetry/event_definition';

export interface SavedSearchData {
  main$: DataMain$;
  documents$: DataDocuments$;
  totalHits$: DataTotalHits$;
}

export type DataMain$ = BehaviorSubject<DataMainMsg>;
export type DataDocuments$ = BehaviorSubject<DataDocumentsMsg>;
export type DataTotalHits$ = BehaviorSubject<DataTotalHitsMsg>;

export type DataRefetch$ = Subject<DataRefetchMsg>;

export type DataRefetchMsg = 'initial' | 'reset' | 'fetch_more' | undefined;

export interface DataMsg {
  fetchStatus: FetchStatus;
  error?: Error;
  query?: AggregateQuery | Query | undefined;
}

export interface DataMainMsg extends DataMsg {
  foundDocuments?: boolean;
}

export interface DataDocumentsMsg extends DataMsg {
  result?: DataTableRecord[];
  dataSource?: DataSource;
  esqlHeaderWarning?: string;
  interceptedWarnings?: SearchResponseWarning[]; // warnings (like shard failures)
  pagination?: IDslPagination<true>;
  approximationApplied?: boolean;
}

export interface DataTotalHitsMsg extends DataMsg {
  result?: number;
}

export interface DiscoverLatestFetchDetails {
  abortController?: AbortController;
}

export interface DiscoverDataStateContainer {
  /**
   * Implicitly starting fetching data from ES
   * Pass `initial` on the first load of a tab: only that load can reuse the tab's cached results.
   */
  fetch: (options?: { initial?: boolean }) => void;
  /**
   * Fetch more data from ES
   */
  fetchMore: () => void;
  /**
   * Container of data observables (orchestration, data table, total hits, available fields)
   */
  data$: SavedSearchData;
  /**
   * Observable triggering fetching data from ES
   */
  refetch$: DataRefetch$;
  /**
   * Emits when the chart should be fetched
   */
  fetchChart$: Observable<DiscoverLatestFetchDetails | null>;
  /**
   * Used to disable the next fetch that would otherwise be triggered by a URL state change
   */
  disableNextFetchOnStateChange$: BehaviorSubject<boolean>;
  /**
   * Start subscribing to other observables that trigger data fetches
   */
  subscribe: () => () => void;
  /**
   * resetting all data observable to initial state
   */
  reset: () => void;

  /**
   * cancels the running queries
   */
  cancel: () => void;

  /**
   * gets active AbortController for running queries
   */
  getAbortController: () => AbortController;

  /**
   * Available Inspector Adaptor allowing to get details about recent requests to ES
   */
  inspectorAdapters: {
    requests: RequestAdapter;
    lensRequests?: RequestAdapter;
  };
  /**
   * Return the initial fetch status
   *  UNINITIALIZED: data is not fetched initially, without user triggering it
   *  LOADING: data is fetched initially (when Discover is rendered, or data views are switched)
   */
  getInitialFetchStatus: () => FetchStatus;
  /**
   * Drops the tracked ES|QL source. The fetch subscribe calls this when the query
   * leaves ES|QL. Tests call it to reset column-default state between cases.
   */
  cleanupEsql: () => void;
}

/**
 * Container responsible for fetching of data in Discover Main
 * Either by triggering requests to Elasticsearch directly, or by
 * orchestrating unified plugins / components like the histogram
 */
export function getDataStateContainer({
  services,
  searchSessionManager,
  internalState,
  runtimeStateManager,
  urlStateStorage,
  injectCurrentTab,
  getCurrentTab,
}: {
  services: DiscoverServices;
  searchSessionManager: DiscoverSearchSessionManager;
  internalState: InternalStateStore;
  runtimeStateManager: RuntimeStateManager;
  urlStateStorage: IKbnUrlStateStorage;
  injectCurrentTab: TabActionInjector;
  getCurrentTab: () => TabState;
}): DiscoverDataStateContainer {
  const { data, uiSettings, toastNotifications } = services;
  const { timefilter } = data.query.timefilter;
  const inspectorAdapters = { requests: new RequestAdapter() };
  const fetchChart$ = new ReplaySubject<DiscoverLatestFetchDetails | null>(1);
  const disableNextFetchOnStateChange$ = new BehaviorSubject(false);
  let numberOfFetches = 0;
  let unsubscribeIsRequested = false;

  /**
   * The observable to trigger data fetching in UI
   * By refetch$.next('reset') rows and fieldcounts are reset to allow e.g. editing of runtime fields
   * to be processed correctly
   */
  const refetch$ = new Subject<DataRefetchMsg>();
  const getInitialFetchStatus = () => {
    if (getCurrentTab().skipInitialFetch || isEmptyEsqlQuery(getCurrentTab().appState.query)) {
      return FetchStatus.UNINITIALIZED;
    }
    const shouldSearchOnPageLoad =
      uiSettings.get<boolean>(SEARCH_ON_PAGE_LOAD_SETTING) ||
      internalState.getState().persistedDiscoverSession?.id !== undefined ||
      !timefilter.getRefreshInterval().pause ||
      searchSessionManager.hasSearchSessionIdInURL();
    return shouldSearchOnPageLoad ? FetchStatus.LOADING : FetchStatus.UNINITIALIZED;
  };

  // Reset fetchChart$ to avoid emitting stale values when re-mounting useDiscoverHistogram
  const resetFetchChart$ = () => {
    fetchChart$.next(null);
  };

  /**
   * Allows skipping any fetches that would occur from state updates in the callback
   */
  const withSkipNextFetch = async (callback: () => Promise<void>) => {
    disableNextFetchOnStateChange$.next(true);
    await callback();
    disableNextFetchOnStateChange$.next(false);
  };

  /**
   * The observables the UI (aka React component) subscribes to get notified about
   * the changes in the data fetching process (high level: fetching started, data was received)
   */
  const initialState = { fetchStatus: getInitialFetchStatus() };
  const dataSubjects: SavedSearchData = {
    main$: new BehaviorSubject<DataMainMsg>(initialState),
    documents$: new BehaviorSubject<DataDocumentsMsg>(initialState),
    totalHits$: new BehaviorSubject<DataTotalHitsMsg>(initialState),
  };

  // This is debugging code, helping you to understand which messages are sent to the data observables
  // Adding a debugger in the functions can be helpful to understand what triggers a message
  // dataSubjects.main$.subscribe((msg) => addLog('dataSubjects.main$', msg));
  // dataSubjects.documents$.subscribe((msg) => addLog('dataSubjects.documents$', msg));
  // dataSubjects.totalHits$.subscribe((msg) => addLog('dataSubjects.totalHits$', msg););
  // Add window.ELASTIC_DISCOVER_LOGGER = 'debug' to see messages in console

  /**
   * Subscribes to ES|QL fetches to handle state changes when loading or before a fetch completes
   */
  const { esqlFetchSubscribe, cleanupEsql } = buildEsqlFetchSubscribe({
    internalState,
    dataSubjects,
    getCurrentTab,
    injectCurrentTab,
    dataSourceService: services.dataSourceService,
  });

  // The main subscription to handle state changes
  dataSubjects.documents$.pipe(switchMap(esqlFetchSubscribe)).subscribe();
  // ES|QL source cleanup runs in esqlFetchSubscribe when the query is no longer ES|QL

  /**
   * handler emitted by `timefilter.getAutoRefreshFetch$()`
   * to notify when data completed loading and to start a new autorefresh loop
   */
  let autoRefreshDone: AutoRefreshDoneFn | undefined | null = null;
  const setAutoRefreshDone = (fn: AutoRefreshDoneFn | undefined) => {
    autoRefreshDone = fn;
  };

  const fetch$ = getFetch$({
    setAutoRefreshDone,
    data,
    main$: dataSubjects.main$,
    refetch$,
    searchSessionManager,
  }).pipe(
    filter(() => validateTimeRange(timefilter.getTime(), toastNotifications)),
    tap((val) => {
      // Don't reset inspector on pagination requests to preserve initial request
      if (val !== 'fetch_more') {
        inspectorAdapters.requests.reset();
      }
    }),
    map((val) => ({
      options: {
        initial: val === 'initial',
        reset: val === 'reset',
        fetchMore: val === 'fetch_more',
      },
    })),
    share()
  );
  let abortController: AbortController;
  let abortControllerFetchMore: AbortController;
  // the ES|QL query the cascade exclusion event was last reported for, so repeated fetches of the
  // same query (auto refresh, time range changes) don't re-report it
  let lastReportedCascadeExclusionQuery: string | undefined;

  function subscribe() {
    const subscription = fetch$
      .pipe(
        mergeMap(async ({ options }) => {
          numberOfFetches += 1;
          if (unsubscribeIsRequested) {
            unsubscribeIsRequested = false;
            subscription.unsubscribe();
          }

          const tabState = getCurrentTab();
          const {
            id: currentTabId,
            profileAppStateDefaults,
            dataRequestParams,
            appState,
            globalState,
          } = tabState;
          // Timefilter changes fetch via getFetch$(), not fetchQuery(). Skip empty
          // ES|QL so changing the date picker does not execute an invalid query.
          if (isEmptyEsqlQuery(appState.query)) {
            autoRefreshDone?.();
            autoRefreshDone = undefined;
            return;
          }
          const {
            scopedProfilesManager$,
            scopedEbtManager$,
            currentDataSource$,
            cascadedLeafDataSource$,
          } = selectTabRuntimeState(runtimeStateManager, currentTabId);
          const scopedProfilesManager = scopedProfilesManager$.getValue();
          const scopedEbtManager = scopedEbtManager$.getValue();
          const existingSource = currentDataSource$.getValue();
          const currentDataView = getDataViewOfSource(existingSource);
          const esqlSource = existingSource?.kind === 'esql' ? existingSource : undefined;

          let searchSessionId: string;
          let isSearchSessionRestored: boolean;
          let timeRangeAbsolute: TimeRange | undefined;
          let replayCacheLastFetched: string | undefined;

          if (options.fetchMore && dataRequestParams.searchSessionId) {
            searchSessionId = dataRequestParams.searchSessionId;
            isSearchSessionRestored = dataRequestParams.isSearchSessionRestored;
            timeRangeAbsolute = dataRequestParams.timeRangeAbsolute;
          } else {
            const contextKey = getReplayCacheContextKey({
              timeRange: timefilter.getTime(),
              pinnedFilters: globalState.filters ?? [],
              projectRouting: services.cps?.cpsManager?.getProjectRouting(),
            });

            ({
              searchSessionId,
              isSearchSessionRestored,
              timeRangeAbsolute,
              replayCacheLastFetched,
            } = searchSessionManager.getTabSearchSession({
              tabId: currentTabId,
              initial: options.initial,
              contextKey,
            }));
          }

          const searchSource = createSearchSource({
            dataView: currentDataView,
            appState,
            globalState,
            services,
          });

          const commonFetchParams: Omit<CommonFetchParams, 'abortController'> = {
            dataSubjects,
            initialFetchStatus: getInitialFetchStatus(),
            inspectorAdapters,
            searchSessionId,
            services,
            internalState,
            searchSource,
            scopedProfilesManager,
            scopedEbtManager,
            getCurrentTab,
            esqlSource,
          };

          cancel(AbortReason.REPLACED);

          if (options.fetchMore) {
            abortControllerFetchMore = new AbortController();
            const fetchMoreTracker = scopedEbtManager.trackQueryPerformanceEvent({
              eventName: 'discoverFetchMore',
              query: getCurrentTab().appState.query,
              timeRange: timeRangeAbsolute,
            });

            await fetchMoreDocuments({
              ...commonFetchParams,
              abortController: abortControllerFetchMore,
            });

            fetchMoreTracker.reportEvent({ requestAdapter: inspectorAdapters.requests });

            return;
          }

          internalState.dispatch(
            injectCurrentTab(internalStateActions.setDataRequestParams)({
              dataRequestParams: {
                timeRangeAbsolute,
                timeRangeRelative: timefilter.getTime(),
                searchSessionId,
                isSearchSessionRestored,
                replayCacheLastFetched,
              },
            })
          );

          internalState.dispatch(
            injectCurrentTab(internalStateActions.setCascadedDocumentsState)({
              cascadedDocumentsState: {
                ...getCurrentTab().cascadedDocumentsState,
                cascadedDocumentsMap: {},
              },
            })
          );
          cascadedLeafDataSource$.next(undefined);

          const { didProfileChange, isFirstResolution } =
            await scopedProfilesManager.resolveDataSourceProfile(
              {
                dataSource: getCurrentTab().appState.dataSource,
                dataView: currentDataView,
                query: getCurrentTab().appState.query,
              },
              resetFetchChart$
            );

          if (internalState.getState().tabs.unsafeCurrentId === currentTabId) {
            const currentProfileUrlState =
              urlStateStorage.get<ProfileStateMap>(PROFILE_STATE_URL_KEY) ?? undefined;
            const nextProfileUrlState = selectCurrentProfileUrlState({
              runtimeStateManager,
              tabId: currentTabId,
              profileStateMap: getCurrentTab().profileState,
              profileStateRegistry: services.profileStateRegistry,
            });

            if (!isEqual(currentProfileUrlState, nextProfileUrlState)) {
              await withSkipNextFetch(async () => {
                await urlStateStorage.set(PROFILE_STATE_URL_KEY, nextProfileUrlState, {
                  replace: true,
                });
              });
            }
          }

          let shouldApplyProfileAppStateDefaults = true;
          let appliedProfileAppStateDefaults = profileAppStateDefaults;

          // If the data source profile changed, we may need to restore previous profile state
          if (didProfileChange) {
            const profileId = scopedProfilesManager.getContexts().dataSourceContext.profileId;
            const profileAppStateSnapshot =
              getCurrentTab().profileAppStateDefaults.snapshotsByProfileId[profileId];
            const hasProfileAppStateSnapshot =
              profileAppStateSnapshot && Object.keys(profileAppStateSnapshot).length > 0;

            // Only apply the profile app state defaults if we have no profile state to restore
            shouldApplyProfileAppStateDefaults = !hasProfileAppStateSnapshot;

            if (hasProfileAppStateSnapshot) {
              await withSkipNextFetch(() =>
                internalState.dispatch(
                  injectCurrentTab(internalStateActions.updateAppStateAndReplaceUrl)({
                    appState: profileAppStateSnapshot,
                  })
                )
              );
            } else {
              // If it's not the first profile resolution (i.e. page load or tab init),
              // and there's no profile state to restore, fall back to shared layout state
              // and ensure any applicable profile app state defaults get applied
              if (!isFirstResolution) {
                await withSkipNextFetch(async () =>
                  internalState.dispatch(
                    injectCurrentTab(internalStateActions.setAppState)({
                      appState: {
                        ...getCurrentTab().appState,
                        hideChart: getChartHidden(services.storage, 'discover'),
                        hideTable: getTableHidden(services.storage, 'discover'),
                        hideSidebar: getSidebarHidden(services.storage, 'discover'),
                      },
                      isSystemTriggered: true,
                    })
                  )
                );

                appliedProfileAppStateDefaults = {
                  ...profileAppStateDefaults,
                  fieldsToReset: 'all',
                };
              }

              // If there is no profile state yet, sync a snapshot of the current
              // state so it can be restored when switching back to this profile
              internalState.dispatch(
                injectCurrentTab(internalStateActions.syncProfileAppStateSnapshot)({})
              );
            }
          }

          const resolvedProfileAppStateDefaults =
            shouldApplyProfileAppStateDefaults && existingSource
              ? getProfileAppStateDefaults({
                  scopedProfilesManager,
                  profileAppStateDefaults: appliedProfileAppStateDefaults,
                  dataSource: existingSource,
                  initialBreakdownField: getCurrentTab().appState.breakdownField,
                })
              : undefined;
          const preFetchStateUpdate = resolvedProfileAppStateDefaults?.getPreFetchState();

          if (preFetchStateUpdate) {
            await withSkipNextFetch(() =>
              internalState.dispatch(
                injectCurrentTab(internalStateActions.updateAppStateAndReplaceUrl)({
                  appState: preFetchStateUpdate,
                })
              )
            );
          }

          abortController = new AbortController();
          const { signal: fetchAbortSignal } = abortController;

          const query = getCurrentTab().appState.query;
          const isEsqlQuery = isOfAggregateQueryType(query);

          // Trigger chart fetching in parallel with the main request.
          fetchChart$.next({ abortController });

          // Cascade groups are derived purely from the query structure — update them synchronously
          // before fetchAll fires so they're already committed when main$ reaches COMPLETE.
          if (isEsqlQuery && services.discoverFeatureFlags.getCascadeLayoutEnabled()) {
            const { availableCascadeGroups, selectedCascadeGroups } =
              getCurrentTab().cascadedDocumentsState;
            const { groupByFields, exclusionReason } = getESQLStatsQueryMeta(query.esql);
            const newAvailableGroups = groupByFields.map((group) => group.field);

            // the query asked for a cascade we cannot serve yet, report it once per query so the
            // shapes users reach for can be weighed against what the experience supports
            if (
              exclusionReason &&
              TRACKED_CASCADE_EXCLUSION_REASONS.has(exclusionReason) &&
              lastReportedCascadeExclusionQuery !== query.esql
            ) {
              lastReportedCascadeExclusionQuery = query.esql;
              scopedEbtManager.trackCascadeEvent({
                [CascadeEventDataKeys.CASCADE_EVENT_NAME]: CascadeEventName.UNSUPPORTED_QUERY,
                [CascadeEventDataKeys.TAB_ID]: currentTabId,
                [CascadeEventDataKeys.EXCLUSION_REASON]: exclusionReason,
              });
            }

            const haveAvailableGroupsChanged = !isEqual(
              sortBy(availableCascadeGroups),
              sortBy(newAvailableGroups)
            );
            const newSelectedGroups = haveAvailableGroupsChanged
              ? newAvailableGroups.length > 0
                ? [newAvailableGroups[0]]
                : []
              : selectedCascadeGroups;
            internalState.dispatch(
              injectCurrentTab(internalStateActions.setCascadedDocumentsState)({
                cascadedDocumentsState: {
                  ...getCurrentTab().cascadedDocumentsState,
                  availableCascadeGroups: newAvailableGroups,
                  selectedCascadeGroups: newSelectedGroups,
                },
              })
            );
          } else if (!isEsqlQuery) {
            internalState.dispatch(
              injectCurrentTab(internalStateActions.setCascadedDocumentsState)({
                cascadedDocumentsState: {
                  ...getCurrentTab().cascadedDocumentsState,
                  availableCascadeGroups: [],
                  selectedCascadeGroups: [],
                },
              })
            );
          }

          const prevAutoRefreshDone = autoRefreshDone;
          const fetchAllTracker = scopedEbtManager.trackQueryPerformanceEvent({
            eventName: 'discoverFetchAll',
            query,
            timeRange: timeRangeAbsolute,
          });

          await fetchAll({
            ...commonFetchParams,
            reset: options.reset,
            abortController,
            onFetchRecordsComplete: async () => {
              const { dataSource } = dataSubjects.documents$.getValue();
              if (dataSource?.kind === 'esql') {
                internalState.dispatch(
                  injectCurrentTab(internalStateActions.publishFetchedEsqlSource)({ dataSource })
                );
              }

              const { profileAppStateDefaults: currentProfileAppStateDefaults } = getCurrentTab();

              if (currentProfileAppStateDefaults.resetId !== profileAppStateDefaults.resetId) {
                return;
              }

              const defaultColumns = uiSettings.get<string[]>(DEFAULT_COLUMNS_SETTING, []);
              const postFetchStateUpdate = resolvedProfileAppStateDefaults?.getPostFetchState({
                defaultColumns,
                dataSource: dataSource ?? existingSource,
                currentBreakdownField: getCurrentTab().appState.breakdownField,
              });

              if (postFetchStateUpdate) {
                await internalState.dispatch(
                  injectCurrentTab(internalStateActions.updateAppStateAndReplaceUrl)({
                    appState: postFetchStateUpdate,
                  })
                );
              }

              // Clear the profile app state default field-reset flags after data fetching
              // is done so refetches don't reset the state again
              internalState.dispatch(
                injectCurrentTab(internalStateActions.setProfileAppStateDefaultFieldsToReset)({
                  fieldsToReset: 'none',
                })
              );
            },
          });

          if (!fetchAbortSignal.aborted) {
            internalState.dispatch(
              injectCurrentTab(internalStateActions.setIsWarningCalloutDismissed)({
                isWarningCalloutDismissed: false,
              })
            );
          }

          fetchAllTracker.reportEvent({
            requestAdapter: inspectorAdapters.requests,
            approximationApplied: dataSubjects.documents$.getValue().approximationApplied,
            isReplayedLoad: isReplayedLoad({ replayCacheLastFetched }),
          });

          // If the autoRefreshCallback is still the same as when we started i.e. there was no newer call
          // replacing this current one, call it to make sure we tell that the auto refresh is done
          // and a new one can be scheduled. null is checked to always start initial looping.
          if (autoRefreshDone === prevAutoRefreshDone || prevAutoRefreshDone === null) {
            // if this function was set and is executed, another refresh fetch can be triggered
            autoRefreshDone?.();
            autoRefreshDone = undefined;
          }
        })
      )
      .subscribe();

    return () => {
      if (numberOfFetches > 0) {
        subscription.unsubscribe();
      } else {
        // to let the initial fetch to execute properly before unsubscribing
        unsubscribeIsRequested = true;
      }
    };
  }

  const fetchQuery = async ({ initial = false }: { initial?: boolean } = {}) => {
    const query = getCurrentTab().appState.query;
    if (isEmptyEsqlQuery(query)) {
      return;
    }

    if (getCurrentTab().skipInitialFetch) {
      // The tab has been initialized by an explicit search; later query-language
      // switches should fetch normally instead of returning to the empty state.
      internalState.dispatch(
        injectCurrentTab(internalStateActions.setSkipInitialFetch)({ skipInitialFetch: false })
      );
    }
    refetch$.next(initial ? 'initial' : undefined);
    return refetch$;
  };

  const fetchMore = () => {
    refetch$.next('fetch_more');
    return refetch$;
  };

  const reset = () => {
    sendResetMsg(dataSubjects, getInitialFetchStatus());
  };

  const cancel = (reason: AbortReason = AbortReason.CANCELED) => {
    const { cascadedDocumentsFetcher$ } = selectTabRuntimeState(
      runtimeStateManager,
      getCurrentTab().id
    );

    cascadedDocumentsFetcher$.getValue().cancelAllFetches();
    abortController?.abort(reason);
    abortControllerFetchMore?.abort(reason);
  };

  const getAbortController = () => {
    return abortController;
  };

  return {
    fetch: fetchQuery,
    fetchMore,
    data$: dataSubjects,
    refetch$,
    fetchChart$,
    disableNextFetchOnStateChange$,
    subscribe,
    reset,
    inspectorAdapters,
    getInitialFetchStatus,
    cancel,
    getAbortController,
    cleanupEsql,
  };
}
