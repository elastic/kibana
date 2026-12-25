/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type {
  UnifiedHistogramApi,
  UnifiedHistogramState,
  UnifiedHistogramVisContext,
  UseUnifiedHistogramProps,
} from '@kbn/unified-histogram';
import {
  canImportVisContext,
  UnifiedHistogramExternalVisContextStatus,
  UnifiedHistogramFetchStatus,
  type UnifiedHistogramFetchParamsExternal,
} from '@kbn/unified-histogram';
import { intersection } from 'lodash';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Observable } from 'rxjs';
import { distinctUntilChanged, filter, map, pairwise, startWith } from 'rxjs';
import useLatest from 'react-use/lib/useLatest';
import type { RequestAdapter } from '@kbn/inspector-plugin/common';
import { ESQL_TABLE_TYPE } from '@kbn/data-plugin/common';
import { isSameDataset, type EsqlSource } from '@kbn/data-source';
import { useProfileAccessor } from '../../../../context_awareness';
import { useDiscoverCustomization } from '../../../../customizations';
import { useDiscoverServices } from '../../../../hooks/use_discover_services';
import { FetchStatus } from '../../../types';
import {
  checkHitCount,
  sendCompleteMsg,
  sendErrorTo,
  sendPartialMsg,
} from '../../hooks/use_saved_search_messages';
import {
  type DiscoverAppState,
  selectTabCombinedFilters,
  useAppStateSelector,
} from '../../state_management/redux';
import type {
  DataDocumentsMsg,
  DiscoverLatestFetchDetails,
} from '../../state_management/discover_data_state_container';
import { useIsEsqlMode } from '../../hooks/use_is_esql_mode';
import {
  type InitialUnifiedHistogramLayoutProps,
  internalStateActions,
  useCurrentDataSource,
  useCurrentTabAction,
  useCurrentTabSelector,
  useCurrentTabDataStateContainer,
  useInternalStateDispatch,
} from '../../state_management/redux';
import { useDataState } from '../../hooks/use_data_state';
import { getDefinedControlGroupState } from '../../state_management/utils/get_defined_control_group_state';

const LENS_ACTIONS_OPTIONS: UseUnifiedHistogramProps['lensActionsOptions'] = {
  navigation: { originatingApp: 'discover' },
  telemetrySource: 'discover',
};

const TAB_ATTRIBUTE_TO_TRIGGER_CHART_FETCH: Array<keyof UnifiedHistogramFetchParamsExternal> = [
  'externalVisContext',
  'breakdownField',
  'timeInterval',
];

/**
 * A new source for the same dataset (revert → setDataView) is not a source change.
 * Classic compares `id`. ES|QL compares `datasetId`, because `id` is a query hash
 * and changes when the query text changes even if FROM, time field, and project
 * routing stay the same.
 */
function hasFetchParamChanged(
  previous: UnifiedHistogramFetchParamsExternal,
  next: UnifiedHistogramFetchParamsExternal,
  key: keyof UnifiedHistogramFetchParamsExternal
): boolean {
  if (key === 'dataSource') {
    if (!previous.dataSource && !next.dataSource) {
      return false;
    }
    return !isSameDataset(previous.dataSource, next.dataSource);
  }
  return previous[key] !== next[key];
}

export interface UseUnifiedHistogramOptions {
  initialLayoutProps?: InitialUnifiedHistogramLayoutProps;
}

