/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import { createPortal } from 'react-dom';
import { css } from '@emotion/react';
import { EuiFlexItem, useEuiTheme } from '@elastic/eui';
import type { AggregateQuery, Query } from '@kbn/es-query';
import { isOfAggregateQueryType } from '@kbn/es-query';
import { getRepresentativeQuery } from '@kbn/lens-common';
import type { TextBasedPersistedState } from '@kbn/lens-common';
import type { DatatableColumn } from '@kbn/expressions-plugin/public';
import { useFetchContext } from '@kbn/presentation-publishing';
import type { CoreStart, IUiSettingsClient } from '@kbn/core/public';
import { isEqual } from 'lodash';
import type { MutableRefObject } from 'react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ESQLLangEditor, useESQLQueryStats } from '@kbn/esql/public';
import { mapVariableToColumn } from '@kbn/esql-utils';
import { type ESQLControlVariable, type ESQLQueryStats } from '@kbn/esql-types';
import { i18n } from '@kbn/i18n';
import React from 'react';
import type { DataView } from '@kbn/data-views-plugin/public';
import type { Simplify } from '@kbn/chart-expressions-common';
import { useObservable } from '@kbn/use-observable';
import { EMPTY } from 'rxjs';
import { useCurrentAttributes } from '../../../app_plugin/shared/edit_on_the_fly/use_current_attributes';
import { useESQLEditorContext, useResultsAccordionState } from './esql_editor_context';
import { getActiveDataFromDatatable } from '../../../state_management/shared_logic';
import {
  useLensSelector,
  selectSearchSessionId,
  selectProjectRouting,
} from '../../../state_management';
import type { ESQLDataGridAttrs } from '../../../app_plugin/shared/edit_on_the_fly/helpers';
import { getGridAttrs, getSuggestions } from '../../../app_plugin/shared/edit_on_the_fly/helpers';
import { addColumnsToCache } from '../../../datasources/text_based/fieldlist_cache';
import { useESQLVariables } from '../../../app_plugin/shared/edit_on_the_fly/use_esql_variables';
import { MAX_NUM_OF_COLUMNS } from '../../../datasources/text_based/utils';
import type { LayerPanelProps } from './types';
import { ESQLDataGridAccordion } from '../../../app_plugin/shared/edit_on_the_fly/esql_data_grid_accordion';
import { useInitializeChart } from './use_initialize_chart';
import { usePreviewTracking } from './use_preview_tracking';
import { useHasMultipleVisibleLayers } from './use_has_multiple_visible_layers';
import { useEditorFrameService } from '../../editor_frame_service_context';

const EMPTY_ESQL_VARIABLES: ESQLControlVariable[] = [];

export type ESQLEditorProps = Simplify<
  {
    isTextBasedLanguage: boolean;
    uiSettings: IUiSettingsClient;
    http: CoreStart['http'];
    layerQuery?: AggregateQuery;
    onLayerQuerySubmit?: (
      query: AggregateQuery,
      columns: DatatableColumn[],
      dataView: DataView,
      abortController?: AbortController
    ) => Promise<void>;
  } & Pick<
    LayerPanelProps,
    | 'attributes'
    | 'framePublicAPI'
    | 'lensAdapters'
    | 'parentApi'
    | 'layerId'
    | 'panelId'
    | 'closeFlyout'
    | 'data'
    | 'editorContainer'
    | 'setCurrentAttributes'
    | 'updateSuggestion'
    | 'dataLoading$'
    | 'parentApi'
    | 'onTextBasedQueryStateChange'
  >
>;

interface DataViewTimeInfo {
  title: string;
  timeFieldName?: string;
}

/**
 * The data view of the layer, once it is loaded in the frame. It is the one of the query of the
 * layer, which is not the submitted query when that did not update the layer (e.g. no suggestion).
 */
