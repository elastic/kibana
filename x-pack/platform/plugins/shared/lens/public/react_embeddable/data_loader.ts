/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { type KibanaExecutionContext } from '@kbn/core/public';
import { apiPublishesESQLVariables } from '@kbn/esql-types';
import { isExpressionValueError } from '@kbn/expressions-plugin/common';
import type { XYOverlay } from '@kbn/expression-xy-plugin/common';
import type {
  GetStateType,
  LensInternalApi,
  LensPublicCallbacks,
  LensRuntimeState,
  SharingSavedObjectProps,
  TextBasedPersistedState,
  UserMessagesDisplayLocationId,
} from '@kbn/lens-common';
import type { LensApi } from '@kbn/lens-common-2';
import {
  apiPublishesApproximation,
  apiPublishesProjectRouting,
  apiPublishesResolvedTimeRange,
  apiPublishesUnifiedSearch,
  fetch$,
  selectTimeRange,
  type FetchContext,
} from '@kbn/presentation-publishing';
import fastIsEqual from 'fast-deep-equal';
import { pick } from 'lodash';
import {
  BehaviorSubject,
  debounceTime,
  distinctUntilChanged,
  filter,
  map,
  merge,
  pipe,
  skip,
  tap,
  type Subscription,
} from 'rxjs';
import { apm } from '@elastic/apm-rum';
import { getEditPath } from '../../common/constants';
import { prepareCallbacks } from './expressions/callbacks';
import { getExpressionRendererParams } from './expressions/expression_params';
import {
  getMergedSearchContext,
  type MergedSearchContext,
} from './expressions/merged_search_context';
import {
  getXYOverlayProviderFailureMessage,
  getXYOverlayTruncationMessage,
  isXYOverlayProviderMessageId,
  loadXYOverlays,
  toChartOverlay,
} from '../xy_overlay_providers';
import { getLogError } from './expressions/telemetry';
import { getUsedDataViews } from './expressions/update_data_views';
import {
  getParentContext,
  getRenderMode,
  hasAnnotationGroupReference,
  updateAttributesWithAnnotation,
} from './helper';
import { addLog } from './logger';
import {
  apiHasLensComponentCallbacks,
  apiPublishesXYOverlayProvidersConfig,
  apiHasUserMessages,
  hasTablesAdapter,
  isPartialInspectorAdapters,
  type OnDataCallback,
} from './type_guards';
import type { LensEmbeddableStartServices } from './types';
import { buildUserMessagesHelpers } from './user_messages/api';

const blockingMessageDisplayLocations: UserMessagesDisplayLocationId[] = [
  'visualization',
  'visualizationOnEmbeddable',
];

export type ReloadReason =
  | 'ESQLvariables'
  | 'attributes'
  | 'refId'
  | 'overrides'
  | 'disableTriggers'
  | 'viewMode'
  | 'searchContext'
  | 'theme';

function getSearchContext(parentApi: unknown) {
  const unifiedSearch$ = apiPublishesUnifiedSearch(parentApi)
    ? pick(parentApi, 'filters$', 'query$', 'timeslice$', 'timeRange$')
    : {
        filters$: new BehaviorSubject(undefined),
        query$: new BehaviorSubject(undefined),
        timeslice$: new BehaviorSubject(undefined),
        timeRange$: new BehaviorSubject(undefined),
      };

  const { projectRouting$ } = apiPublishesProjectRouting(parentApi)
    ? parentApi
    : { projectRouting$: undefined };

  const { isApproximate$ } = apiPublishesApproximation(parentApi)
    ? parentApi
    : { isApproximate$: new BehaviorSubject(false) };

  return {
    filters: unifiedSearch$.filters$.getValue(),
    query: unifiedSearch$.query$.getValue(),
    // Reloads that do not come from `fetch$` (attributes, refId, overrides, theme) must use the
    // parent's resolved range too, or the panel drifts from its siblings during a replayed load.
    timeRange: selectTimeRange({
      local: undefined,
      parent: unifiedSearch$.timeRange$.getValue(),
      resolvedParent: apiPublishesResolvedTimeRange(parentApi)
        ? parentApi.resolvedTimeRange$.getValue()
        : undefined,
    }),
    timeslice: unifiedSearch$.timeslice$?.getValue(),
    esqlVariables: apiPublishesESQLVariables(parentApi)
      ? parentApi.esqlVariables$.getValue()
      : undefined,
    projectRouting: projectRouting$?.getValue(),
    isApproximate: isApproximate$.getValue(),
  };
}

/**
 * The function computes the expression used to render the panel and produces the necessary props
 * for the ExpressionWrapper component, binding any outer context to them.
 * @returns
 */
