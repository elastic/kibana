/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { DataViewsContract } from '@kbn/data-views-plugin/public';
import type {
  FormBasedPersistedState,
  GenericIndexPatternColumn,
  LensRuntimeState,
  LensXYFormBasedOverlayLayer,
  PersistedIndexPatternLayer,
} from '@kbn/lens-common';

/** Name of the reference that ties a form-based layer to its data view. */
const getLayerReferenceName = (layerId: string): string =>
  `indexpattern-datasource-layer-${layerId}`;

type LensAttributes = LensRuntimeState['attributes'];

interface XYLayerSummary {
  readonly layerId: string;
  readonly layerType?: string;
}

interface DataViewSummary {
  readonly id: string;
  readonly indexPattern: string;
  readonly timeFieldName?: string;
}

/** Overlays are drawn on the chart's data layers, never on reference line or annotation layers. */
const getDataLayerIds = ({ state }: LensAttributes): ReadonlySet<string> => {
  const { layers = [] } = (state.visualization ?? {}) as { layers?: readonly XYLayerSummary[] };
  return new Set(
    layers.filter(({ layerType }) => layerType === 'data').map(({ layerId }) => layerId)
  );
};

const getFormBasedLayers = ({
  state,
}: LensAttributes): Record<string, PersistedIndexPatternLayer> =>
  (state.datasourceStates.formBased as FormBasedPersistedState | undefined)?.layers ?? {};

const getDataViewId = ({ references, state }: LensAttributes, layerId: string) => {
  const name = getLayerReferenceName(layerId);
  return (
    references.find((reference) => reference.name === name)?.id ??
    state.internalReferences?.find((reference) => reference.name === name)?.id
  );
};

/** Ad hoc data views live in the chart itself; saved ones come from the (cached) data views service. */
const getDataViewSummary = async (
  { state }: LensAttributes,
  dataViewId: string,
  dataViews: DataViewsContract
): Promise<DataViewSummary | undefined> => {
  const adHocSpec = state.adHocDataViews?.[dataViewId];
  if (adHocSpec?.title) {
    return {
      id: dataViewId,
      indexPattern: adHocSpec.title,
      timeFieldName: adHocSpec.timeFieldName,
    };
  }
  try {
    const dataView = await dataViews.get(dataViewId);
    return {
      id: dataViewId,
      indexPattern: dataView.getIndexPattern(),
      timeFieldName: dataView.timeFieldName,
    };
  } catch {
    return undefined;
  }
};

const getDateHistogramField = (
  columns: Record<string, GenericIndexPatternColumn>
): string | undefined => {
  const column = Object.values(columns).find(
    ({ operationType }) => operationType === 'date_histogram'
  );
  return column && 'sourceField' in column ? column.sourceField : undefined;
};

/**
 * Builds the provider view of every form-based data layer of a chart. A layer whose data view cannot
 * be resolved is left out, so providers never see it.
 */
export const getFormBasedOverlayLayers = async (
  attributes: LensAttributes,
  dataViews: DataViewsContract
): Promise<LensXYFormBasedOverlayLayer[]> => {
  const dataLayerIds = getDataLayerIds(attributes);
  const layers = Object.entries(getFormBasedLayers(attributes)).filter(([layerId]) =>
    dataLayerIds.has(layerId)
  );

  const resolved = await Promise.all(
    layers.map(async ([layerId, layer]): Promise<LensXYFormBasedOverlayLayer | undefined> => {
      const dataViewId = getDataViewId(attributes, layerId);
      const dataView = dataViewId
        ? await getDataViewSummary(attributes, dataViewId, dataViews)
        : undefined;
      if (!dataView) {
        return undefined;
      }
      return {
        type: 'formBased',
        layerId,
        dataViewId: dataView.id,
        indexPattern: dataView.indexPattern,
        timeField: getDateHistogramField(layer.columns) ?? dataView.timeFieldName,
      };
    })
  );

  return resolved.filter((layer): layer is LensXYFormBasedOverlayLayer => layer !== undefined);
};