const getLoadedLayerDataView = ({
  attributes,
  layerId,
  indexPatterns,
  submittedQuery,
}: {
  attributes: ESQLEditorProps['attributes'] | undefined;
  layerId: string;
  indexPatterns: ESQLEditorProps['framePublicAPI']['dataViews']['indexPatterns'];
  submittedQuery: AggregateQuery | Query;
}): DataViewTimeInfo | undefined => {
  const textBasedState = attributes?.state.datasourceStates?.textBased as
    | TextBasedPersistedState
    | undefined;
  const layer = textBasedState?.layers?.[layerId];

  return layer?.index && isEqual(layer.query, submittedQuery)
    ? indexPatterns[layer.index]
    : undefined;
};

/** The data view has a source (it has none for e.g. ROW) but no time field. */
const hasSourceWithoutTimeField = (dataView: DataViewTimeInfo | undefined): boolean =>
  Boolean(dataView?.title) && !dataView?.timeFieldName;

/**
 * This is a wrapper around the Monaco ESQL editor for Lens
 * It handles its internal state and update both attributes & activeData on changes
 * in the Redux store.
 * Mind that this component will render either inline (classic React)
 * or in a portal if the editorContainer props is provided
 */
export function ESQLEditor({
  data,
  http,
  uiSettings,
  attributes,
  framePublicAPI,
  isTextBasedLanguage,
  lensAdapters,
  parentApi,
  panelId,
  layerId,
  closeFlyout,
  editorContainer,
  dataLoading$,
  setCurrentAttributes,
  updateSuggestion,
  onTextBasedQueryStateChange,
  layerQuery,
  onLayerQuerySubmit,
}: ESQLEditorProps) {
  // recomputed every render but only read by the useRef/useState initializers
  // below — do not hoist into a memo, later renders intentionally ignore it
  const initialQuery = layerQuery ?? (getRepresentativeQuery(attributes) || { esql: '' });
  const prevQuery = useRef<AggregateQuery | Query>(initialQuery);
  const [query, setQuery] = useState<AggregateQuery | Query>(initialQuery);

  const { visualizationMap, datasourceMap } = useEditorFrameService();
  const { visualization } = useLensSelector((state) => state.lens);
  const activeVisualization = visualization.activeId
    ? visualizationMap[visualization.activeId]
    : undefined;
  const hasMultipleVisibleLayers = useHasMultipleVisibleLayers({
    activeVisualization,
    visualizationState: visualization.state,
    framePublicAPI,
  });
  // The layer tabs provide the divider above a portaled editor. Keep the editor's own
  // divider when there are no tabs, including single-layer ES|QL charts.
  const showTopBorder = !editorContainer || !hasMultipleVisibleLayers;
  // Updated when the workspace kicks off a new search (manual refresh, auto-refresh,
  // or when chart requests run under a new session). Used as an effect dependency to
  // re-fetch the ES|QL results grid for the last submitted query.
  const searchSessionId = useLensSelector(selectSearchSessionId);
  // The routing the ES|QL search uses: the time field is resolved against the same projects
  const projectRouting = useLensSelector(selectProjectRouting);

  const [errors, setErrors] = useState<Error[]>([]);
  const [submittedQuery, setSubmittedQuery] = useState<AggregateQuery | Query>(initialQuery);
  // The last successful run of the layer query, with the data view it returned
  const [layerQueryRun, setLayerQueryRun] = useState<
    { query: AggregateQuery | Query; dataView: DataView } | undefined
  >();
  const [isLayerAccordionOpen, setIsLayerAccordionOpen] = useState(true);
  const [suggestsLimitedColumns, setSuggestsLimitedColumns] = useState(false);
  const [isVisualizationLoading, setIsVisualizationLoading] = useState(false);
  const [dataGridAttrs, setDataGridAttrs] = useState<ESQLDataGridAttrs | undefined>(undefined);
  const [isSuggestionsAccordionOpen, setIsSuggestionsAccordionOpen] = useState(false);
  const [isESQLResultsAccordionOpen, setIsESQLResultsAccordionOpen] = useResultsAccordionState();
  const [isInitialized, setIsInitialized] = useState(false);
  const { isLoading: isResultsLoading, track: trackPreview } = usePreviewTracking();

  // A failed preview is remembered together with the rows it left behind. Those rows belong to an
  // older query, so they stay hidden until new rows arrive, whatever happens to the editor meanwhile.
  const dataGridAttrsRef = useRef(dataGridAttrs);
  dataGridAttrsRef.current = dataGridAttrs;
  const [failedPreview, setFailedPreview] = useState<{ staleAttrs?: ESQLDataGridAttrs }>();
  const markPreviewFailed = useCallback(
    () => setFailedPreview({ staleAttrs: dataGridAttrsRef.current }),
    []
  );
  const hasPreviewFailed =
    failedPreview !== undefined && failedPreview.staleAttrs === dataGridAttrs;
  useEffect(() => {
    if (errors.length > 0) {
      markPreviewFailed();
    }
  }, [errors, markPreviewFailed]);

  useEffect(() => {
    if (!layerQuery || isEqual(layerQuery, prevQuery.current)) {
      return;
    }

    prevQuery.current = layerQuery;
    setQuery(layerQuery);
    setSubmittedQuery(layerQuery);
    setErrors([]);
  }, [layerQuery]);

  const currentAttributes = useCurrentAttributes({
    initialAttributes: attributes,
  });

  // Use a ref to always read the latest currentAttributes in async callbacks,
  // avoiding stale closures when the user changes chart type/config between renders
  const currentAttributesRef = useRef(currentAttributes);
  currentAttributesRef.current = currentAttributes;

  const submittedQueryDataView = isEqual(layerQueryRun?.query, submittedQuery)
    ? layerQueryRun?.dataView
    : undefined;
  const hasNoTimeField =
    isEqual(query, submittedQuery) &&
    hasSourceWithoutTimeField(
      submittedQueryDataView ??
        getLoadedLayerDataView({
          attributes: currentAttributes,
          layerId,
          indexPatterns: framePublicAPI.dataViews.indexPatterns,
          submittedQuery,
        })
    );

  const lensAdaptersRef = useRef(lensAdapters);
  lensAdaptersRef.current = lensAdapters;

  // Avoids duplicating the first grid load
  const isInitialRenderRef = useRef(true);
  const isInitializedRef = useRef(isInitialized);
  isInitializedRef.current = isInitialized;

  const submittedQueryRef = useRef(submittedQuery);
  submittedQueryRef.current = submittedQuery;

  const { esqlVariables = EMPTY_ESQL_VARIABLES, isApproximate } = useFetchContext({
    uuid: panelId,
    parentApi,
  });
  const esqlQueryStats = useESQLQueryStats(isTextBasedLanguage, lensAdapters?.requests);

  // Update column limit indicator when chart data finishes loading
  const isDataLoading = useObservable(dataLoading$ ?? EMPTY);

  useEffect(() => {
    if (isDataLoading !== false) return;
    const activeData = getActiveDataFromDatatable(layerId, lensAdaptersRef.current?.tables?.tables);
    const table = activeData?.[layerId];
    if (table) {
      setSuggestsLimitedColumns(table.columns.length >= MAX_NUM_OF_COLUMNS);
    }
  }, [isDataLoading, layerId]);

  const fetchGridAttrs = useCallback(
    (...args: Parameters<typeof getGridAttrs>) => trackPreview(() => getGridAttrs(...args)),
    [trackPreview]
  );

  const fetchSuggestions = useCallback(
    (...args: Parameters<typeof getSuggestions>) => trackPreview(() => getSuggestions(...args)),
    [trackPreview]
  );

  const submitQuery = useCallback(
    async (
      q: AggregateQuery,
      abortController?: AbortController,
      shouldUpdateAttrs?: boolean,
      settle?: () => void
    ) => {
      setErrors([]);

      if (onLayerQuerySubmit) {
        try {
          const gridAttrs = await getGridAttrs(
            q,
            data,
            http,
            uiSettings,
            abortController,
            esqlVariables,
            isApproximate,
            false,
            projectRouting
          );
          const columns = mapVariableToColumn(q.esql, esqlVariables, gridAttrs.columns);
          // Commit the grid and fieldlist cache only after the layer accepted the
          // query; otherwise a rejected query (e.g. missing-dimension validation)
          // would leave them showing results the layer state does not reflect.
          await onLayerQuerySubmit(q, columns, gridAttrs.dataView, abortController);
          addColumnsToCache(q, columns);
          setDataGridAttrs({ ...gridAttrs, columns });
          prevQuery.current = q;
          setSubmittedQuery(q);
          setLayerQueryRun({ query: q, dataView: gridAttrs.dataView });
        } catch (error) {
          if (!abortController?.signal.aborted) {
            setErrors([error instanceof Error ? error : new Error(String(error))]);
          }
        } finally {
          setIsVisualizationLoading(false);
        }
        return;
      }

      const attrs = await getSuggestions(
        q,
        data,
        http,
        uiSettings,
        datasourceMap,
        visualizationMap,
        setErrors,
        abortController,
        (gridAttrs) => {
          setDataGridAttrs(gridAttrs);
          // The grid is ready, so stop the loading state before the rest of the submit finishes.
          settle?.();
        },
        esqlVariables,
        shouldUpdateAttrs,
        currentAttributesRef.current,
        isApproximate,
        projectRouting
      );
      // An aborted run (e.g. the user clicked "Cancel", or a re-render tore
      // down the request) produced no result. Bail out *without* recording the
      // query as submitted: `onTextLangQuerySubmit` skips queries equal to
      // `prevQuery.current`, so marking an aborted run here would silently
      // drop every future resubmission of the same query text.
      if (abortController?.signal.aborted) {
        setIsVisualizationLoading(false);
        return;
      }
      if (attrs) {
        setCurrentAttributes?.(attrs);
        updateSuggestion?.(attrs);
      }
      prevQuery.current = q;
      setSubmittedQuery(q);
      setIsVisualizationLoading(false);
    },
    [
      uiSettings,
      data,
      http,
      datasourceMap,
      visualizationMap,
      esqlVariables,
      isApproximate,
      projectRouting,
      setCurrentAttributes,
      updateSuggestion,
      onLayerQuerySubmit,
    ]
  );

  const runQuery = useCallback(
    (q: AggregateQuery, abortController?: AbortController, shouldUpdateAttrs?: boolean) =>
      trackPreview((settle) => submitQuery(q, abortController, shouldUpdateAttrs, settle)),
    [trackPreview, submitQuery]
  );

  useInitializeChart({
    isTextBasedLanguage: isTextBasedLanguage && !onLayerQuerySubmit,
    query,
    dataGridAttrs,
    isInitialized,
    currentAttributes,
    runQuery,
    prevQueryRef: prevQuery,
    setErrors,
    setIsInitialized,
  });

  // Initial ES|QL results grid load for the layer-scoped path: fetch grid attrs
  // for the last submitted layer query without re-submitting it to the layer state.
  useEffect(() => {
    if (!onLayerQuerySubmit || dataGridAttrs) {
      return;
    }
    const lastSubmittedQuery = submittedQueryRef.current;
    if (!isOfAggregateQueryType(lastSubmittedQuery)) {
      return;
    }
    const abortController = new AbortController();
    fetchGridAttrs(
      lastSubmittedQuery,
      data,
      http,
      uiSettings,
      abortController,
      esqlVariables,
      isApproximate,
      false,
      projectRouting
    )
      .then((gridAttrs) => {
        const columns = mapVariableToColumn(
          lastSubmittedQuery.esql,
          esqlVariables,
          gridAttrs.columns
        );
        addColumnsToCache(lastSubmittedQuery, columns);
        setDataGridAttrs({ ...gridAttrs, columns });
      })
      .catch(() => {
        if (abortController.signal.aborted) {
          // expected: the effect cleanup aborted the request (unmount/re-run)
          return;
        }
        // The chart itself reports query errors via its own error handling path,
        // so only the results accordion is told.
        markPreviewFailed();
      });
    return () => {
      abortController.abort();
    };
  }, [
    onLayerQuerySubmit,
    dataGridAttrs,
    fetchGridAttrs,
    data,
    http,
    uiSettings,
    esqlVariables,
    isApproximate,
    projectRouting,
    markPreviewFailed,
  ]);

  // Track and report query state to parent
  useEffect(() => {
    onTextBasedQueryStateChange?.({
      hasErrors: errors.length > 0,
      isQueryPendingSubmit: !isEqual(query, submittedQuery),
    });
  }, [query, submittedQuery, errors.length, onTextBasedQueryStateChange]);

  // Refresh the ES|QL results table for the last submitted query when inputs to the preview
  // request change without the user submitting again.
  useEffect(() => {
    // Skip the initial render: useInitializeChart populates the global grid, while
    // the layer-scoped initial-grid effect above populates a per-layer grid.
    if (isInitialRenderRef.current) {
      isInitialRenderRef.current = false;
      return;
    }

    // The initial load is already fetching the current results
    if (!isInitializedRef.current) {
      return;
    }

    const lastSubmittedQuery = submittedQueryRef.current;
    if (!isOfAggregateQueryType(lastSubmittedQuery)) {
      return;
    }

    const abortController = new AbortController();

    if (onLayerQuerySubmit) {
      fetchGridAttrs(
        lastSubmittedQuery,
        data,
        http,
        uiSettings,
        abortController,
        esqlVariables,
        isApproximate,
        false,
        projectRouting
      )
        .then((gridAttrs) => {
          const columns = mapVariableToColumn(
            lastSubmittedQuery.esql,
            esqlVariables,
            gridAttrs.columns
          );
          addColumnsToCache(lastSubmittedQuery, columns);
          setDataGridAttrs({ ...gridAttrs, columns });
        })
        .catch(() => {
          // The chart itself will surface query errors via its own error handling path,
          // so only the results accordion is told.
          if (!abortController.signal.aborted) {
            markPreviewFailed();
          }
        });
    } else {
      fetchSuggestions(
        lastSubmittedQuery,
        data,
        http,
        uiSettings,
        datasourceMap,
        visualizationMap,
        (previewErrors) => {
          if (previewErrors.length > 0) {
            markPreviewFailed();
          }
        },
        abortController,
        setDataGridAttrs,
        esqlVariables,
        false,
        currentAttributesRef.current,
        isApproximate,
        projectRouting
      ).catch(() => {
        // The chart itself will surface query errors via its own error handling path
      });
    }

    return () => {
      abortController.abort();
    };
  }, [
    searchSessionId,
    esqlVariables,
    isApproximate,
    projectRouting,
    data,
    http,
    uiSettings,
    datasourceMap,
    visualizationMap,
    onLayerQuerySubmit,
    fetchGridAttrs,
    fetchSuggestions,
    markPreviewFailed,
  ]);

  if (!isOfAggregateQueryType(query)) {
    return null;
  }

  const EditorComponent = (
    <>
      <InnerESQLEditor
        query={query}
        prevQuery={prevQuery}
        setQuery={setQuery}
        runQuery={runQuery}
        hasNoTimeField={hasNoTimeField}
        errors={errors}
        setErrors={setErrors}
        suggestsLimitedColumns={suggestsLimitedColumns}
        isVisualizationLoading={isVisualizationLoading}
        setIsVisualizationLoading={setIsVisualizationLoading}
        esqlVariables={esqlVariables}
        queryStats={esqlQueryStats}
        showTopBorder={showTopBorder}
        closeFlyout={closeFlyout}
        panelId={panelId}
        layerId={layerId}
        attributes={attributes}
        parentApi={parentApi}
      />
      <ESQLDataGridAccordion
        dataGridAttrs={hasPreviewFailed ? undefined : dataGridAttrs}
        isLoading={isResultsLoading}
        hasError={hasPreviewFailed}
        isAccordionOpen={isESQLResultsAccordionOpen}
        isTableView={visualization.activeId !== 'lnsDatatable'}
        isApproximate={isApproximate}
        setIsAccordionOpen={setIsESQLResultsAccordionOpen}
        query={query}
        onAccordionToggleCb={(status) => {
          if (status && isSuggestionsAccordionOpen) {
            setIsSuggestionsAccordionOpen(!status);
          }
          if (status && isLayerAccordionOpen) {
            setIsLayerAccordionOpen(!status);
          }
        }}
      />
    </>
  );

  if (editorContainer) {
    return <>{createPortal(EditorComponent, editorContainer)}</>;
  }
  return EditorComponent;
}

