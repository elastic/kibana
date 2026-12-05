/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { firstFormBasedLayer, synthesizeFromFormBased } from './form_based';
import type { SynthesisInput, SynthesisOutput } from './query_types';
import { firstTextBasedLayer, synthesizeFromTextBased } from './text_based';
import type { FormBasedColumn, FormBasedLayer, LensState, XyLayer } from './types';

/** An XY visualization's data layers, in drawing order; undefined for any other visualization. */
const xyDataLayers = ({ visualization }: LensState): XyLayer[] | undefined => {
  const { layers } = (visualization ?? {}) as { layers?: unknown };
  if (!Array.isArray(layers)) {
    return undefined;
  }
  const data = (layers as XyLayer[]).filter(
    (layer) =>
      typeof layer === 'object' &&
      layer !== null &&
      (layer.layerType === undefined || layer.layerType === 'data') &&
      Array.isArray(layer.accessors)
  );
  return data.length > 0 ? data : undefined;
};

/** What makes two x buckets the same: the operation, the field and every parameter but the format. */
const bucketKey = ({ operationType, sourceField, params = {} }: FormBasedColumn): string => {
  const { format, ...rest } = params as { format?: unknown };
  return JSON.stringify([operationType, sourceField, rest]);
};

/**
 * Several XY data layers as one form-based layer over the first layer's x bucket, so one query computes every
 * layer's metrics per bucket. Layers that one `STATS ... BY` cannot share are refused with the reason.
 */
const mergeXyLayers = (
  xyLayers: XyLayer[],
  { state, layerDataViews = {} }: SynthesisInput
): { layer: FormBasedLayer } | { reason: string } => {
  const formBased =
    state.datasourceStates?.formBased?.layers ?? state.datasourceStates?.indexpattern?.layers ?? {};
  const layers = xyLayers.flatMap((xy) => {
    const layer = formBased[xy.layerId];
    return layer ? [{ xy, layer }] : [];
  });
  if (layers.length < xyLayers.length) {
    return { reason: 'a layer has no form-based columns' };
  }
  if (layers.some(({ xy }) => xy.splitAccessor || xy.splitAccessors?.length)) {
    return { reason: 'a layer breaks its series down' };
  }
  const xColumns = layers.map(({ xy, layer }) =>
    xy.xAccessor ? layer.columns[xy.xAccessor] : undefined
  );
  if (xColumns.some((column) => !column)) {
    return { reason: 'a layer has no x' };
  }
  if (new Set(xColumns.map((column) => bucketKey(column!))).size > 1) {
    return { reason: 'layers bucket x differently' };
  }
  const dataViews = layers.map(
    ({ xy, layer }) => layerDataViews[xy.layerId] ?? layer.indexPatternId
  );
  if (new Set(dataViews).size > 1) {
    return { reason: 'layers read different data views' };
  }
  if (new Set(layers.map(({ layer }) => Boolean(layer.ignoreGlobalFilters))).size > 1) {
    return { reason: 'some layers ignore global filters and others do not' };
  }
  const [{ xy: firstXy, layer: firstLayer }] = layers;
  const xId = firstXy.xAccessor!;
  const others = layers.flatMap(({ xy, layer }) =>
    layer.columnOrder.flatMap((id) =>
      id !== xy.xAccessor && layer.columns[id] ? [[id, layer.columns[id]] as const] : []
    )
  );
  return {
    layer: {
      ...firstLayer,
      columns: Object.fromEntries([[xId, firstLayer.columns[xId]!], ...others]),
      columnOrder: [xId, ...others.map(([id]) => id)],
    },
  };
};

export const synthesizeQuery = (input: SynthesisInput): SynthesisOutput | undefined => {
  const { state, diagnostics, preferredLayerId } = input;
  const xyLayers = preferredLayerId ? undefined : xyDataLayers(state);
  const textBasedLayer = firstTextBasedLayer(state);
  const merged =
    xyLayers && xyLayers.length > 1
      ? textBasedLayer
        ? { reason: 'each ES|QL layer runs its own query' }
        : mergeXyLayers(xyLayers, input)
      : undefined;
  if (merged && 'reason' in merged) {
    diagnostics.push({
      level: 'error',
      code: 'lens.xy.layers-not-mergeable',
      message: `XY data layers can't share one query: ${merged.reason}`,
    });
    return undefined;
  }
  if (textBasedLayer) {
    return synthesizeFromTextBased(textBasedLayer, input);
  }
  if (merged && xyLayers) {
    return synthesizeFromFormBased(merged.layer, xyLayers[0].layerId, input);
  }
  const formBasedLayer = firstFormBasedLayer(state, preferredLayerId ?? xyLayers?.[0]?.layerId);
  if (formBasedLayer) {
    return synthesizeFromFormBased(formBasedLayer.layer, formBasedLayer.id, input);
  }
  diagnostics.push({
    level: 'error',
    code: 'lens.datasource.unrecognized',
    message: 'Lens panel has no recognized datasource (neither formBased nor textBased)',
  });
  return undefined;
};
