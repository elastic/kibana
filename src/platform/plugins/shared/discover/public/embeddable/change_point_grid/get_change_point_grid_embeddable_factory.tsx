/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { EuiLoadingChart } from '@elastic/eui';
import type { ChangePointCardModel } from '@kbn/change-point-chart-viewer';
import { getAbsoluteTimeRange } from '@kbn/data-plugin/common';
import type { DataView } from '@kbn/data-views-plugin/common';
import type { ChangePointGridConfiguration, PublishesDiscoverParams } from '@kbn/discover-utils';
import type { AggregateQuery } from '@kbn/es-query';
import { getIndexPatternFromESQLQuery } from '@kbn/esql-utils';
import { i18n } from '@kbn/i18n';
import type { AbortReason } from '@kbn/kibana-utils-common';
import {
  apiPublishesDataLoading,
  combineCompatibleChildrenApis,
  initializeStateApi,
  initializeStateManager,
  initializeTimeRangeManager,
  initializeTitleManager,
  timeRangeComparators,
  titleComparators,
  useBatchedPublishingSubjects,
  type CanCancelRequests,
  type HasTypeDisplayName,
  type PublishesBlockingError,
  type PublishesDataLoading,
  type PublishesDataSources,
  type PublishesEsql,
  type PublishesRendered,
  type PublishesUnsavedChanges,
  type PublishesWritableTimeRange,
  type PublishesWritableTitle,
  type PublishingSubject,
  type StateComparators,
} from '@kbn/presentation-publishing';
import type {
  DefaultEmbeddableApi,
  EmbeddablePublicDefinition,
} from '@kbn/embeddable-plugin/public';
import type { UnifiedHistogramFetch$Arguments } from '@kbn/unified-histogram/types';
import { omit } from 'lodash';
import React, { useEffect, useMemo } from 'react';
import { BehaviorSubject, combineLatest, merge, ReplaySubject } from 'rxjs';
import { CHANGE_POINT_GRID_EMBEDDABLE_TYPE } from '../../../common';
import { ACTION_EXPLORE_DATA } from '../constants';
import type { DiscoverServices } from '../../build_services';
import type { ChangePointGridEmbeddableState } from '../../../server/embeddable/change_point_grid_schema';
import { ChangePointGridRenderer } from './change_point_grid_renderer';
import { getChangePointGridDiscoverLocatorParams } from './get_change_point_grid_discover_locator_params';
import { initializeChangePointGridFetch } from './initialize_change_point_grid_fetch';
import type { ChangePointGridSearchRequest } from './resolve_change_point_grid_search_request';

// A static panel stores variable values without the dashboard controls Discover needs to restore them.
const canOpenInDiscover = (
  searchContext: ChangePointGridSearchRequest | undefined,
  applyDashboardContext: boolean
): searchContext is ChangePointGridSearchRequest =>
  Boolean(searchContext) && (applyDashboardContext || !searchContext?.esqlVariables.length);

const defaultTitle = i18n.translate('discover.changePointGrid.defaultTitle', {
  defaultMessage: 'Change point charts',
});

/** Panel header title. Uses the ES|QL source when the query has one. */
const getDefaultPanelTitle = (esql: string): string => {
  const source = getIndexPatternFromESQLQuery(esql);
  if (!source) {
    return defaultTitle;
  }

  return i18n.translate('discover.changePointGrid.defaultTitleWithSource', {
    defaultMessage: 'Change points in {source}',
    values: { source },
  });
};

type ChangePointGridQueryState = Pick<ChangePointGridEmbeddableState, 'esql' | 'configuration'>;

const queryStateComparators: StateComparators<ChangePointGridQueryState> = {
  esql: 'referenceEquality',
  configuration: 'deepEquality',
};

type ChangePointGridApi = DefaultEmbeddableApi<ChangePointGridEmbeddableState> &
  HasTypeDisplayName &
  CanCancelRequests &
  PublishesDataLoading &
  PublishesBlockingError &
  PublishesRendered &
  PublishesDataSources<DataView> &
  PublishesEsql &
  PublishesUnsavedChanges &
  PublishesWritableTitle &
  PublishesWritableTimeRange &
  PublishesDiscoverParams & {
    configuration$: PublishingSubject<ChangePointGridConfiguration | undefined>;
    updateChangePointQuery: (update: {
      esql: string;
      configuration: ChangePointGridConfiguration | undefined;
    }) => void;
  };