type InnerEditorProps = Simplify<
  {
    query: AggregateQuery;
    prevQuery: MutableRefObject<AggregateQuery | Query>;
    setQuery: (query: AggregateQuery | Query) => void;
    runQuery: (
      q: AggregateQuery,
      abortController?: AbortController,
      shouldUpdateAttrs?: boolean
    ) => Promise<void>;
    errors: Error[];
    setErrors: (errors: Error[]) => void;
    isVisualizationLoading: boolean | undefined;
    setIsVisualizationLoading: (status: boolean) => void;
    suggestsLimitedColumns: boolean;
    hasNoTimeField: boolean;
    esqlVariables: ESQLControlVariable[] | undefined;
    queryStats?: ESQLQueryStats;
    showTopBorder: boolean;
  } & Pick<LayerPanelProps, 'attributes' | 'parentApi' | 'panelId' | 'layerId' | 'closeFlyout'>
>;

function InnerESQLEditor({
  query,
  hasNoTimeField,
  errors,
  setErrors,
  suggestsLimitedColumns,
  attributes,
  parentApi,
  panelId,
  layerId,
  closeFlyout,
  setQuery,
  isVisualizationLoading,
  setIsVisualizationLoading,
  prevQuery,
  runQuery,
  esqlVariables,
  queryStats,
  showTopBorder,
}: InnerEditorProps) {
  const { euiTheme } = useEuiTheme();
  const esqlEditorContext = useESQLEditorContext();
  const { onSaveControl, onCancelControl } = useESQLVariables({
    parentApi,
    panelId,
    layerId,
    attributes,
    closeFlyout,
  });

  return (
    <EuiFlexItem grow={false} data-test-subj="InlineEditingESQLEditor">
      <div
        css={css`
          ${showTopBorder ? `border-top: ${euiTheme.border.thin};` : ''}
        `}
      >
        <ESQLLangEditor
          query={query}
          onTextLangQueryChange={(nextQuery) => {
            setQuery(nextQuery);
            if (errors.length > 0) {
              setErrors([]);
            }
          }}
          errors={errors}
          warning={
            suggestsLimitedColumns
              ? i18n.translate('xpack.lens.config.configFlyoutCallout', {
                  defaultMessage:
                    'Displaying a limited portion of the available fields. Add more from the configuration panel.',
                })
              : undefined
          }
          editorIsInline
          enableCreateView
          showNoTimeFieldWarning={hasNoTimeField}
          onTextLangQuerySubmit={async (q, a) => {
            // do not run the suggestions if the query is the same as the previous one
            if (q && !isEqual(q, prevQuery.current)) {
              setIsVisualizationLoading(true);
              await runQuery(q, a);
            }
          }}
          isDisabled={false}
          allowQueryCancellation
          isLoading={isVisualizationLoading}
          controlsContext={{
            supportsControls: parentApi !== undefined,
            onSaveControl,
            onCancelControl,
          }}
          esqlVariables={esqlVariables}
          queryStats={queryStats}
          initialState={
            esqlEditorContext?.editorHeightRef.current !== undefined
              ? { editorHeight: esqlEditorContext.editorHeightRef.current }
              : undefined
          }
          onInitialStateChange={(state) => {
            if (state.editorHeight !== undefined && esqlEditorContext) {
              esqlEditorContext.editorHeightRef.current = state.editorHeight;
            }
          }}
        />
      </div>
    </EuiFlexItem>
  );
}
