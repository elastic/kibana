/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Reference } from '@kbn/content-management-utils';
import type { DataViewSpec } from '@kbn/data-views-plugin/common';
import { DataViewPersistableStateService } from '@kbn/data-views-plugin/common';
import type { AggregateQuery, Query, Filter } from '@kbn/es-query';
import type { FilterManager } from '@kbn/data-plugin/public';
import type { Datatable } from '@kbn/expressions-plugin/common';
import {
  getChartScopedFilterQuery,
  type VisualizationState,
  type DatasourceStates,
  type DatasourceMap,
  type VisualizationMap,
  type Datasource,
  type LensDocument,
  type TextBasedPersistedState,
  type Visualization,
} from '@kbn/lens-common';
import { LENS_ITEM_LATEST_VERSION } from '@kbn/lens-common/content_management/constants';
import { INDEX_PATTERN_TYPE } from '../../common/constants';
import { withoutEsqlLayerDataViewSpecs } from '../data_views_service/esql_layer_data_view_specs';
import { applyStateHydration } from '../state_hydration/apply_hydration';

const TEXT_BASED_DATASOURCE_ID = 'textBased';

// This piece of logic is shared between the main editor code base and the inline editor one within the embeddable
export function mergeToNewDoc(
  persistedDoc: LensDocument | undefined,
  visualization: VisualizationState,
  datasourceStates: DatasourceStates,
  query: AggregateQuery | Query | undefined,
  filters: Filter[],
  activeDatasourceId: string | null,
  adHocDataViews: Record<string, DataViewSpec>,
  {
    datasourceMap,
    visualizationMap,
    extractFilterReferences,
  }: {
    datasourceMap: DatasourceMap;
    visualizationMap: VisualizationMap;
    extractFilterReferences: FilterManager['extract'];
  }
): LensDocument | undefined {
  const activeVisualization =
    visualization.state && visualization.activeId ? visualizationMap[visualization.activeId] : null;
  const activeDatasource =
    datasourceStates && activeDatasourceId && !datasourceStates[activeDatasourceId].isLoading
      ? datasourceMap[activeDatasourceId]
      : undefined;

  if (!activeDatasource || !activeVisualization) {
    return;
  }

  const {
    visualizationState: hydratedVisualizationState,
    datasourceStates: hydratedDatasourceStates,
  } = applyStateHydration({
    visualizationId: visualization.activeId,
    visualizationState: visualization.state,
    datasourceStates,
    context: 'editor',
  });

  const activeDatasources: Record<string, Datasource> = Object.keys(
    hydratedDatasourceStates
  ).reduce(
    (acc, datasourceId) => ({
      ...acc,
      [datasourceId]: datasourceMap[datasourceId],
    }),
    {}
  );

  const persistibleDatasourceStates: Record<string, unknown> = {};
  const references: Reference[] = [];
  const internalReferences: Reference[] = [];
  Object.entries(activeDatasources).forEach(([id, datasource]) => {
    const { state: persistableState, references: persistableReferences } =
      datasource.getPersistableState(hydratedDatasourceStates[id].state);
    persistibleDatasourceStates[id] = persistableState;
    persistableReferences.forEach((r) => {
      if (r.type === INDEX_PATTERN_TYPE && adHocDataViews[r.id]) {
        internalReferences.push(r);
      } else {
        references.push(r);
      }
    });
  });

  let persistibleVisualizationState = hydratedVisualizationState;
  if (activeVisualization.getPersistableState) {
    const { state: persistableState, references: persistableReferences } =
      activeVisualization.getPersistableState(
        hydratedVisualizationState,
        activeDatasource,
        hydratedDatasourceStates[activeDatasource.id]
      );
    persistibleVisualizationState = persistableState;
    persistableReferences.forEach((r) => {
      if (r.type === INDEX_PATTERN_TYPE && adHocDataViews[r.id]) {
        internalReferences.push(r);
      } else {
        references.push(r);
      }
    });
  }

  const textBasedLayers = (
    hydratedDatasourceStates[TEXT_BASED_DATASOURCE_ID]?.state as TextBasedPersistedState | undefined
  )?.layers;
  const persistableAdHocDataViews = Object.fromEntries(
    Object.entries(
      withoutEsqlLayerDataViewSpecs(adHocDataViews, textBasedLayers, [
        ...references,
        ...internalReferences,
      ])
    ).map(([id, dataView]) => {
      const { references: dataViewReferences, state } =
        DataViewPersistableStateService.extract(dataView);
      references.push(...dataViewReferences);
      return [id, state];
    })
  );

  const adHocFilters = filters
    .filter((f) => !references.some((r) => r.type === INDEX_PATTERN_TYPE && r.id === f.meta.index))
    .map((f) => ({ ...f, meta: { ...f.meta, value: undefined } }));

  const referencedFilters = filters.filter((f) =>
    references.some((r) => r.type === INDEX_PATTERN_TYPE && r.id === f.meta.index)
  );

  const { state: persistableFilters, references: filterReferences } =
    extractFilterReferences(referencedFilters);

  references.push(...filterReferences);

  return {
    savedObjectId: persistedDoc?.savedObjectId,
    title: persistedDoc?.title || '',
    description: persistedDoc?.description,
    visualizationType: visualization.activeId!,
    references,
    state: {
      visualization: persistibleVisualizationState,
      // Chart-scoped KQL/Lucene filter only. ES|QL queries live exclusively
      // on the text-based datasource layers (`datasourceStates.textBased`);
      // an aggregate editor query is never persisted into this slot.
      query: getChartScopedFilterQuery(query),
      filters: [...persistableFilters, ...adHocFilters],
      datasourceStates: persistibleDatasourceStates,
      internalReferences,
      adHocDataViews: persistableAdHocDataViews,
    },
    version: LENS_ITEM_LATEST_VERSION,
  } satisfies LensDocument;
}

/**
 * Converts runtime visualization state to its persisted (storage-ready) format
 * by delegating to the visualization's `getPersistableState` method.
 *
 * This is the same conversion that `mergeToNewDoc` performs for the full editor
 * save path — extracted here so the inline editor's `saveByRef` can reuse it.
 */
export function serializeVisualizationToSave<T extends { state: { visualization: unknown } }>(
  attrs: T,
  visualization: Pick<Visualization, 'getPersistableState'>
): T {
  if (!visualization.getPersistableState) return attrs;
  const { state: persistedVisState } = visualization.getPersistableState(attrs.state.visualization);
  return {
    ...attrs,
    state: { ...attrs.state, visualization: persistedVisState },
  };
}

export function getActiveDataFromDatatable(
  defaultLayerId: string,
  tables: Record<string, Datatable> = {}
) {
  return Object.entries(tables).reduce<Record<string, Datatable>>(
    (acc, [key, value], _index, { length }) => {
      const id = length === 1 ? defaultLayerId : key;
      acc[id] = value as Datatable;
      return acc;
    },
    {}
  );
}
