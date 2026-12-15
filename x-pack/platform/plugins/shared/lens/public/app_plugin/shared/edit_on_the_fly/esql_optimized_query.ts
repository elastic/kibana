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
 * A layer has an exact query (`query`, reproduces the DSL chart including top N values) and, when
 * eligible, an optimized one (`optimizedQuery`, no top N calculation so it returns every value).
 * The user picks between them in `QueryChoice`.
 */

/**
 * Placeholder: a fixed query for the sample web logs chart (average of `bytes` by `host.keyword`).
 * The real generator will live next to `generateEsqlQuery` in `@kbn/lens-common`.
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

/** The only data layer, with a generated exact query and a top N dimension. */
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