export function loadEmbeddableData(
  uuid: string,
  getState: GetStateType,
  api: LensApi,
  parentApi: unknown,
  internalApi: LensInternalApi,
  services: LensEmbeddableStartServices,
  metaInfo?: SharingSavedObjectProps,
  setApproximationApplied?: (value: boolean | undefined) => void
) {
  const { onLoad, onBeforeBadgesRender, ...callbacks } = apiHasLensComponentCallbacks(parentApi)
    ? parentApi
    : ({} as LensPublicCallbacks);

  const getConsumerMessages = () =>
    apiHasUserMessages(parentApi) ? (parentApi.userMessages ?? []) : [];

  const getExecutionContext = () => {
    const parentContext = getParentContext(parentApi);
    const lastState = getState();
    if (lastState.attributes) {
      const child: KibanaExecutionContext = {
        type: 'lens',
        name: lastState.attributes.visualizationType ?? '',
        id: uuid || 'new',
        // Prefer the panel-level title when it is set, falling back to the
        // chart's own title. With the `lens.apiFormat` path the chart title is
        // stripped from the wire format, so the panel title is the source of truth.
        description: lastState.title ?? lastState.attributes.title ?? '',
        url: `${services.coreStart.application.getUrlForApp('lens')}${getEditPath(
          lastState.ref_id
        )}`,
      };

      return parentContext
        ? {
            ...parentContext,
            child,
          }
        : child;
    }
  };

  // Some convenience api for the user messaging
  const {
    getUserMessages,
    addUserMessages,
    updateBlockingErrors,
    updateValidationErrors,
    updateWarnings,
    discardRuntimeMessages,
    removeUserMessages,
    updateMessages,
  } = buildUserMessagesHelpers(
    api,
    internalApi,
    services,
    onBeforeBadgesRender,
    metaInfo,
    getConsumerMessages
  );

  const dispatchBlockingErrorIfAny = () => {
    const blockingErrors = getUserMessages(blockingMessageDisplayLocations, {
      severity: 'error',
    });
    updateValidationErrors(blockingErrors);
    updateBlockingErrors(blockingErrors);
    if (blockingErrors.length > 0) {
      internalApi.dispatchError();
    }
    return blockingErrors.length > 0;
  };

  const onRenderComplete = () => {
    updateMessages(getUserMessages('embeddableBadge'));
    // No issues so far, blocking errors are handled directly by Lens from this point on
    if (!dispatchBlockingErrorIfAny()) {
      internalApi.dispatchRenderComplete();
    }
  };

  // Declared outside of `reload` to keep a stable identity: this ends up in the expression
  // renderer params, where a new reference makes the renderer rebuild its loader on each reload.
  const onRuntimeError = (error: Error) => {
    updateBlockingErrors(error);
    getLogError(getExecutionContext)('runtime');
  };

  // Stable for the same reason: the chart subscribes once and receives overlays after it renders.
  const overlays$ = new BehaviorSubject<readonly XYOverlay[]>([]);
  // Every emission re-renders the chart, so an empty list is only published to clear drawn overlays.
  const publishOverlays = (overlays: readonly XYOverlay[]) => {
    if (overlays.length || overlays$.getValue().length) {
      overlays$.next(overlays);
    }
  };
  const xyOverlayProviders$ = apiPublishesXYOverlayProvidersConfig(parentApi)
    ? parentApi.xyOverlayProviders$
    : undefined;
  let overlaysAbortController: AbortController | undefined;
  let lastOverlaysInput:
    | { state: LensRuntimeState; searchContext: MergedSearchContext }
    | undefined;

  const loadOverlays = async (state: LensRuntimeState, searchContext: MergedSearchContext) => {
    overlaysAbortController?.abort();
    lastOverlaysInput = { state, searchContext };
    const abortController = new AbortController();
    overlaysAbortController = abortController;
    if (removeUserMessages(isXYOverlayProviderMessageId)) {
      updateMessages(getUserMessages('embeddableBadge'));
    }
    const { overlays, failures, truncations } = await loadXYOverlays({
      registry: services.xyOverlayProviderRegistry,
      attributes: state.attributes,
      executionContext: services.coreStart.executionContext.withGlobalContext(
        getExecutionContext() ?? {}
      ),
      runtimeConfig: xyOverlayProviders$?.getValue(),
      searchContext,
      searchSessionId: api.searchSessionId$.getValue(),
      requestsAdapter: api.getInspectorAdapters().requests,
      abortSignal: abortController.signal,
      data: services.data,
    });
    if (abortController.signal.aborted) {
      return;
    }
    publishOverlays(overlays.map(toChartOverlay));
    if (failures.length || truncations.length) {
      addUserMessages([
        ...failures.map(getXYOverlayProviderFailureMessage),
        ...truncations.map(getXYOverlayTruncationMessage),
      ]);
      updateMessages(getUserMessages('embeddableBadge'));
    }
  };

  async function reload(
    // make reload easier to debug
    sourceId: ReloadReason,
    fetchContext?: FetchContext
  ) {
    addLog(`Embeddable reload reason: ${sourceId}`);

    const currentAbortController = internalApi.expressionAbortController$.getValue();

    // If the current controller is already aborted, create a fresh one for this reload
    // This happens when cancelRequests() was called before this reload started
    let activeController = currentAbortController;
    if (currentAbortController.signal.aborted) {
      activeController = new AbortController();
      internalApi.updateAbortController(activeController);
    }

    // reset the render on reload
    internalApi.dispatchRenderStart();

    // overlays belong to the previous data: drop them until the new ones are fetched
    overlaysAbortController?.abort();
    lastOverlaysInput = undefined;
    publishOverlays([]);

    // Hide badges while reloading. `onRenderComplete` republishes them.
    updateMessages([]);

    // notify about data loading
    internalApi.updateDataLoading(true);

    // the component is ready to load
    onLoad?.(true);

    const currentState = getState();

    // Lens only reads the inspector adapters, and the result only to tell whether overlays can load.
    // The signature OnDataCallback is used for consistency with the expressions plugin.
    const onDataCallback: OnDataCallback = (data, adapters, partial) => {
      const tables = hasTablesAdapter(adapters) ? adapters.tables?.tables : undefined;
      internalApi.updateVisualizationContext({ activeData: tables });
      if (setApproximationApplied) {
        const approximationApplied = tables
          ? Object.values(tables).some((t) => t.meta?.approximationApplied)
          : undefined;
        setApproximationApplied(approximationApplied || undefined);
      }

      // data has loaded
      internalApi.updateDataLoading(false);
      // The third argument here is an observable to let the
      // consumer to be notified on data change
      onLoad?.(
        false,
        isPartialInspectorAdapters(adapters) ? adapters : undefined,
        api.dataLoading$
      );

      api.loadViewUnderlyingData();

      updateWarnings();
      // Render can still go wrong, so perfor a new check
      dispatchBlockingErrorIfAny();

      // fetched after the final base data so overlay providers never delay the chart
      if (partial || isExpressionValueError(data)) {
        return;
      }
      loadOverlays(currentState, searchContext).catch((error) =>
        addLog(`Failed to load XY overlays: ${error}`)
      );
    };

    const { onRender, onData, handleEvent, disableTriggers } = prepareCallbacks(
      api,
      internalApi,
      parentApi,
      getState,
      services,
      getExecutionContext(),
      onDataCallback,
      onRenderComplete,
      callbacks
    );

    const searchContext = getMergedSearchContext(
      currentState,
      fetchContext ? fetchContext : getSearchContext(parentApi),
      api.timeRange$,
      parentApi,
      services
    );

    const [{ params, abortController, ...rest }, dataViewIds] = await Promise.all([
      getExpressionRendererParams(currentState, {
        searchContext,
        api,
        settings: {
          syncColors: currentState.syncColors,
          syncCursor: currentState.syncCursor,
          syncTooltips: currentState.syncTooltips,
        },
        renderMode: getRenderMode(parentApi),
        services,
        searchSessionId: api.searchSessionId$.getValue(),
        abortController: activeController,
        getExecutionContext,
        onRuntimeError,
        addUserMessages,
        onRender,
        onData,
        handleEvent,
        disableTriggers,
        forceDSL: (parentApi as { forceDSL?: boolean }).forceDSL,
        getDisplayOptions: internalApi.getDisplayOptions,
        overlays$,
      }),
      getUsedDataViews(
        currentState.attributes.references,
        currentState.attributes.state?.adHocDataViews,
        services.dataViews,
        {
          layers: (
            currentState.attributes.state?.datasourceStates?.textBased as
              | TextBasedPersistedState
              | undefined
          )?.layers,
          http: services.coreStart.http,
          projectRouting: searchContext.projectRouting,
        }
      ),
    ]);

    // Drop runtime errors from the old expression that can arrive during `await`.
    // (`dispatchBlockingErrorIfAny` reads these, so stale errors would skip rendering)
    discardRuntimeMessages();

    // update the visualization context before anything else
    // as it will be used to compute blocking errors also in case of issues
    internalApi.updateVisualizationContext({
      activeAttributes: currentState.attributes,
      mergedSearchContext: params?.searchContext || {},
      ...rest,
    });

    // Publish the used dataViews on the Lens API
    internalApi.updateDataViews(dataViewIds);

    // This will catch also failed loaded dataViews
    const hasBlockingErrors = dispatchBlockingErrorIfAny();

    if (params?.expression != null && !hasBlockingErrors) {
      internalApi.updateExpressionParams(params);
    }
  }

  // Build a custom operator to be resused for various observables
  function waitUntilChanged() {
    return pipe(distinctUntilChanged(fastIsEqual), skip(1));
  }

  const mergedSubscriptions = merge(
    // On state change, reload
    // this is used to refresh the chart on inline editing
    // just make sure to avoid to rerender if there's no substantial change
    // make sure to debounce one tick to make the refresh work
    internalApi.attributes$.pipe(
      waitUntilChanged(),
      tap(() => {
        // the ES|QL query may have changed, so recompute the args for view underlying data
        if (api.isTextBasedLanguage()) {
          api.loadViewUnderlyingData();
        }
      }),
      map(() => 'attributes' as ReloadReason)
    ),
    api.savedObjectId$.pipe(
      waitUntilChanged(),
      map(() => 'refId' as ReloadReason)
    ),
    internalApi.overrides$.pipe(
      waitUntilChanged(),
      map(() => 'overrides' as ReloadReason)
    ),
    internalApi.disableTriggers$.pipe(
      waitUntilChanged(),
      map(() => 'disableTriggers' as ReloadReason)
    ),
    // Visualizations resolve theme colors when the expression is built, so a live theme
    // switch needs a fresh expression.
    services.coreStart.theme.theme$.pipe(
      map(({ darkMode }) => darkMode),
      waitUntilChanged(),
      map(() => 'theme' as ReloadReason)
    )
  );

  const subscriptions: Subscription[] = [
    // on search context change, reload
    fetch$(api)
      .pipe(debounceTime(0))
      .subscribe((fetchContext) => reload('searchContext' as ReloadReason, fetchContext)),
    mergedSubscriptions.pipe(debounceTime(0)).subscribe(reload),
    // Capture blocking errors in APM for observability
    internalApi.blockingError$
      .pipe(filter((error): error is Error => error != null))
      .subscribe((error) => {
        const currentState = getState();
        const parentContext = getParentContext(parentApi);
        const meta = parentContext?.meta as Record<string, string | undefined> | undefined;
        const transaction = apm.getCurrentTransaction();
        if (transaction) {
          const span = transaction.startSpan('lens-chart-error', 'lens-embeddable');

          if (span) {
            span.addLabels({
              kibana_meta_metric_type: currentState.attributes?.visualizationType ?? 'unknown',
              kibana_meta_profile_id: meta?.profile_id ?? 'unknown',
              kibana_meta_metric_id: meta?.metric_id ?? 'unknown',
            });
            apm.captureError(error);
            // @ts-expect-error RUM types don't include outcome
            span.outcome = 'failure';
            span.end();
          }
        }
      }),
    // toggling overlay providers only refreshes the overlays, the base chart is untouched
    ...(xyOverlayProviders$
      ? [
          xyOverlayProviders$.pipe(waitUntilChanged()).subscribe(() => {
            if (!lastOverlaysInput) {
              return;
            }
            publishOverlays([]);
            loadOverlays(lastOverlaysInput.state, lastOverlaysInput.searchContext).catch((error) =>
              addLog(`Failed to load XY overlays: ${error}`)
            );
          }),
        ]
      : []),
    // make sure to reload on viewMode change
    api.viewMode$.subscribe(() => {
      // only reload if drilldowns are set
      if (getState().drilldowns?.length) {
        reload('viewMode');
      }
    }),
    // When a library annotation group is updated, fetch the latest data and push it
    // into attributes$ so the chart re-renders.
    services.eventAnnotationService.annotationGroupUpdated$
      .pipe(filter((updatedGroupId) => hasAnnotationGroupReference(getState(), updatedGroupId)))
      .subscribe(async (updatedGroupId) => {
        try {
          const libraryGroup =
            await services.eventAnnotationService.loadAnnotationGroup(updatedGroupId);
          const updated = updateAttributesWithAnnotation(getState(), updatedGroupId, libraryGroup);
          if (updated) {
            internalApi.updateAttributes(updated.attributes);
          }
        } catch (err) {
          addLog(`Failed to fetch annotation group ${updatedGroupId}: ${err}`);
        }
      }),
  ];
  // There are few key moments when errors are checked and displayed:
  // * at setup time (here) before the first expression evaluation
  // * at runtime => when the expression is running and ES/Kibana server could emit errors)
  // * at data time => data has arrived but for something goes wrong
  // * at render time => rendering happened but somethign went wrong
  // Bubble the error up to the embeddable system if any
  dispatchBlockingErrorIfAny();

  return {
    cleanup: () => {
      for (const subscription of subscriptions) {
        subscription.unsubscribe();
      }
      overlaysAbortController?.abort();
      overlays$.complete();
    },
  };
}
