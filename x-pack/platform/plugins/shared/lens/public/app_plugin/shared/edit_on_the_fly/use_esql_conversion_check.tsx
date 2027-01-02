/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useEffect, useMemo, useState } from 'react';
import { mapValues, partition } from 'lodash';

import type {
  FormBasedLayer,
  FormBasedPrivateState,
  FramePublicAPI,
  GenericIndexPatternColumn,
  VisualizationState,
  LensDatasourceId,
  TypedLensSerializedState,
  LensDocument,
  Visualization,
} from '@kbn/lens-common';
import { i18n } from '@kbn/i18n';
import type { CoreStart } from '@kbn/core/public';

import type { Filter, Query } from '@kbn/es-query';
import type { DataView } from '@kbn/data-views-plugin/public';
import {
  annotationConversionFailureToReason,
  convertQueryAnnotationsToEsql,
  generateEsqlQuery,
  getActivePanelFilters,
  getChartScopedFilterQuery,
  getFailureTooltipText,
  getPanelQueryCondition,
  isEsqlQuerySuccess,
  type EsqlConversionFailureReason,
  type ColumnRoles,
} from '@kbn/lens-common';
import { isQueryAnnotationConfig } from '@kbn/event-annotation-common';
import type { EventAnnotationConfig } from '@kbn/event-annotation-common';
import type { ConvertibleLayer, QueryChoiceByLayerId } from './esql_conversion_types';
import { operationDefinitionMap } from '../../../datasources/form_based/operations';
import type { LensPluginStartDependencies } from '../../../plugin';
import { layerTypes } from '../../..';
import { useLensSelector, selectPersistedDoc } from '../../../state_management';
import { convertFormBasedToTextBasedLayer } from './convert_to_text_based_layer';
import { addOptimizedQueries } from './esql_optimized_query';

interface EsqlConversionSettings {
  isConvertToEsqlButtonDisabled: boolean;
  convertToEsqlButtonTooltip: string;
  convertibleLayers: ConvertibleLayer[];
  /** Converted attributes with the query picked for each layer; undefined when conversion is not possible. */
  buildAttributes?: (
    queryChoiceByLayerId: QueryChoiceByLayerId
  ) => TypedLensSerializedState['attributes'] | undefined;
}

const getEsqlConversionDisabledSettings = (
  reason: EsqlConversionFailureReason = 'unknown'
): EsqlConversionSettings => ({
  isConvertToEsqlButtonDisabled: true,
  convertToEsqlButtonTooltip: getFailureTooltipText(reason),
  convertibleLayers: [],
});

const getConvertibleLayerName = (layerId: string): string =>
  i18n.translate('xpack.lens.config.convertToEsqlLayerName', {
    defaultMessage: 'Layer {layerId}',
    values: { layerId: layerId.substring(0, 6) },
  });

/**
 * Detects annotation layers that cannot be represented by an ES|QL visualization.
 * By-reference annotation groups are rejected by the ES|QL schema even when every
 * event in the group is manual. Query annotations are converted separately.
 *
 * The state is intentionally probed structurally instead of via `XYVisualizationState`
 * and `isAnnotationsLayer`: this hook is visualization-agnostic (`visualization.state`
 * is `unknown` in the store and may belong to any vis type), mirroring the
 * `getTrendlineLayerId` probe for metric state below. Keep this shape in sync with
 * `XYAnnotationLayerConfig` (`@kbn/lens-common`).
 */
export const hasUnsupportedAnnotations = (visualizationState: unknown): boolean => {
  const layers = (visualizationState as { layers?: unknown })?.layers;
  if (!Array.isArray(layers)) {
    return false;
  }
  return layers.some(
    (layer: {
      layerType?: string;
      annotations?: EventAnnotationConfig[];
      annotationGroupId?: string;
      __lastSaved?: unknown;
    }) =>
      layer?.layerType === layerTypes.ANNOTATIONS &&
      (layer.annotationGroupId !== undefined || layer.__lastSaved !== undefined)
  );
};

const hasQueryAnnotations = (visualizationState: unknown, layerId: string): boolean => {
  const layers = (visualizationState as { layers?: unknown })?.layers;
  if (!Array.isArray(layers)) {
    return false;
  }
  const layer = layers.find((candidate: { layerId?: string }) => candidate?.layerId === layerId) as
    | { annotations?: EventAnnotationConfig[] }
    | undefined;
  return Boolean(layer?.annotations?.some(isQueryAnnotationConfig));
};

