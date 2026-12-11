/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EMBEDDABLE_LOG_RATE_ANALYSIS_TYPE } from '@kbn/aiops-log-rate-analysis/constants';
import type { StartServicesAccessor } from '@kbn/core-lifecycle-browser';
import type { DataView } from '@kbn/data-views-plugin/common';
import type { EmbeddablePublicDefinition } from '@kbn/embeddable-plugin/public';
import { i18n } from '@kbn/i18n';
import { RequestCancellationManager } from '@kbn/ml-cancellable-search';
import { openLazyFlyout } from '@kbn/presentation-util';

import {
  apiHasExecutionContext,
  apiPublishesFilters,
  fetch$,
  initializeTimeRangeManager,
  initializeTitleManager,
  useBatchedPublishingSubjects,
  titleComparators,
  timeRangeComparators,
} from '@kbn/presentation-publishing';
import type { AbortReason } from '@kbn/kibana-utils-common';
import { initializeStateApi } from '@kbn/presentation-publishing';

import fastIsEqual from 'fast-deep-equal';
import React, { useEffect, useMemo } from 'react';
import useObservable from 'react-use/lib/useObservable';
import { BehaviorSubject, distinctUntilChanged, map, merge, skip, skipWhile } from 'rxjs';
import type { LogRateAnalysisEmbeddableState } from '@kbn/aiops-server-schemas/embeddables/log_rate_analysis';
import { getLogRateAnalysisEmbeddableWrapperComponent } from '../../shared_components';
import type { AiopsPluginStart, AiopsPluginStartDeps } from '../../types';
import { initializeLogRateAnalysisControls } from './initialize_log_rate_analysis_analysis_controls';
import type { LogRateAnalysisEmbeddableApi } from './types';
import { EmbeddableLogRateAnalysisUserInput } from './log_rate_analysis_config_input';
import { canUseAiops } from '../../capabilities';
import { normalizeStoredPanelTitle } from '../normalize_stored_panel_title';
import { getLogRateAnalysisDefaultTitle } from './default_title';

export type EmbeddableLogRateAnalysisType = typeof EMBEDDABLE_LOG_RATE_ANALYSIS_TYPE;

