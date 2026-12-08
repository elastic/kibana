/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaExecutionContext } from '@kbn/core/public';
import {
  isOfAggregateQueryType,
  type AggregateQuery,
  type Filter,
  type ProjectRouting,
  type Query,
  type TimeRange,
} from '@kbn/es-query';
import type { ESQLControlVariable } from '@kbn/esql-types';
import { getAbsoluteTimeRange } from '@kbn/data-plugin/common';
import type { DataPublicPluginStart } from '@kbn/data-plugin/public';
import type { Datatable } from '@kbn/expressions-plugin/common';
import type { RequestAdapter } from '@kbn/inspector-plugin/common';
import type {
  FormBasedPersistedState,
  LensXYOverlayLayer,
  LensXYOverlayRequestMeta,
  LensXYOverlayProvidersConfig,
  LensRuntimeState,
  TextBasedPersistedState,
} from '@kbn/lens-common';
import { getFormBasedOverlayLayers } from './form_based_overlay_layers';
import type { XYOverlayProviderRegistry } from './provider_registry';
import {
  getXYOverlayMatchContext,
  isXYOverlayChart,
  resolveActiveProviders,
} from './resolve_active_providers';
import { runActiveProviders, type XYOverlaysRunResult } from './run_active_providers';

const EMPTY_RESULT: XYOverlaysRunResult = { overlays: [], failures: [], truncations: [] };

interface XYOverlaysSearchContext {
  /** Time the base chart resolved its relative time range against. */
  readonly now?: number;
  readonly timeRange?: TimeRange;
  readonly filters: Filter[];
  readonly query: Array<Query | AggregateQuery>;
  readonly esqlVariables?: ESQLControlVariable[];
  readonly projectRouting?: ProjectRouting;
  readonly isApproximate?: boolean;
}

interface LoadXYOverlaysParams {
  readonly registry: XYOverlayProviderRegistry;
  readonly attributes: LensRuntimeState['attributes'];
  readonly executionContext?: KibanaExecutionContext;
  readonly runtimeConfig?: LensXYOverlayProvidersConfig;
  readonly searchContext: XYOverlaysSearchContext;
  readonly searchSessionId?: string;
  readonly requestsAdapter?: RequestAdapter;
  readonly abortSignal: AbortSignal;
  readonly data: DataPublicPluginStart;
}

interface LayerScopeSettings {
  readonly timeField?: string;
  readonly ignoreGlobalFilters: boolean;
}

/** Reads the time field and filter setting of a layer from the datasource that owns it. */
const getLayerScopeSettings = (
  { state: { datasourceStates } }: LensRuntimeState['attributes'],
  layer: LensXYOverlayLayer
): LayerScopeSettings => {
  if (layer.type === 'formBased') {
    const formBasedLayer = (datasourceStates.formBased as FormBasedPersistedState | undefined)
      ?.layers[layer.layerId];
    return {
      timeField: layer.timeField,
      ignoreGlobalFilters: Boolean(formBasedLayer?.ignoreGlobalFilters),
    };
  }
  const textBasedLayer = (datasourceStates.textBased as TextBasedPersistedState | undefined)
    ?.layers[layer.layerId];
  return {
    timeField: textBasedLayer?.timeField,
    ignoreGlobalFilters: Boolean(textBasedLayer?.ignoreGlobalFilters),
  };
};

/** Resolves the providers matching the chart and fetches their overlays with the chart's search scope. */
export const loadXYOverlays = async ({
  registry,
  attributes,
  executionContext,
  runtimeConfig,
  searchContext,
  searchSessionId,
  requestsAdapter,
  abortSignal,
  data,
}: LoadXYOverlaysParams): Promise<XYOverlaysRunResult> => {
  // Resolving data views is only worth it when a provider could draw on this chart.
  if (registry.getAll().length === 0 || !isXYOverlayChart(attributes)) {
    return EMPTY_RESULT;
  }
  const formBasedLayers = await getFormBasedOverlayLayers(attributes, data.dataViews);
  if (abortSignal.aborted) {
    return EMPTY_RESULT;
  }
  const context = getXYOverlayMatchContext({ attributes, executionContext, formBasedLayers });
  if (!context) {
    return EMPTY_RESULT;
  }
  const { activeProviders, failures } = resolveActiveProviders({
    providers: registry.getAll(),
    context,
    runtimeConfig,
  });
  if (!activeProviders.length) {
    return { ...EMPTY_RESULT, failures };
  }

  const { now, filters, query, esqlVariables, projectRouting, isApproximate } = searchContext;
  const timeRange =
    searchContext.timeRange &&
    getAbsoluteTimeRange(searchContext.timeRange, {
      forceNow: now === undefined ? undefined : new Date(now),
    });
  const kqlQueries = query.filter((entry): entry is Query => !isOfAggregateQueryType(entry));

  const getLayerScope = (layer: LensXYOverlayLayer) => {
    const { timeField, ignoreGlobalFilters } = getLayerScopeSettings(attributes, layer);
    return {
      timeField,
      filters: ignoreGlobalFilters ? [] : filters,
      queries: ignoreGlobalFilters ? [] : kqlQueries,
    };
  };

  const executeEsql = async (
    esql: string,
    layer: LensXYOverlayLayer,
    { title, description }: LensXYOverlayRequestMeta
  ): Promise<Datatable> => {
    const { timeField, filters: layerFilters, queries } = getLayerScope(layer);
    const { datatable } = await data.search.esql(
      {
        query: esql,
        kibanaQueryContext: {
          timeRange,
          timeField,
          kibanaFilters: layerFilters,
          kqlQuery: queries.length ? queries : undefined,
          esqlVariables,
        },
        approximation: isApproximate,
        projectRouting,
        dropNullColumns: true,
        includeExecutionMetadata: true,
        columnMetadata: true,
      },
      {
        abortSignal,
        sessionId: searchSessionId,
        executionContext,
        includeDataTable: true,
        ...(requestsAdapter ? { inspector: { adapter: requestsAdapter, title, description } } : {}),
      }
    );
    if (!datatable) {
      throw new Error(`The "${title}" request returned no datatable`);
    }
    return datatable;
  };

  const result = await runActiveProviders({
    activeProviders,
    abortSignal,
    getFetchContext: (layer) => {
      const { filters: layerFilters, queries } = getLayerScope(layer);
      return {
        layer,
        timeRange,
        filters: layerFilters,
        queries,
        esqlVariables,
        abortSignal,
        executeEsql: (esql, meta) => executeEsql(esql, layer, meta),
      };
    },
  });
  if (abortSignal.aborted) {
    return EMPTY_RESULT;
  }
  return { ...result, failures: [...failures, ...result.failures] };
};