export const useDiscoverHistogram = (
  options?: UseUnifiedHistogramOptions
): UseUnifiedHistogramProps & {
  setUnifiedHistogramApi: (api: UnifiedHistogramApi) => void;
  onChartLoaded: (fetchAbortController: AbortController | undefined) => void;
} => {
  const services = useDiscoverServices();
  const dataStateContainer = useCurrentTabDataStateContainer();
  const {
    data$: { main$, documents$, totalHits$ },
    inspectorAdapters,
    getAbortController,
  } = dataStateContainer;
  const isEsqlMode = useIsEsqlMode();
  const dispatch = useInternalStateDispatch();
  const updateAppState = useCurrentTabAction(internalStateActions.updateAppState);
  const documentsState = useDataState(documents$);
  // The abort controller of the fetch for which a chart finished loading with results
  const [chartLoadedFor, setChartLoadedFor] = useState<AbortController>();
  const isChartLoading =
    isEsqlMode &&
    documentsState?.fetchStatus === FetchStatus.LOADING &&
    chartLoadedFor !== getAbortController();

  const chartHidden = useAppStateSelector((state) => state.hideChart);
  // read in onChartLoaded without changing it, a new callback would replay the last chart result
  const chartHiddenRef = useLatest(chartHidden);

  const onChartLoaded = useCallback(
    (fetchAbortController: AbortController | undefined) => {
      // ignore a hidden chart and charts of an older or aborted fetch, they must not reveal the
      // results of the current one
      if (
        chartHiddenRef.current ||
        !fetchAbortController ||
        fetchAbortController.signal.aborted ||
        fetchAbortController !== getAbortController()
      ) {
        return;
      }

      setChartLoadedFor(fetchAbortController);
      // dismiss the loading overlay while documents continue loading
      sendPartialMsg(main$);

      if (documents$.getValue().fetchStatus === FetchStatus.ERROR) {
        // the documents already failed, show the chart instead of the full page error
        sendCompleteMsg(main$);
      }
    },
    [chartHiddenRef, getAbortController, main$, documents$]
  );

  /**
   * API initialization
   */

  const [unifiedHistogramApi, setUnifiedHistogramApi] = useState<UnifiedHistogramApi>();

  /**
   * Sync Unified Histogram state with Discover state
   */

  useEffect(() => {
    const subscription = createUnifiedHistogramStateObservable(
      unifiedHistogramApi?.state$
    )?.subscribe((changes) => {
      const { lensRequestAdapter, hideChart } = changes;

      if ('lensRequestAdapter' in changes) {
        inspectorAdapters.lensRequests = lensRequestAdapter;
      }

      if (typeof hideChart === 'boolean') {
        // `updateAppState`checks internally for value changes before dispatching any action
        dispatch(
          updateAppState({
            appState: {
              hideChart,
            },
          })
        );
      }
    });

    return () => {
      subscription?.unsubscribe();
    };
  }, [dispatch, inspectorAdapters, unifiedHistogramApi?.state$, updateAppState]);

  /**
   * Sync URL query params with Unified Histogram
   */

  useEffect(() => {
    if (unifiedHistogramApi && typeof chartHidden === 'boolean') {
      unifiedHistogramApi.setChartHidden(chartHidden);
    }
  }, [chartHidden, unifiedHistogramApi]);

  const previousFetchParamsRef = useRef<UnifiedHistogramFetchParamsExternal | null>(null);

  /**
   * Total hits
   */

  const setTotalHitsError = useMemo(() => sendErrorTo(totalHits$), [totalHits$]);

  useEffect(() => {
    const subscription = createTotalHitsObservable(unifiedHistogramApi?.state$)?.subscribe(
      ({ status, result }) => {
        if (isEsqlMode) {
          // Discover manages ES|QL total hits during docs fetching, a completed chart with results
          // is only used to reveal it while documents continue loading
          if (
            status === UnifiedHistogramFetchStatus.complete &&
            typeof result === 'number' &&
            result > 0
          ) {
            onChartLoaded(previousFetchParamsRef.current?.abortController);
          }
          return;
        }

        if (result instanceof Error) {
          // Set totalHits$ to an error state
          setTotalHitsError(result);
          return;
        }

        const { result: totalHitsResult } = totalHits$.getValue();

        if (
          (status === UnifiedHistogramFetchStatus.loading ||
            status === UnifiedHistogramFetchStatus.uninitialized) &&
          totalHitsResult &&
          typeof result !== 'number'
        ) {
          // ignore the histogram initial loading state if discover state already has a total hits value
          return;
        }

        const fetchStatus = status.toString() as FetchStatus;

        // Do not sync the loading state since it's already handled by fetchAll
        if (fetchStatus !== FetchStatus.LOADING) {
          totalHits$.next({
            fetchStatus,
            result,
          });
        }

        if (status !== UnifiedHistogramFetchStatus.complete || typeof result !== 'number') {
          return;
        }

        // Check the hits count to set a partial or no results state
        checkHitCount(main$, result);
      }
    );

    return () => {
      subscription?.unsubscribe();
    };
  }, [
    isEsqlMode,
    main$,
    totalHits$,
    setTotalHitsError,
    unifiedHistogramApi?.state$,
    onChartLoaded,
  ]);

  /**
   * Request params
   */
  const requestParams = useCurrentTabSelector((state) => state.dataRequestParams);
  const currentTabControlState = useCurrentTabSelector((tab) => tab.attributes.controlGroupState);
  const {
    timeRangeRelative: relativeTimeRange,
    timeRangeAbsolute: timeRange,
    searchSessionId,
  } = requestParams;

  const currentDataSource = useCurrentDataSource();

  const histogramCustomization = useDiscoverCustomization('unified_histogram');

  const query = useAppStateSelector((state) => state.query);
  const filters = useCurrentTabSelector(selectTabCombinedFilters);
  const timeInterval = useAppStateSelector((state) => state.interval);
  const breakdownField = useAppStateSelector((state) => state.breakdownField);
  const esqlVariables = useCurrentTabSelector((tab) => tab.esqlVariables);
  const esqlApproximation = useAppStateSelector((state) => state.esqlApproximation);
  const visContext = useCurrentTabSelector((tab) => tab.attributes.visContext);

  const getModifiedVisAttributesAccessor = useProfileAccessor('getModifiedVisAttributes');
  const getModifiedVisAttributes = useCallback<
    NonNullable<UnifiedHistogramFetchParamsExternal['getModifiedVisAttributes']>
  >(
    (attributes) => getModifiedVisAttributesAccessor((params) => params.attributes)({ attributes }),
    [getModifiedVisAttributesAccessor]
  );

  const collectedFetchParams: UnifiedHistogramFetchParamsExternal | undefined = useMemo(() => {
    return {
      searchSessionId,
      requestAdapter: inspectorAdapters.requests,
      dataSource: currentDataSource,
      query,
      filters,
      timeRange,
      relativeTimeRange,
      breakdownField,
      timeInterval,
      esqlVariables,
      isApproximate: esqlApproximation,
      controlsState: getDefinedControlGroupState(currentTabControlState),
      // visContext should be in sync with current query
      externalVisContext: isEsqlMode && canImportVisContext(visContext) ? visContext : undefined,
      getModifiedVisAttributes,
    } satisfies UnifiedHistogramFetchParamsExternal;
  }, [
    breakdownField,
    timeInterval,
    currentTabControlState,
    currentDataSource,
    esqlVariables,
    esqlApproximation,
    filters,
    inspectorAdapters.requests,
    isEsqlMode,
    timeRange,
    relativeTimeRange,
    searchSessionId,
    query,
    visContext,
    getModifiedVisAttributes,
  ]);

  const triggerUnifiedHistogramFetch = useLatest(
    (latestFetchDetails: DiscoverLatestFetchDetails | undefined) => {
      const esqlSource = currentDataSource?.kind === 'esql' ? currentDataSource : undefined;
      const table = getUnifiedHistogramTableForEsql({
        documentsValue: documents$.getValue(),
        currentDataSource: esqlSource,
      });

      const nextFetchParams = {
        ...collectedFetchParams,
        abortController: latestFetchDetails?.abortController ?? getAbortController(),
        table: esqlSource && !latestFetchDetails ? table : undefined,
      };
      previousFetchParamsRef.current = nextFetchParams;
      unifiedHistogramApi?.fetch(nextFetchParams);
    }
  );

  const [pendingFetch, setPendingFetch] = useState<{
    details: DiscoverLatestFetchDetails;
  } | null>(null);
  const lastHandledFetchRef = useRef<{ details: DiscoverLatestFetchDetails } | null>(null);

  /**
   * Data fetching
   */
  useEffect(() => {
    if (!unifiedHistogramApi) {
      return;
    }

    const subscription = dataStateContainer.fetchChart$.subscribe((latestFetchDetails) => {
      if (latestFetchDetails) {
        // Queue through React state so the fetch runs after batched Redux/state updates commit
        setPendingFetch({ details: latestFetchDetails });
      }
    });

    return () => {
      subscription.unsubscribe();
    };
  }, [dataStateContainer.fetchChart$, unifiedHistogramApi]);

  useEffect(() => {
    if (!unifiedHistogramApi) {
      return;
    }

    if (pendingFetch && pendingFetch !== lastHandledFetchRef.current) {
      lastHandledFetchRef.current = pendingFetch;
      triggerUnifiedHistogramFetch.current(pendingFetch.details);
      return;
    }

    const previousFetchParams = previousFetchParamsRef.current;
    if (!collectedFetchParams || !previousFetchParams) {
      return;
    }
    const changedParams = Object.keys(collectedFetchParams).filter((key) =>
      hasFetchParamChanged(
        previousFetchParams,
        collectedFetchParams,
        key as keyof UnifiedHistogramFetchParamsExternal
      )
    );

    if (
      changedParams.length > 0 &&
      intersection(changedParams, TAB_ATTRIBUTE_TO_TRIGGER_CHART_FETCH).length ===
        changedParams.length
    ) {
      // if changes happen only in the TAB_ATTRIBUTE_TO_TRIGGER_CHART_FETCH attributes, then trigger a separate chart refetch
      // as we know that for these attributes we don't refetch documents (hence no fetchChart$ emission will happen)
      triggerUnifiedHistogramFetch.current(undefined);
    }
  }, [collectedFetchParams, pendingFetch, triggerUnifiedHistogramFetch, unifiedHistogramApi]);

  const updateAttributes = useCurrentTabAction(internalStateActions.updateAttributes);
  const setOverriddenVisContextAfterInvalidation = useCurrentTabAction(
    internalStateActions.setOverriddenVisContextAfterInvalidation
  );

  const onVisContextChanged = useCallback(
    (
      nextVisContext: UnifiedHistogramVisContext | undefined,
      externalVisContextStatus: UnifiedHistogramExternalVisContextStatus
    ) => {
      switch (externalVisContextStatus) {
        case UnifiedHistogramExternalVisContextStatus.manuallyCustomized:
          // if user customized the visualization manually
          // (only this action should trigger Unsaved changes badge)
          dispatch(
            updateAttributes({
              attributes: { visContext: nextVisContext },
            })
          );
          dispatch(
            setOverriddenVisContextAfterInvalidation({
              overriddenVisContextAfterInvalidation: undefined,
            })
          );
          break;
        case UnifiedHistogramExternalVisContextStatus.automaticallyOverridden:
          // if the visualization was invalidated as incompatible and rebuilt
          // (it will be used later for saving the visualization via Save button)
          dispatch(
            setOverriddenVisContextAfterInvalidation({
              overriddenVisContextAfterInvalidation: nextVisContext,
            })
          );
          break;
        case UnifiedHistogramExternalVisContextStatus.automaticallyCreated:
        case UnifiedHistogramExternalVisContextStatus.applied:
          // clearing the value in the internal state so we don't use it during saved search saving
          dispatch(
            setOverriddenVisContextAfterInvalidation({
              overriddenVisContextAfterInvalidation: undefined,
            })
          );
          break;
        case UnifiedHistogramExternalVisContextStatus.unknown:
          // using `{}` to overwrite the value inside the saved search SO during saving
          dispatch(
            setOverriddenVisContextAfterInvalidation({
              overriddenVisContextAfterInvalidation: {},
            })
          );
          break;
      }
    },
    [dispatch, setOverriddenVisContextAfterInvalidation, updateAttributes]
  );

  const onBreakdownFieldChange = useCallback<
    NonNullable<UseUnifiedHistogramProps['onBreakdownFieldChange']>
  >(
    (nextBreakdownField) => {
      if (nextBreakdownField !== breakdownField) {
        dispatch(updateAppState({ appState: { breakdownField: nextBreakdownField } }));
      }
    },
    [breakdownField, dispatch, updateAppState]
  );

  const onTimeIntervalChange = useCallback<
    NonNullable<UseUnifiedHistogramProps['onTimeIntervalChange']>
  >(
    (nextTimeInterval) => {
      if (nextTimeInterval !== timeInterval) {
        dispatch(updateAppState({ appState: { interval: nextTimeInterval } }));
      }
    },
    [timeInterval, dispatch, updateAppState]
  );

  return useMemo(
    () => ({
      setUnifiedHistogramApi,
      enableLensVisService: true,
      services,
      localStorageKeyPrefix: 'discover',
      lensActionsOptions: LENS_ACTIONS_OPTIONS,
      initialState: {
        chartHidden,
        topPanelHeight: options?.initialLayoutProps?.topPanelHeight,
        totalHitsStatus: UnifiedHistogramFetchStatus.loading,
        totalHitsResult: undefined,
      },
      onFilter: histogramCustomization?.onFilter,
      onBrushEnd: histogramCustomization?.onBrushEnd,
      withDefaultActions: histogramCustomization?.withDefaultActions,
      disabledActions: histogramCustomization?.disabledActions,
      isChartLoading,
      onChartLoaded,
      onVisContextChanged: isEsqlMode ? onVisContextChanged : undefined,
      onBreakdownFieldChange,
      onTimeIntervalChange,
    }),
    [
      chartHidden,
      histogramCustomization?.disabledActions,
      histogramCustomization?.onBrushEnd,
      histogramCustomization?.onFilter,
      histogramCustomization?.withDefaultActions,
      isEsqlMode,
      isChartLoading,
      onChartLoaded,
      onBreakdownFieldChange,
      onTimeIntervalChange,
      onVisContextChanged,
      options?.initialLayoutProps?.topPanelHeight,
      services,
    ]
  );
};