const makeNonConvertibleLayer = (
  layerId: string,
  type: ConvertibleLayer['type'],
  failureReason?: EsqlConversionFailureReason
): ConvertibleLayer => ({
  id: layerId,
  icon: 'layers',
  name: getConvertibleLayerName(layerId),
  type,
  query: '',
  isConvertibleToEsql: false,
  conversionData: { esAggsIdMap: {}, partialRows: false },
  failureReason,
});

type FullDataViews = Record<string, DataView | null>;

/**
 * Lens's data view only lists the fields that it can aggregate, so a `text` field is missing from it.
 * Panel filter pills need the full data view to tell text fields apart and to find fields, so it is
 * loaded when the panel has active pills. The data views service caches what Lens already loaded.
 * `isPending` stays true until every requested data view has loaded or failed to.
 */
const useFullDataViews = (
  dataViewIds: string[],
  startDependencies: LensPluginStartDependencies
): { fullDataViews: FullDataViews; isPending: boolean } => {
  const [fullDataViews, setFullDataViews] = useState<FullDataViews>({});
  const dataViewIdsKey = dataViewIds.join(',');
  const { dataViews } = startDependencies.data;

  useEffect(() => {
    if (!dataViewIdsKey) {
      return;
    }
    let isCancelled = false;
    Promise.all(
      dataViewIdsKey.split(',').map((id) =>
        dataViews
          .get(id)
          .then((dataView): readonly [string, DataView | null] => [id, dataView])
          // A data view that cannot be loaded falls back to the fields that Lens lists
          .catch((): readonly [string, DataView | null] => [id, null])
      )
    ).then((loaded) => {
      if (isCancelled) {
        return;
      }
      setFullDataViews((current) => ({
        ...current,
        ...Object.fromEntries(loaded),
      }));
    });
    return () => {
      isCancelled = true;
    };
  }, [dataViewIdsKey, dataViews]);

  return {
    fullDataViews,
    isPending: dataViewIds.some((id) => fullDataViews[id] === undefined),
  };
};

