/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React, { Suspense, lazy, useEffect, useRef } from 'react';
import { EuiLoadingChart } from '@elastic/eui';
import type { CoreStart } from '@kbn/core/public';
import { fromStoredFilters } from '@kbn/as-code-filters-transforms';
import { toAsCodeQuery, toStoredQuery } from '@kbn/as-code-shared-transforms';
import type { DataView } from '@kbn/data-views-plugin/public';
import { AbortReason } from '@kbn/kibana-utils-common';
import { dispatchRenderComplete } from '@kbn/kibana-utils-browser';
import type { HasInspectorAdapters } from '@kbn/inspector-plugin/public';
import type {
  DefaultEmbeddableApi,
  EmbeddablePublicDefinition,
  HasDrilldowns,
} from '@kbn/embeddable-plugin/public';
import {
  BehaviorSubject,
  combineLatest,
  distinctUntilChanged,
  EMPTY,
  filter,
  map,
  merge,
  skip,
  switchMap,
  tap,
} from 'rxjs';
import { isOfQueryType, type AggregateQuery, type Filter, type Query } from '@kbn/es-query';
import { isEqual } from 'lodash';
import { ON_APPLY_FILTER } from '@kbn/ui-actions-plugin/common/trigger_ids';
import {
  apiHasExecutionContext,
  apiIsPresentationContainer,
  areTriggersDisabled,
  fetch$,
  getInheritedViewMode,
  initializeStateManager,
  initializeStateApi,
  initializeTimeRangeManager,
  initializeTitleManager,
  type CanCancelRequests,
  type HasEditCapabilities,
  type HasLibraryTransforms,
  type ProjectRoutingOverrides,
  type PublishesBlockingError,
  type PublishesDataLoading,
  type PublishesDataSources,
  type PublishesWritableDescription,
  type PublishesWritableTitle,
  type PublishesEsql,
  type PublishesWritableUnifiedSearch,
  type PublishesProjectRoutingOverrides,
  type PublishesRendered,
  type HasSupportedTriggers,
  type SupportsJsonExport,
  timeRangeComparators,
  titleComparators,
  useBatchedPublishingSubjects,
} from '@kbn/presentation-publishing';
import { VEGA_EMBEDDABLE_TYPE } from '@kbn/vega-constants';
import { getEsqlQueriesFromSpec } from '@kbn/vega-utils';
import {
  getLegacyReferencePanelToSave,
  isLegacyReferenceState,
} from '@kbn/visualizations-plugin/common/utils';
import { VEGA_SUPPORTED_TRIGGERS } from '../../common/constants';
import { VEGA_EVENT_APPLY_FILTER } from '../constants';
import type { VegaEvent } from '../types';
import type { VegaPluginStartDependencies, VegaVisualizationDependencies } from '../plugin';
import type { VegaRenderDescriptor } from '../data_model/types';
import { parseSpec } from '../lib/parse_spec';
import { extractIndexPatternsFromSpec } from '../lib/extract_index_pattern';
import { getDefaultDataView } from '../lib/get_default_data_view';
import {
  isVegaByReferenceState,
  type VegaLegacyReferenceState,
  type VegaPanelState,
} from '../../common/utils';
import { toPanelFilters, type VegaEditableState } from '../lib/editable_state';
import {
  createVegaLibraryClient,
  hasVegaLibraryItemWithTitle,
} from '../library/vega_library_client';
import { getLegacyVegaVisualization } from '../library/legacy_vega_visualization_client';
import { extractProjectRoutingOverrides } from '../lib/extract_project_routing_overrides';
import { reportVegaRender } from '../lib/vega_render_telemetry';
import { getDataViews } from '../services';
import { createInspectorAdapters } from '../vega_inspector';
import type { VegaByReferenceState, VegaByValueState } from '../../server/embeddable/schema';
// Frame only. The spec editor stays a separate lazy chunk inside this module, so Edit does not
// wait on `vega_editor_flyout` before the flyout can render.
import { VegaEditorFlyout } from './vega_editor_flyout';
import { openVegaEditor } from './open_vega_editor';