// Use pairwise to diff the previous and current state (starting with undefined to ensure
// pairwise triggers after a single emission), and return an object containing only the
// changed properties. By only including the changed properties, we avoid accidentally
// overwriting other state properties that may have been updated between the time this
// obersverable was triggered and the time the state changes are applied.
const createUnifiedHistogramStateObservable = (state$?: Observable<UnifiedHistogramState>) => {
  return state$?.pipe(
    startWith(undefined),
    pairwise(),
    map(([prev, curr]) => {
      const changes: Partial<DiscoverAppState> & { lensRequestAdapter?: RequestAdapter } = {};

      if (!curr) {
        return changes;
      }

      if (!prev || prev.lensRequestAdapter !== curr.lensRequestAdapter) {
        changes.lensRequestAdapter = curr.lensRequestAdapter;
      }

      if (!prev || prev.chartHidden !== curr.chartHidden) {
        changes.hideChart = curr.chartHidden;
      }

      return changes;
    }),
    filter((changes) => Object.keys(changes).length > 0)
  );
};

const createTotalHitsObservable = (state$?: Observable<UnifiedHistogramState>) => {
  return state$?.pipe(
    map((state) => ({ status: state.totalHitsStatus, result: state.totalHitsResult })),
    distinctUntilChanged((prev, curr) => prev.status === curr.status && prev.result === curr.result)
  );
};

function getUnifiedHistogramTableForEsql({
  documentsValue,
  currentDataSource,
}: {
  documentsValue: DataDocumentsMsg | undefined;
  currentDataSource: EsqlSource | undefined;
}) {
  if (!currentDataSource) {
    return undefined;
  }

  // Provide a pre-fetched data table only when documents are already available,
  // so Lens can reuse the rows for suggestion enrichment without an extra request.
  // The columns of the chart itself come from the EsqlSource (its eager DESCRIBE query), so the
  // chart doesn't wait for the documents.
  const isDocumentsComplete =
    documentsValue?.result &&
    [FetchStatus.COMPLETE, FetchStatus.ERROR].includes(documentsValue.fetchStatus);

  return isDocumentsComplete
    ? {
        type: 'datatable' as const,
        rows: documentsValue!.result!.map((r) => r.raw),
        columns: [...currentDataSource.resultColumns],
        meta: { type: ESQL_TABLE_TYPE },
      }
    : undefined;
}
