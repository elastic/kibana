/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  DatasourceMap,
  LensRuntimeState,
  TypedLensSerializedState,
  VisualizationMap,
} from '@kbn/lens-common';
import type { DataViewsContract } from '@kbn/data-views-plugin/public';
import { generateId } from '../../../id_generator';
import { createEmptyLensState } from '../../helper';

const BLANK_VISUALIZATION_TYPE = 'lnsXY';

/**
 * Builds the document a new DSL panel starts with: an XY chart with a single empty layer
 * on the default data view, so the editor opens with nothing configured.
 */
export const createBlankDslAttributes = async ({
  dataViews,
  visualizationMap,
}: {
  dataViews: DataViewsContract;
  visualizationMap: VisualizationMap;
  datasourceMap?: DatasourceMap;
}): Promise<TypedLensSerializedState['attributes'] | undefined> => {
  const visualization = visualizationMap[BLANK_VISUALIZATION_TYPE];
  if (!visualization) {
    return undefined;
  }
  const dataView = await dataViews.getDefaultDataView();
  const layerId = generateId();
  const runtimeState = visualization.initialize(() => layerId);
  const { state: visualizationState, references: visualizationReferences = [] } =
    visualization.getPersistableState?.(runtimeState) ?? { state: runtimeState, references: [] };

  const { attributes } = createEmptyLensState(BLANK_VISUALIZATION_TYPE);
  return {
    ...attributes,
    references: [
      ...(dataView?.id
        ? [
            {
              type: 'index-pattern',
              id: dataView.id,
              name: `indexpattern-datasource-layer-${layerId}`,
            },
          ]
        : []),
      ...visualizationReferences,
    ],
    state: {
      ...attributes.state,
      datasourceStates: {
        formBased: {
          layers: { [layerId]: { columns: {}, columnOrder: [], incompleteColumns: {} } },
        },
      },
      visualization: visualizationState,
    },
  } as TypedLensSerializedState['attributes'];
};

/** A DSL document is blank while none of its form based layers has a column. */
export const isBlankDslAttributes = (attributes: LensRuntimeState['attributes']): boolean => {
  const datasourceStates = attributes.state?.datasourceStates;
  const formBased = datasourceStates?.formBased as
    | { layers?: Record<string, { columnOrder?: string[] }> }
    | undefined;
  const layers = formBased?.layers;
  const textBased = datasourceStates?.textBased;
  if (!layers || textBased) {
    return false;
  }
  return Object.values(layers).every(({ columnOrder }) => !columnOrder?.length);
};