const LazyVegaVisComponent = lazy(() =>
  import('../async_services').then(({ VegaVisComponent }) => ({ default: VegaVisComponent }))
);

/**
 * Everything `VegaVisComponent` needs for one render, captured together so that `showWarnings` can
 * only change alongside a new `visData` identity. The component rebuilds its Vega view when
 * `showWarnings` changes but only draws when `visData` changes, so the two must move as a pair.
 */
interface VegaRenderInput {
  showWarnings: boolean;
  visData: VegaRenderDescriptor;
}

/**
 * API of the dedicated Dashboard Vega panel. The panel stores its spec by value, or references a
 * Vega library item or a legacy Vega visualization.
 */
export type VegaEmbeddableApi = DefaultEmbeddableApi<VegaPanelState> &
  HasLibraryTransforms<VegaByReferenceState, VegaByValueState> &
  CanCancelRequests &
  HasDrilldowns &
  HasEditCapabilities &
  HasInspectorAdapters &
  HasSupportedTriggers &
  SupportsJsonExport &
  PublishesBlockingError &
  PublishesDataLoading &
  PublishesWritableDescription &
  PublishesWritableTitle &
  PublishesEsql &
  PublishesWritableUnifiedSearch &
  PublishesProjectRoutingOverrides &
  PublishesDataSources<DataView> &
  PublishesRendered & {
    /** Returns the editor panel content for an already-open flyout. */
    getEditPanel?: (options: {
      ariaLabelledBy: string;
      closeFlyout?: () => void;
      isNewPanel?: boolean;
    }) => Promise<JSX.Element | undefined>;
  };

// The library item or legacy Vega visualization owns the query and filters of a by-reference panel.
const getPanelSearch = (
  state: VegaPanelState
): { query?: Query | AggregateQuery; filters?: Filter[] } =>
  isVegaByReferenceState(state) || isLegacyReferenceState(state)
    ? {}
    : { query: toStoredQuery(state.query), filters: toPanelFilters(state.filters) };

interface VegaEmbeddableDependencies {
  uiActions: Pick<VegaPluginStartDependencies['uiActions'], 'executeTriggerActions'>;
  SearchBar: VegaPluginStartDependencies['unifiedSearch']['ui']['SearchBar'];
  visualizationDependencies: VegaVisualizationDependencies;
  /** Used to edit the library item of a by-reference panel. */
  libraryEditorDependencies: Pick<
    VegaPluginStartDependencies,
    'dataViews' | 'unifiedSearch' | 'savedObjectsTaggingOss'
  >;
}