export const useEsqlConversionCheck = (
  showConvertToEsqlButton: boolean,
  {
    attributes,
    datasourceId,
    layerIds,
    visualization,
    activeVisualization,
  }: {
    attributes: TypedLensSerializedState['attributes'] | undefined;
    datasourceId: LensDatasourceId;
    layerIds: string[];
    visualization: VisualizationState;
    activeVisualization: Visualization | undefined;
  },
  {
    framePublicAPI,
    coreStart,
    startDependencies,
  }: {
    framePublicAPI: FramePublicAPI;
    coreStart: CoreStart;
    startDependencies: LensPluginStartDependencies;
  }
): EsqlConversionSettings => {
  // Get datasourceStates from Redux
  const { datasourceStates } = useLensSelector((state) => state.lens);
  const persistedDoc = useLensSelector(selectPersistedDoc);

  const layerDataViewIds = getActivePanelFilters(attributes?.state.filters).length
    ? getLayerDataViewIds(datasourceStates[datasourceId]?.state, visualization?.state)
    : [];
  const { fullDataViews, isPending: isLoadingFullDataViews } = useFullDataViews(
    layerDataViewIds,
    startDependencies
  );

  return useMemo(() => {
    const datasourceState = datasourceStates[datasourceId]?.state as FormBasedPrivateState;

    if (!showConvertToEsqlButton || !activeVisualization || !visualization?.state || !attributes) {
      return getEsqlConversionDisabledSettings();
    }

    const { state } = visualization;

    // Guard: charts saved to the library
    if (isSavedToLibrary(persistedDoc)) {
      return getEsqlConversionDisabledSettings('saved_to_library_not_supported');
    }

    // Guard: annotation library groups are not supported on ES|QL charts
    if (hasUnsupportedAnnotations(state)) {
      return getEsqlConversionDisabledSettings('annotation_library_not_supported');
    }

    // Detect trendline layer from metric visualization state
    const trendlineLayerId = getTrendlineLayerId(state);

    // Guard: datasource state exists and has layers
    if (!isValidDatasourceState(datasourceState)) {
      return getEsqlConversionDisabledSettings();
    }

    const layers = datasourceState.layers as Record<string, FormBasedLayer>;
    // The flyout has no query or filter bar, so the panel's saved `state.query` and `state.filters`
    // are the ones the chart uses. Both are inlined into the layer ES|QL.
    const panelQuery = getChartScopedFilterQuery(attributes.state.query);
    const panelFilters = attributes.state.filters;

    // Wait for the full data views that the pills need
    if (isLoadingFullDataViews) {
      return getEsqlConversionDisabledSettings();
    }

    const hasNonStaticReferenceLine = layerIds.some((layerId) => {
      const layerType = activeVisualization.getLayerType(layerId, state) ?? layerTypes.DATA;
      if (layerType !== layerTypes.REFERENCELINE) {
        return false;
      }
      const referenceLineLayer = layers[layerId];
      return Boolean(
        referenceLineLayer?.columnOrder?.some(
          (columnId) => referenceLineLayer.columns[columnId]?.operationType !== 'static_value'
        )
      );
    });
    if (hasNonStaticReferenceLine) {
      return getEsqlConversionDisabledSettings('reference_line_not_supported');
    }

    // Extract column roles from visualization state for semantic ES|QL column naming
    const columnRoles: ColumnRoles = {};
    const visState = state as Record<string, unknown>;
    if (visState.maxAccessor && typeof visState.maxAccessor === 'string') {
      columnRoles[visState.maxAccessor] = 'max_value';
    }

    // Iterate over data layers and attempt conversion for each. Non-data layers remain
    // visible in the conversion modal but stay in their original datasource.
    const convertibleLayers: ConvertibleLayer[] = [];
    for (const layerId of layerIds) {
      // Metric trendlines are converted separately and omitted from the modal.
      if (layerId === trendlineLayerId) {
        continue;
      }

      const layerType = activeVisualization.getLayerType(layerId, state) ?? layerTypes.DATA;

      // Trendlines are excluded above via trendlineLayerId; this guard only narrows
      // the type (ConvertibleLayer['type'] excludes 'metricTrendline').
      if (layerType === layerTypes.METRIC_TRENDLINE) {
        continue;
      }

      if (layerType !== layerTypes.DATA) {
        convertibleLayers.push({
          ...makeNonConvertibleLayer(layerId, layerType),
          // query annotations are converted to ES|QL annotations; other helper layers stay as-is
          isConvertibleToEsql: hasQueryAnnotations(state, layerId),
        });
        continue;
      }

      const layer = layers[layerId];
      if (!layer || !layer.columnOrder || !layer.columns) {
        convertibleLayers.push(makeNonConvertibleLayer(layerId, layerTypes.DATA, 'unknown'));
        continue;
      }

      const { columnOrder } = layer;
      const columns = { ...layer.columns };
      const columnEntries = columnOrder.map((colId) => [colId, columns[colId]] as const);
      const [, esAggEntries] = partition(
        columnEntries,
        ([, col]) =>
          (operationDefinitionMap[col.operationType]?.input === 'fullReference' ||
            operationDefinitionMap[col.operationType]?.input === 'managedReference') &&
          col.operationType !== 'static_value'
      );

      const indexPattern = framePublicAPI.dataViews.indexPatterns[layer.indexPatternId];
      if (!indexPattern) {
        convertibleLayers.push(makeNonConvertibleLayer(layerId, layerTypes.DATA, 'unknown'));
        continue;
      }

      const panelCondition = getPanelQueryCondition({
        panelQuery,
        panelFilters,
        indexPattern,
        dataViewFields: fullDataViews[layer.indexPatternId]?.fields,
        ignoreGlobalFilters: layer.ignoreGlobalFilters,
      });
      if (!panelCondition.success) {
        convertibleLayers.push(
          makeNonConvertibleLayer(layerId, layerTypes.DATA, panelCondition.reason)
        );
        continue;
      }

      let esqlLayer;
      try {
        esqlLayer = generateEsqlQuery(
          esAggEntries,
          layer,
          indexPattern,
          coreStart.uiSettings,
          framePublicAPI.dateRange,
          startDependencies.data.nowProvider.get(),
          columnRoles,
          panelCondition.condition
        );
      } catch (e) {
        convertibleLayers.push(makeNonConvertibleLayer(layerId, layerTypes.DATA, 'unknown'));
        continue;
      }

      if (!isEsqlQuerySuccess(esqlLayer)) {
        convertibleLayers.push(makeNonConvertibleLayer(layerId, layerTypes.DATA, esqlLayer.reason));
        continue;
      }

      convertibleLayers.push({
        id: layerId,
        icon: 'layers',
        name: getConvertibleLayerName(layerId),
        type: layerTypes.DATA,
        query: esqlLayer.esql,
        isConvertibleToEsql: true,
        conversionData: {
          esAggsIdMap: esqlLayer.esAggsIdMap,
          partialRows: esqlLayer.partialRows,
        },
      });
    }

    // If there is a trendline layer, attempt to convert it alongside the main layer
    const trendlineResult = trendlineLayerId
      ? tryConvertTrendlineLayer(
          trendlineLayerId,
          layers[trendlineLayerId],
          framePublicAPI,
          coreStart,
          startDependencies,
          columnRoles,
          panelQuery,
          panelFilters,
          fullDataViews
        )
      : undefined;

    // If a trendline layer exists but failed to convert, disable the button
    // rather than silently dropping the trendline
    if (trendlineLayerId && trendlineResult && !trendlineResult.success) {
      return getEsqlConversionDisabledSettings(trendlineResult.reason ?? 'trendline_not_supported');
    }

    // Guard: converting only a subset of data layers would leave a form-based data
    // layer alongside text-based ones, which is an invalid mixed state
    // (buildVisualizationAPI rejects mixed ESQL and non-ESQL data layers).
    const nonConvertibleDataLayer = convertibleLayers.find(
      (layer) => layer.type === layerTypes.DATA && !layer.isConvertibleToEsql
    );
    if (nonConvertibleDataLayer) {
      return getEsqlConversionDisabledSettings(nonConvertibleDataLayer.failureReason ?? 'unknown');
    }

    // Trendline is auto-included in the conversion but not shown in the modal.
    // Non-data helper layers (reference lines/annotations) remain in their original datasource.
    const layersWithQueryChoice = addOptimizedQueries(convertibleLayers, layers);
    const convertibleDataLayers = layersWithQueryChoice.filter(
      (layer) => layer.type === layerTypes.DATA && layer.isConvertibleToEsql
    );
    const layersToConvert = trendlineResult?.success
      ? [...convertibleDataLayers, trendlineResult.layer]
      : convertibleDataLayers;

    const annotationsConversion = convertQueryAnnotationsToEsql(
      visualization.state,
      framePublicAPI.dataViews.indexPatterns,
      {
        panelQuery,
        panelFilters,
        dataViewFields: mapValues(fullDataViews, (dataView) => dataView?.fields),
      }
    );
    if (!annotationsConversion.ok) {
      return getEsqlConversionDisabledSettings(
        annotationConversionFailureToReason[annotationsConversion.reason]
      );
    }
    const visualizationState = annotationsConversion.state;

    const buildAttributes: NonNullable<EsqlConversionSettings['buildAttributes']> = (
      queryChoiceByLayerId
    ) =>
      convertFormBasedToTextBasedLayer({
        layersToConvert: layersToConvert.map((layer) =>
          layer.optimizedQuery !== undefined && queryChoiceByLayerId[layer.id] === 'optimized'
            ? { ...layer, query: layer.optimizedQuery }
            : layer
        ),
        attributes,
        visualizationState,
        datasourceStates,
        framePublicAPI,
      });

    const newAttributes = buildAttributes({});

    if (newAttributes === undefined) {
      return getEsqlConversionDisabledSettings();
    }

    return {
      isConvertToEsqlButtonDisabled: false,
      convertToEsqlButtonTooltip: i18n.translate('xpack.lens.config.convertToEsqlTooltip', {
        defaultMessage: 'Convert visualization to ES|QL',
      }),
      convertibleLayers: layersWithQueryChoice,
      buildAttributes,
    };
  }, [
    activeVisualization,
    attributes,
    coreStart,
    datasourceId,
    datasourceStates,
    framePublicAPI,
    layerIds,
    showConvertToEsqlButton,
    startDependencies,
    visualization,
    persistedDoc,
    isLoadingFullDataViews,
    fullDataViews,
  ]);
};

