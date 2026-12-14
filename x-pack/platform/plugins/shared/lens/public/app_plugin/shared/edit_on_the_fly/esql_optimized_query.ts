/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { FormBasedLayer } from '@kbn/lens-common';

import { layerTypes } from '../../..';
import type { ConvertibleLayer } from './esql_conversion_types';

/*
 * A layer can have two ES|QL versions:
 * - the exact query (`ConvertibleLayer.query`), which reproduces the DSL chart, including the
 *   top N values calculation of every Top values dimension;
 * - the optimized query (`ConvertibleLayer.optimizedQuery`): the same query without the top N
 *   values calculation, so it returns every value. It is faster and easier to read, but the chart
 *   changes.
 *
 * This file decides which layers get an optimized query and attaches it. Choosing between the two
 * is up to the user (see `QueryChoice`).
 */

/**
 * Placeholder for the optimized query. It is a fixed query for the sample web logs chart
 * (average of `bytes` by `host.keyword`), not generated from the layer, so it only matches
 * that chart.
 *
 * The real logic does not belong here: it will live next to `generateEsqlQuery` in
 * `@kbn/lens-common` (`esql/`), as a way to generate the layer's query without the top N values
 * calculation. When that exists, this function becomes a call to it and the fixed query is
 * deleted. Eligibility (`canHaveOptimizedQuery`) stays in this file.
 */
const generateOptimizedEsqlQuery = (): string =>
  [
    'FROM kibana_sample_data_logs',
    'WHERE timestamp >= ?_tstart AND timestamp <= ?_tend',
    'WHERE host.keyword IS NOT NULL',
    'STATS AVG(bytes) BY host.keyword',
  ].join(' | ');

/**
 * Whether the layer has a Top values column. Only those columns produce the top N calculation in
 * the exact query, so without one both queries would be identical.
 */
export const hasTopNDimension = (layer: FormBasedLayer): boolean =>
  Object.values(layer.columns).some((column) => column.operationType === 'terms');

/**
 * Whether the user can choose between the exact and the optimized query for this layer:
 * - it is the only data layer;
 * - its exact query was generated, because converting the layer has to work first;
 * - it has a top N dimension.
 */
const canHaveOptimizedQuery = (
  layer: ConvertibleLayer,
  formBasedLayer: FormBasedLayer | undefined,
  dataLayerCount: number
): boolean =>
  dataLayerCount === 1 &&
  layer.type === layerTypes.DATA &&
  layer.isConvertibleToEsql &&
  formBasedLayer !== undefined &&
  hasTopNDimension(formBasedLayer);

/** Sets `optimizedQuery` on the layers that can have one; other layers are returned unchanged. */
export const addOptimizedQueries = (
  convertibleLayers: ConvertibleLayer[],
  formBasedLayers: Record<string, FormBasedLayer>
): ConvertibleLayer[] => {
  const dataLayerCount = convertibleLayers.filter(({ type }) => type === layerTypes.DATA).length;

  return convertibleLayers.map((layer) =>
    canHaveOptimizedQuery(layer, formBasedLayers[layer.id], dataLayerCount)
      ? { ...layer, optimizedQuery: generateOptimizedEsqlQuery() }
      : layer
  );
};