export const vegaEmbeddableFactory = (
  core: CoreStart,
  deps: VegaEmbeddableDependencies
): EmbeddablePublicDefinition<VegaPanelState, VegaEmbeddableApi> => ({
  type: VEGA_EMBEDDABLE_TYPE,
  // A legacy-referencing panel is never stored, so it is stored as the legacy panel it replaced.
  getPanelToSave: getLegacyReferencePanelToSave,
  buildEmbeddable: async ({
    initializeDrilldownsManager,
    initialState,
    finalizeApi,
    parentApi,
    uuid,
  }) => {
    const libraryClient = createVegaLibraryClient(core.http);
    // Linking and unlinking replace the panel, so a panel stays by value or by reference.
    const libraryId = isVegaByReferenceState(initialState) ? initialState.ref_id : undefined;
    const legacyReference = isLegacyReferenceState(initialState) ? initialState : undefined;
    const legacyRefId = legacyReference?.legacy_ref_id;
    // A legacy-referencing panel renders the legacy Vega visualization's content in place of a
    // library item, so it behaves like a by-reference panel.
    const isByReference = libraryId !== undefined || legacyRefId !== undefined;
    // Throws `SavedObjectNotFound` for a missing item, which the panel shows as an error.
    const loadLibraryItem = async () => {
      if (libraryId !== undefined) return (await libraryClient.get(libraryId)).data;
      if (legacyRefId !== undefined) return getLegacyVegaVisualization(core.http, legacyRefId);
      return undefined;
    };
    const libraryItem$ = new BehaviorSubject(await loadLibraryItem());
    const initialLibraryItem = libraryItem$.getValue();

    const titleManager = initializeTitleManager(initialState);
    const timeRangeManager = initializeTimeRangeManager(initialState);
    const drilldownsManager = initializeDrilldownsManager(uuid, initialState);
    // The spec of a by-value panel. A by-reference panel renders `libraryItem$` instead.
    const spec$ = new BehaviorSubject(
      initialLibraryItem ? initialLibraryItem.spec : (initialState as VegaByValueState).spec
    );
    // What the panel renders, as one stream so each change starts one fetch. Only a by-reference
    // panel's content has a query and filters: the library item's.
    const content$ = isByReference
      ? libraryItem$.pipe(
          filter((item): item is NonNullable<typeof item> => item !== undefined),
          map(({ spec, query, filters }): VegaEditableState => ({ spec, query, filters }))
        )
      : spec$.pipe(map((spec): VegaEditableState => ({ spec })));
    const defaultTitle$ = new BehaviorSubject(initialLibraryItem?.title);
    const defaultDescription$ = new BehaviorSubject(initialLibraryItem?.description);
    const panelSearchStateManager = initializeStateManager<{
      query?: Query | AggregateQuery;
      filters?: Filter[];
    }>(
      getPanelSearch(initialState),
      {
        query: undefined,
        filters: undefined,
      },
      {
        query: 'deepEquality',
        filters: 'deepEquality',
      }
    );
    const esql$ = new BehaviorSubject<AggregateQuery[]>([]);
    const approximationApplied$ = new BehaviorSubject<boolean | undefined>(undefined);
    const projectRoutingOverrides$ = new BehaviorSubject<ProjectRoutingOverrides>(undefined);
    const dataSources$ = new BehaviorSubject<DataView[] | undefined>(undefined);

    // A spec change is parsed once for all derived subjects. `switchMap` is used instead
    // of `tap` for dataSources$ because `extractIndexPatternsFromSpec` is async.
    const specSubscription = content$
      .pipe(
        map(({ spec }) => spec),
        // Query and filter previews keep the spec, so it isn't parsed again.
        distinctUntilChanged(isEqual),
        map(parseSpec),
        tap((spec) => {
          esql$.next(spec ? getEsqlQueriesFromSpec(spec).map((esql) => ({ esql })) : []);
          projectRoutingOverrides$.next(spec ? extractProjectRoutingOverrides(spec) : undefined);
        }),
        switchMap((spec) => (spec ? extractIndexPatternsFromSpec(spec) : EMPTY))
      )
      .subscribe((dataViews) => dataSources$.next(dataViews));

    const renderInput$ = new BehaviorSubject<VegaRenderInput | undefined>(undefined);
    const blockingError$ = new BehaviorSubject<Error | undefined>(undefined);
    const dataLoading$ = new BehaviorSubject<boolean | undefined>(true);
    const rendered$ = new BehaviorSubject(false);
    const inspectorAdapters = createInspectorAdapters();
    let abortController = new AbortController();

    const serializePanelOwnedState = () => ({
      ...titleManager.getLatestState(),
      ...timeRangeManager.getLatestState(),
      ...drilldownsManager.getLatestState(),
    });

    const serializePanelSearch = () => {
      const panelQuery = panelSearchStateManager.api.query$.getValue();
      return {
        query: isOfQueryType(panelQuery) ? toAsCodeQuery(panelQuery) : undefined,
        filters: fromStoredFilters(panelSearchStateManager.api.filters$.getValue()),
      };
    };

    // A by-value panel's state, with its own spec, query and filters.
    const serializeOwnByValueState = (): VegaByValueState => ({
      ...serializePanelOwnedState(),
      ...serializePanelSearch(),
      spec: spec$.getValue(),
    });

    // Unlinking copies the library item's spec, query, and filters into the panel.
    const serializeByValue = (): VegaByValueState => {
      const libraryItem = libraryItem$.getValue();
      if (!libraryItem) return serializeOwnByValueState();
      const { spec, query, filters } = libraryItem;
      return { ...serializePanelOwnedState(), query, filters, spec };
    };

    // Linking moves the panel query and filters to the new library item.
    const serializeByReference = (refId: string): VegaByReferenceState => ({
      ...serializePanelOwnedState(),
      ref_id: refId,
    });

    // Keeps the legacy panel's `uiState`, so saving stores it again.
    const serializeByLegacyReference = (id: string): VegaLegacyReferenceState => ({
      ...serializePanelOwnedState(),
      legacy_ref_id: id,
      ...(legacyReference?.legacy_ui_state !== undefined && {
        legacy_ui_state: legacyReference.legacy_ui_state,
      }),
    });

    const stateApi = initializeStateApi<VegaPanelState>({
      uuid,
      parentApi,
      serializeState: () => {
        if (libraryId !== undefined) return serializeByReference(libraryId);
        if (legacyRefId !== undefined) return serializeByLegacyReference(legacyRefId);
        return serializeOwnByValueState();
      },
      anyStateChange$: merge(
        titleManager.anyStateChange$,
        timeRangeManager.anyStateChange$,
        drilldownsManager.anyStateChange$,
        spec$.pipe(
          skip(1),
          map((): void => undefined)
        ),
        panelSearchStateManager.anyStateChange$
      ),
      getComparators: () => ({
        ...titleComparators,
        ...timeRangeComparators,
        ...drilldownsManager.comparators,
        query: 'deepEquality',
        filters: 'deepEquality',
        // The library item's spec is saved by its editor, not with the dashboard.
        spec: isByReference ? 'skip' : 'deepEquality',
        ref_id: 'skip',
        legacy_ref_id: 'skip',
        legacy_ui_state: 'skip',
      }),
      applySerializedState: (nextState) => {
        titleManager.reinitializeState(nextState);
        timeRangeManager.reinitializeState(nextState);
        drilldownsManager.reinitializeState(nextState);
        panelSearchStateManager.reinitializeState(getPanelSearch(nextState));
        if ('spec' in nextState) spec$.next(nextState.spec);
      },
    });

    const reloadLibraryItem = async (refId: string) => {
      try {
        const { data } = await libraryClient.get(refId);
        defaultTitle$.next(data.title);
        defaultDescription$.next(data.description);
        libraryItem$.next(data);
        blockingError$.next(undefined);
      } catch (error) {
        blockingError$.next(error);
      }
    };

    const libraryTransforms: HasLibraryTransforms<VegaByReferenceState, VegaByValueState> = {
      canLinkToLibrary: async () => !isByReference,
      canUnlinkFromLibrary: async () => isByReference,
      hasLibraryItemWithTitle: (title) => hasVegaLibraryItemWithTitle(libraryClient, title),
      saveToLibrary: async (title) => {
        const { query, filters } = serializePanelSearch();
        const { id } = await libraryClient.create({
          title,
          description: titleManager.getLatestState().description,
          spec: spec$.getValue(),
          query,
          filters,
        });
        return id;
      },
      getSerializedStateByReference: serializeByReference,
      getSerializedStateByValue: serializeByValue,
    };

    const getEditPanel = async ({
      ariaLabelledBy,
      closeFlyout = () => {},
      isNewPanel = false,
    }: {
      ariaLabelledBy: string;
      closeFlyout?: () => void;
      isNewPanel?: boolean;
    }) => {
      const initialSpec = spec$.getValue();
      const initialSearch = panelSearchStateManager.getLatestState();
      const defaultDataView = await getDefaultDataView(getDataViews());
      return (
        <VegaEditorFlyout
          api={api}
          ariaLabelledBy={ariaLabelledBy}
          SearchBar={deps.SearchBar}
          closeFlyout={closeFlyout}
          defaultDataView={defaultDataView}
          initialSpec={initialSpec}
          isNewPanel={isNewPanel}
          onPreview={(spec) => spec$.next(spec)}
          onSave={(spec) => spec$.next(spec)}
          onRevert={() => {
            if (isNewPanel && apiIsPresentationContainer(parentApi)) {
              parentApi.removePanel(api.uuid);
            } else {
              spec$.next(initialSpec);
              panelSearchStateManager.reinitializeState(initialSearch);
            }
          }}
        />
      );
    };

    // The library editor previews its draft in this panel.
    const libraryEditorPanel = {
      parentApi,
      uuid,
      onPreview: ({ spec, query, filters }: VegaEditableState) => {
        const libraryItem = libraryItem$.getValue();
        if (!libraryItem) return;
        libraryItem$.next({ ...libraryItem, spec, query, filters });
      },
    };

    const api = finalizeApi({
      ...titleManager.api,
      ...timeRangeManager.api,
      ...drilldownsManager.api,
      ...panelSearchStateManager.api,
      ...stateApi,
      blockingError$,
      dataLoading$,
      rendered$,
      esql$,
      approximationApplied$,
      projectRoutingOverrides$,
      dataSources$,
      cancelRequests: (reason) => abortController.abort(reason),
      supportedTriggers: () => VEGA_SUPPORTED_TRIGGERS,
      getTypeDisplayName: () => 'Vega',
      isEditingEnabled: () => true,
      defaultTitle$,
      defaultDescription$,
      ...libraryTransforms,
      getEditPanel,
      onEdit: async ({ isNewPanel = false, returnFocus } = {}) => {
        if (libraryId !== undefined) {
          const { openVegaLibraryEditor } = await import('../library/open_vega_library_editor');
          await openVegaLibraryEditor({
            core,
            deps: deps.libraryEditorDependencies,
            id: libraryId,
            panel: libraryEditorPanel,
          });
          // Shows the saved item again, which also reverts a preview that wasn't saved.
          await reloadLibraryItem(libraryId);
          returnFocus?.();
          return;
        }
        if (legacyRefId !== undefined) {
          const { openVegaLibraryEditor } = await import('../library/open_vega_library_editor');
          const legacyContent = libraryItem$.getValue();
          // Saving creates a new library item from the legacy content, and leaves the legacy Vega
          // visualization unchanged.
          const created = await openVegaLibraryEditor({
            core,
            deps: deps.libraryEditorDependencies,
            legacyId: legacyRefId,
            panel: libraryEditorPanel,
          });
          if (created && apiIsPresentationContainer(parentApi)) {
            await parentApi.replacePanel<VegaByReferenceState>(uuid, {
              panelType: VEGA_EMBEDDABLE_TYPE,
              serializedState: serializeByReference(created.id),
            });
            return;
          }
          // Reverts a preview that wasn't saved.
          libraryItem$.next(legacyContent);
          returnFocus?.();
          return;
        }
        openVegaEditor({
          core,
          parentApi,
          returnFocus,
          focusedPanelId: uuid,
          isNewPanel,
          loadApi: async () => api,
        });
      },
      getInspectorAdapters: () => inspectorAdapters,
      supportsJsonExport: true,
    });

    // Identities must be stable: `VegaVisComponent` rebuilds its Vega view whenever `fireEvent`
    // changes and re-renders whenever `renderComplete` changes.
    const fireEvent = (event: VegaEvent) => {
      // `VegaEvent` narrows `name` to the filter event, but the emitter (`vega_base_view.js`) is
      // untyped JavaScript, so the compiler cannot enforce that on the calling side.
      if (event.name !== VEGA_EVENT_APPLY_FILTER || areTriggersDisabled(api)) {
        return;
      }
      deps.uiActions.executeTriggerActions(ON_APPLY_FILTER, {
        embeddable: api,
        ...event.data,
      });
    };

    const onRenderComplete = () => {
      const visData = renderInput$.getValue()?.visData;
      if (visData) {
        reportVegaRender({
          containerType: apiHasExecutionContext(parentApi)
            ? parentApi.executionContext.type
            : undefined,
          isVegaLite: visData.isVegaLite,
          useMap: visData.useMap,
        });
      }
      rendered$.next(true);
    };

    const fetchSubscription = combineLatest([
      content$,
      fetch$(api),
      panelSearchStateManager.api.query$,
      panelSearchStateManager.api.filters$,
    ])
      .pipe(
        switchMap(async ([content, data, panelQuery, panelFilters]) => {
          const { spec, query: libraryQuery, filters: libraryFilters } = content;
          abortController.abort();
          abortController = new AbortController();
          const { signal } = abortController;
          // A cancelled request can still resolve with partial results, but once a newer fetch
          // starts, that fetch owns the loading state.
          const isCurrentFetch = () =>
            abortController.signal === signal &&
            (!signal.aborted || signal.reason === AbortReason.CANCELED);

          rendered$.next(false);
          dataLoading$.next(true);
          blockingError$.next(undefined);
          inspectorAdapters.requests.reset();

          const timeRange = data.timeslice
            ? {
                from: new Date(data.timeslice[0]).toISOString(),
                to: new Date(data.timeslice[1]).toISOString(),
                mode: 'absolute' as const,
              }
            : data.timeRange;

          try {
            const { createVegaRequestHandler } = await import('../async_services');
            if (signal.aborted) {
              if (isCurrentFetch()) rendered$.next(true);
              return;
            }
            const requestHandler = createVegaRequestHandler(deps.visualizationDependencies, {
              abortSignal: signal,
              inspectorAdapters,
            });
            const visData = await requestHandler({
              timeRange,
              // buildEsQuery ANDs these and ignores empty and ES|QL queries.
              query: [data.query, toStoredQuery(libraryQuery), panelQuery].filter(isOfQueryType),
              filters: [
                ...(data.filters ?? []),
                ...(toPanelFilters(libraryFilters) ?? []),
                ...(panelFilters ?? []),
              ],
              visParams: {
                spec: spec.format === 'json' ? JSON.stringify(spec.value) : spec.value,
              },
              searchSessionId: data.searchSessionId,
              executionContext: {
                ...(apiHasExecutionContext(parentApi) ? parentApi.executionContext : {}),
                child: { type: VEGA_EMBEDDABLE_TYPE, name: 'Vega', id: uuid },
              },
              projectRouting: data.projectRouting,
              isApproximate: data.isApproximate,
              esqlVariables: data.esqlVariables,
            });

            if (!isCurrentFetch()) {
              return;
            }
            approximationApplied$.next(visData.approximationApplied);
            // Show warnings only in edit mode matching the legacy vega behavior.
            renderInput$.next({
              showWarnings: getInheritedViewMode(api) === 'edit',
              visData,
            });
          } catch (error) {
            if (signal.aborted) {
              // A cancel is not an error; keep whatever the panel already shows.
              if (isCurrentFetch()) rendered$.next(true);
              return;
            }
            renderInput$.next(undefined);
            blockingError$.next(error);
            // Nothing will render, so complete the shared item; otherwise Reporting waits for a
            // render that never happens.
            rendered$.next(true);
          } finally {
            if (isCurrentFetch()) {
              dataLoading$.next(false);
            }
          }
        })
      )
      .subscribe();

    return {
      api,
      Component: () => {
        const [renderInput, rendered] = useBatchedPublishingSubjects(renderInput$, rendered$);
        const domNode = useRef<HTMLDivElement>(null);

        useEffect(
          () => () => {
            abortController.abort();
            fetchSubscription.unsubscribe();
            specSubscription.unsubscribe();
            drilldownsManager.cleanup();
          },
          []
        );

        useEffect(() => {
          if (rendered && domNode.current) {
            dispatchRenderComplete(domNode.current);
          }
        }, [rendered]);

        return (
          <div ref={domNode} css={{ width: '100%', height: '100%', display: 'flex' }}>
            {renderInput ? (
              <Suspense fallback={<EuiLoadingChart size="l" />}>
                <LazyVegaVisComponent
                  deps={deps.visualizationDependencies}
                  fireEvent={fireEvent}
                  inspectorAdapters={inspectorAdapters}
                  renderComplete={onRenderComplete}
                  showWarnings={renderInput.showWarnings}
                  visData={renderInput.visData}
                />
              </Suspense>
            ) : null}
          </div>
        );
      },
    };
  },
});