/** The data views of the annotation layers that apply the panel query and pills to query annotations. */
const getAnnotationDataViewIds = (visualizationState: unknown): string[] => {
  const layers = (visualizationState as { layers?: unknown })?.layers;
  if (!Array.isArray(layers)) {
    return [];
  }
  return layers.flatMap(
    (layer: {
      layerType?: string;
      indexPatternId?: string;
      ignoreGlobalFilters?: boolean;
      annotations?: EventAnnotationConfig[];
    }) =>
      layer?.layerType === layerTypes.ANNOTATIONS &&
      layer.indexPatternId &&
      !layer.ignoreGlobalFilters &&
      layer.annotations?.some(isQueryAnnotationConfig)
        ? [layer.indexPatternId]
        : []
  );
};

const getLayerDataViewIds = (datasourceState: unknown, visualizationState: unknown): string[] =>
  [
    ...new Set([
      ...(isValidDatasourceState(datasourceState)
        ? Object.values(datasourceState.layers).map((layer) => layer?.indexPatternId)
        : []),
      ...getAnnotationDataViewIds(visualizationState),
    ]),
  ].filter((id): id is string => Boolean(id));

/**
 * Extracts the trendline layer ID from metric visualization state, if present.
 */
function getTrendlineLayerId(state: unknown): string | undefined {
  if (
    state &&
    typeof state === 'object' &&
    'trendlineLayerId' in state &&
    typeof (state as { trendlineLayerId: unknown }).trendlineLayerId === 'string'
  ) {
    return (state as { trendlineLayerId: string }).trendlineLayerId;
  }
  return undefined;
}