export const getChangePointGridEmbeddableFactory = ({
  discoverServices,
}: {
  discoverServices: DiscoverServices;
}): EmbeddablePublicDefinition<ChangePointGridEmbeddableState, ChangePointGridApi> => ({
  type: CHANGE_POINT_GRID_EMBEDDABLE_TYPE,
  buildEmbeddable: async ({ initialState, finalizeApi, parentApi, uuid }) => {
    const titleManager = initializeTitleManager(initialState);
    const timeRangeManager = initializeTimeRangeManager(initialState);
    const queryStateManager = initializeStateManager<ChangePointGridQueryState>(
      {
        esql: initialState.esql,
        configuration: initialState.configuration,
      },
      {
        esql: '',
        configuration: undefined,
      },
      queryStateComparators
    );
    const defaultTitle$ = new BehaviorSubject<string | undefined>(
      getDefaultPanelTitle(initialState.esql)
    );
    const cards$ = new BehaviorSubject<ChangePointCardModel[] | undefined>(undefined);
    const searchContext$ = new BehaviorSubject<ChangePointGridSearchRequest | undefined>(undefined);
    const esql$ = new BehaviorSubject<AggregateQuery[]>([{ esql: initialState.esql }]);
    const approximationApplied$ = new BehaviorSubject<boolean | undefined>(undefined);
    const applyDashboardContext = initialState.apply_dashboard_context !== false;
    const canOpenInDiscover$ = new BehaviorSubject(false);
    const canOpenInDiscoverSubscription = searchContext$.subscribe((searchContext) =>
      canOpenInDiscover$.next(canOpenInDiscover(searchContext, applyDashboardContext))
    );
    const searchLoading$ = new BehaviorSubject<boolean | undefined>(true);
    const dataLoading$ = new BehaviorSubject<boolean | undefined>(true);
    const rendered$ = new BehaviorSubject(false);
    const dataSources$ = new BehaviorSubject<DataView[] | undefined>(undefined);
    const disabledActionIds$ = new BehaviorSubject<string[] | undefined>([ACTION_EXPLORE_DATA]);
    const blockingError$ = new BehaviorSubject<Error | undefined>(undefined);
    const refresh$ = new ReplaySubject<UnifiedHistogramFetch$Arguments>(1);
    const setRendered = (rendered: boolean) => rendered$.next(rendered);

    const syncDerivedEsqlSubjects = (previousEsql: string) => {
      const nextEsql = queryStateManager.api.esql$.getValue();
      if (nextEsql !== previousEsql) {
        esql$.next([{ esql: nextEsql }]);
        defaultTitle$.next(getDefaultPanelTitle(nextEsql));
      }
    };

    // The mini Lens charts run their own queries after the main search. They are not dashboard
    // children, so the panel tracks and cancels them itself.
    const chartApis$ = new BehaviorSubject<Record<string, CanCancelRequests>>({});
    let chartApiCount = 0;
    const registerChartApi = (chartApi: CanCancelRequests) => {
      const id = `chart-${chartApiCount++}`;
      chartApis$.next({ ...chartApis$.getValue(), [id]: chartApi });
      return () => chartApis$.next(omit(chartApis$.getValue(), id));
    };
    const loadingSubscription = combineLatest([
      searchLoading$,
      combineCompatibleChildrenApis<PublishesDataLoading, boolean | undefined>(
        { children$: chartApis$ },
        'dataLoading$',
        apiPublishesDataLoading,
        undefined,
        (values) => values.some(Boolean)
      ),
    ]).subscribe(([searchLoading, chartsLoading]) =>
      dataLoading$.next(Boolean(searchLoading || chartsLoading))
    );
    let cancelSearch: (reason?: AbortReason) => void = () => {};

    const stateApi = initializeStateApi<ChangePointGridEmbeddableState>({
      uuid,
      parentApi,
      serializeState: () => {
        const { esql, configuration } = queryStateManager.getLatestState();
        return {
          ...titleManager.getLatestState(),
          ...timeRangeManager.getLatestState(),
          esql,
          apply_dashboard_context: applyDashboardContext,
          ...(applyDashboardContext ? {} : { static_context: initialState.static_context }),
          ...(configuration ? { configuration } : {}),
        };
      },
      anyStateChange$: merge(
        titleManager.anyStateChange$,
        timeRangeManager.anyStateChange$,
        queryStateManager.anyStateChange$
      ),
      getComparators: () => ({
        ...titleComparators,
        ...timeRangeComparators,
        ...queryStateComparators,
        apply_dashboard_context: 'skip',
        static_context: 'skip',
      }),
      applySerializedState: (state) => {
        const previousEsql = queryStateManager.api.esql$.getValue();
        titleManager.reinitializeState(state);
        timeRangeManager.reinitializeState(state);
        queryStateManager.reinitializeState(state);
        syncDerivedEsqlSubjects(previousEsql);
      },
    });

    const api = finalizeApi({
      ...stateApi,
      ...titleManager.api,
      ...timeRangeManager.api,
      defaultTitle$,
      dataLoading$,
      rendered$,
      dataSources$,
      disabledActionIds$,
      blockingError$,
      esql$,
      approximationApplied$,
      configuration$: queryStateManager.api.configuration$,
      updateChangePointQuery: ({ esql: nextEsql, configuration: nextConfiguration }) => {
        const previousEsql = queryStateManager.api.esql$.getValue();
        queryStateManager.api.setEsql(nextEsql);
        queryStateManager.api.setConfiguration(nextConfiguration);
        syncDerivedEsqlSubjects(previousEsql);
      },
      canOpenInDiscover$,
      getDiscoverParams: async () => {
        const searchContext = searchContext$.getValue();
        if (!canOpenInDiscover(searchContext, applyDashboardContext)) return;
        return getChangePointGridDiscoverLocatorParams({
          esql: queryStateManager.api.esql$.getValue(),
          searchContext,
          parentApi,
        });
      },
      getTypeDisplayName: () => defaultTitle,
      cancelRequests: (reason?: AbortReason) => {
        cancelSearch(reason);
        Object.values(chartApis$.getValue()).forEach((chartApi) => chartApi.cancelRequests(reason));
        // Nothing else renders until the next search, so do not hold up dashboard render-complete.
        rendered$.next(true);
      },
    });

    const { cleanup: cleanupFetch, cancelRequests: cancelFetch } = initializeChangePointGridFetch({
      api,
      state: initialState,
      esqlQuery$: queryStateManager.api.esql$,
      discoverServices,
      cards$,
      searchContext$,
      // The chart hook only uses this emission as a rebuild trigger and ignores the payload.
      onCardsUpdated: () => refresh$.next(undefined as unknown as UnifiedHistogramFetch$Arguments),
      setDataLoading: (loading) => {
        // Charts reload only after the new cards arrive, so clear the previous completion as
        // soon as the search starts. Otherwise it is visible again the moment loading ends.
        if (loading) {
          rendered$.next(false);
        }
        searchLoading$.next(loading);
      },
      setDataViews: (dataViews) => dataSources$.next(dataViews),
      setSearchError: (error) => blockingError$.next(error),
      setApproximationApplied: (applied) => approximationApplied$.next(applied),
    });
    cancelSearch = cancelFetch;
    const cleanup = () => {
      loadingSubscription.unsubscribe();
      canOpenInDiscoverSubscription.unsubscribe();
      cleanupFetch();
    };

    return {
      api,
      Component: () => {
        useEffect(() => cleanup, []);

        const [cards, searchContext, isLoading, currentEsql] = useBatchedPublishingSubjects(
          cards$,
          searchContext$,
          dataLoading$,
          queryStateManager.api.esql$
        );
        const fetchParams = useMemo(
          () =>
            searchContext
              ? ({
                  // Mini charts compare annotation timestamps to this range, which is only
                  // valid once relative dates like `now-15m` are resolved to absolute ISO.
                  timeRange: getAbsoluteTimeRange(searchContext.timeRange),
                  esqlVariables: searchContext.esqlVariables,
                  searchSessionId: searchContext.searchSessionId,
                  lastReloadRequestTime: Date.now(),
                } as React.ComponentProps<typeof ChangePointGridRenderer>['fetchParams'])
              : undefined,
          [searchContext]
        );

        if (!searchContext || !fetchParams || !cards) {
          return isLoading ? <EuiLoadingChart size="l" /> : null;
        }

        return (
          <ChangePointGridRenderer
            esql={currentEsql}
            cards={cards}
            services={discoverServices}
            fetchParams={fetchParams}
            fetch$={refresh$}
            searchContext={{
              filters: searchContext.filters,
              query: searchContext.inputQuery,
            }}
            onRenderedChange={setRendered}
            registerChartApi={registerChartApi}
          />
        );
      },
    };
  },
});