export const getLogRateAnalysisEmbeddableFactory = (
  getStartServices: StartServicesAccessor<AiopsPluginStartDeps, AiopsPluginStart>
) => {
  const factory: EmbeddablePublicDefinition<
    LogRateAnalysisEmbeddableState,
    LogRateAnalysisEmbeddableApi
  > = {
    type: EMBEDDABLE_LOG_RATE_ANALYSIS_TYPE,
    buildEmbeddable: async ({ initialState, finalizeApi, uuid, parentApi }) => {
      const [coreStart, pluginStart] = await getStartServices();
      canUseAiops(coreStart, true);
      const runtimeState = initialState;
      const timeRangeManager = initializeTimeRangeManager(initialState);
      const titleManager = initializeTitleManager({
        ...initialState,
        title: normalizeStoredPanelTitle(initialState.title),
      });
      const defaultTitle$ = new BehaviorSubject<string | undefined>(
        getLogRateAnalysisDefaultTitle()
      );

      const { logRateAnalysisControlsApi, serializeLogRateAnalysisChartState } =
        initializeLogRateAnalysisControls(runtimeState);

      const dataLoading$ = new BehaviorSubject<boolean | undefined>(true);
      const blockingError$ = new BehaviorSubject<Error | undefined>(undefined);

      const dataSources$ = new BehaviorSubject<DataView[] | undefined>([
        await pluginStart.data.dataViews.get(runtimeState.data_view_id),
      ]);

      const filtersApi = apiPublishesFilters(parentApi) ? parentApi : undefined;

      const stateApi = initializeStateApi<LogRateAnalysisEmbeddableState>({
        uuid,
        parentApi,
        serializeState: () => ({
          ...titleManager.getLatestState(),
          ...timeRangeManager.getLatestState(),
          ...serializeLogRateAnalysisChartState(),
        }),
        anyStateChange$: merge(
          timeRangeManager.anyStateChange$,
          titleManager.anyStateChange$,
          logRateAnalysisControlsApi.dataViewId.pipe(
            skip(1),
            map(() => undefined)
          )
        ),
        getComparators: () => ({
          data_view_id: 'referenceEquality',
          ...timeRangeComparators,
          ...titleComparators,
        }),
        applySerializedState: (nextState) => {
          const normalizedState = {
            ...nextState,
            title: normalizeStoredPanelTitle(nextState.title),
          };
          titleManager.reinitializeState(normalizedState);
          timeRangeManager.reinitializeState(normalizedState);
          logRateAnalysisControlsApi.updateUserInput(normalizedState);
        },
      });

      const requestCancellationManager = new RequestCancellationManager();

      const api = finalizeApi({
        ...timeRangeManager.api,
        ...titleManager.api,
        defaultTitle$,
        ...stateApi,
        ...logRateAnalysisControlsApi,
        getTypeDisplayName: () =>
          i18n.translate('xpack.aiops.logRateAnalysis.typeDisplayName', {
            defaultMessage: 'log rate analysis',
          }),
        isEditingEnabled: () => true,
        onEdit: async () => {
          openLazyFlyout({
            core: coreStart,
            parentApi,
            flyoutProps: {
              hideCloseButton: true,
              focusedPanelId: uuid,
              'data-test-subj': 'aiopsLogRateAnalysisEmbeddableInitializer',
              'aria-labelledby': 'logRateAnalysisConfig',
            },
            loadContent: async ({ closeFlyout }) => {
              const initState = serializeLogRateAnalysisChartState();
              return (
                <EmbeddableLogRateAnalysisUserInput
                  pluginStart={pluginStart}
                  logRateAnalysisControlsApi={logRateAnalysisControlsApi}
                  onConfirm={(result) => {
                    logRateAnalysisControlsApi.updateUserInput(result);
                    closeFlyout();
                  }}
                  onCancel={() => {
                    logRateAnalysisControlsApi.updateUserInput(initState);
                    closeFlyout();
                  }}
                  initialState={initState}
                />
              );
            },
          });
        },
        dataLoading$,
        blockingError$,
        dataSources$,
        cancelRequests: (reason?: AbortReason) => {
          requestCancellationManager.cancel(reason);
          // Without this the dashboard keeps showing the panel as loading, which keeps the
          // cancel button visible and blocks `waitForPanelsToLoad$`.
          dataLoading$.next(false);
        },
      });

      // Starting a new load lifts a previous cancellation.
      const fetchSubscription = merge(
        fetch$(api),
        logRateAnalysisControlsApi.dataViewId.pipe(skip(1))
      ).subscribe(() => requestCancellationManager.startLoad());

      const LogRateAnalysisEmbeddableWrapper = getLogRateAnalysisEmbeddableWrapperComponent(
        coreStart,
        pluginStart
      );

      const onLoading = (v: boolean) => dataLoading$.next(v);
      const onRenderComplete = () => {
        dataLoading$.next(false);
      };
      const onError = (error: Error) => {
        // A cancellation is not a panel error
        if (error?.name === 'AbortError') return;
        blockingError$.next(error);
      };

      return {
        api,
        Component: () => {
          if (!apiHasExecutionContext(parentApi)) {
            throw new Error('Parent API does not have execution context');
          }

          useEffect(() => {
            return () => fetchSubscription.unsubscribe();
          }, []);

          const [dataViewId] = useBatchedPublishingSubjects(api.dataViewId);

          const reload$ = useMemo(
            () =>
              fetch$(api).pipe(
                skipWhile((fetchContext) => !fetchContext.isReload),
                map((fetchContext) => Date.now())
              ),
            []
          );

          const searchContext$ = useMemo(
            () =>
              fetch$(api).pipe(
                map(({ timeRange, searchSessionId }) => ({ timeRange, searchSessionId })),
                distinctUntilChanged(fastIsEqual)
              ),
            []
          );

          const lastReloadRequestTime = useObservable(reload$, Date.now());
          const searchContext = useObservable(searchContext$);
          if (!searchContext) return null;

          const embeddingOrigin = apiHasExecutionContext(parentApi)
            ? parentApi.executionContext.type
            : undefined;

          return (
            <LogRateAnalysisEmbeddableWrapper
              filtersApi={filtersApi}
              dataViewId={dataViewId}
              timeRange={searchContext.timeRange}
              searchSessionId={searchContext.searchSessionId}
              onLoading={onLoading}
              onRenderComplete={onRenderComplete}
              onError={onError}
              embeddingOrigin={embeddingOrigin}
              lastReloadRequestTime={lastReloadRequestTime}
              requestCancellationManager={requestCancellationManager}
              parentApi={parentApi}
            />
          );
        },
      };
    },
  };

  return factory;
};