/**
 * Attempts to convert a trendline layer to ES|QL.
 * Returns a ConvertibleLayer on success, or undefined if conversion fails.
 * Trendline layers have includeEmptyRows stripped from date_histogram columns
 * since ES|QL trendlines don't need gap-filling and this flag blocks conversion.
 */
function tryConvertTrendlineLayer(
  trendlineLayerId: string,
  layer: FormBasedLayer | undefined,
  framePublicAPI: FramePublicAPI,
  coreStart: CoreStart,
  startDependencies: LensPluginStartDependencies,
  columnRoles: ColumnRoles,
  panelQuery: Query | undefined,
  panelFilters: Filter[] | undefined,
  fullDataViews: FullDataViews
):
  | { success: true; layer: ConvertibleLayer }
  | { success: false; reason?: EsqlConversionFailureReason } {
  if (!layer?.columnOrder || !layer?.columns) return { success: false };

  // Defensive patching of date_histogram columns for trendline conversion.
  //
  // - includeEmptyRows: ES|QL trendlines don't need gap-filling; this flag blocks conversion.
  // - sourceField: normally set by initializeDimension via autoTimeField, but can be empty
  //   in edge cases (e.g. missing timeFieldName at creation time).
  const indexPattern = framePublicAPI.dataViews.indexPatterns[layer.indexPatternId];
  const timeFieldName = indexPattern?.timeFieldName ?? '';
  const columns = Object.fromEntries(
    Object.entries(layer.columns).map(([colId, col]) => {
      if (col.operationType !== 'date_histogram') return [colId, col];
      const colWithParams = col as GenericIndexPatternColumn & {
        sourceField?: string;
        params?: Record<string, unknown>;
      };
      const needsSourceField = !colWithParams.sourceField && timeFieldName;
      const needsStripEmptyRows = colWithParams.params?.includeEmptyRows;
      if (!needsSourceField && !needsStripEmptyRows) return [colId, col];
      return [
        colId,
        {
          ...col,
          ...(needsSourceField ? { sourceField: timeFieldName } : {}),
          ...(needsStripEmptyRows
            ? { params: { ...colWithParams.params, includeEmptyRows: false } }
            : {}),
        },
      ];
    })
  );

  const columnEntries = layer.columnOrder.map((colId) => [colId, columns[colId]] as const);
  const [, esAggEntries] = partition(
    columnEntries,
    ([, col]) =>
      (operationDefinitionMap[col.operationType]?.input === 'fullReference' ||
        operationDefinitionMap[col.operationType]?.input === 'managedReference') &&
      col.operationType !== 'static_value'
  );

  if (!indexPattern) return { success: false };

  const panelCondition = getPanelQueryCondition({
    panelQuery,
    panelFilters,
    indexPattern,
    dataViewFields: fullDataViews[layer.indexPatternId]?.fields,
    ignoreGlobalFilters: layer.ignoreGlobalFilters,
  });
  if (!panelCondition.success) {
    return { success: false, reason: panelCondition.reason };
  }

  try {
    const esqlLayer = generateEsqlQuery(
      esAggEntries,
      { ...layer, columns },
      indexPattern,
      coreStart.uiSettings,
      framePublicAPI.dateRange,
      startDependencies.data.nowProvider.get(),
      columnRoles,
      panelCondition.condition
    );
    if (!isEsqlQuerySuccess(esqlLayer)) {
      return { success: false, reason: esqlLayer?.reason };
    }

    return {
      success: true,
      layer: {
        id: trendlineLayerId,
        icon: 'layers',
        name: 'Trendline',
        type: layerTypes.DATA,
        query: esqlLayer.esql,
        isConvertibleToEsql: true,
        conversionData: {
          esAggsIdMap: esqlLayer.esAggsIdMap,
          partialRows: esqlLayer.partialRows,
        },
      },
    };
  } catch {
    return { success: false };
  }
}

function isValidDatasourceState(
  datasourceState: unknown
): datasourceState is { layers: Record<string, FormBasedLayer> } {
  return Boolean(
    datasourceState &&
    typeof datasourceState === 'object' &&
    datasourceState !== null &&
    'layers' in datasourceState &&
    (datasourceState as { layers?: unknown }).layers !== undefined
  );
}

function isSavedToLibrary(persistedDoc: LensDocument | undefined) {
  return Boolean(persistedDoc && persistedDoc.savedObjectId);
}
