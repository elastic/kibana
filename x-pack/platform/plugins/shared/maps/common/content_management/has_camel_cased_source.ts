/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SOURCE_TYPES } from '../constants';

/**
 * TEMPORARY: this implementation will be replaced with a `source_descriptor` check once the
 * top level layer keys (`sourceDescriptor`, ...) are converted to snake case.
 *
 * Layers saved before source descriptors were snake_cased still have camelCase keys. For each
 * source type, returns a camelCase key that is always set by the source's createDescriptor (or
 * required by its stored schema). Finding it means the descriptor has not been converted.
 */
function getCamelCasedKey(sourceType?: string) {
  switch (sourceType) {
    case SOURCE_TYPES.ES_SEARCH:
    case SOURCE_TYPES.ES_GEO_GRID:
    case SOURCE_TYPES.ES_GEO_LINE:
    case SOURCE_TYPES.ES_PEW_PEW:
    case SOURCE_TYPES.ES_DISTANCE_SOURCE:
    case SOURCE_TYPES.ES_TERM_SOURCE:
      return 'indexPatternId';
    case SOURCE_TYPES.ESQL:
      return 'applyForceRefresh';
    case SOURCE_TYPES.EMS_FILE:
      return 'tooltipProperties';
    case SOURCE_TYPES.EMS_TMS:
      return 'isAutoSelect';
    case SOURCE_TYPES.EMS_XYZ:
      return 'urlTemplate';
    case SOURCE_TYPES.MVT_SINGLE_LAYER:
      return 'layerName';
    case SOURCE_TYPES.WMS:
      return 'serviceUrl';
    default:
      // KIBANA_TILEMAP has no multi-word keys. ML_ANOMALIES, TABLE_SOURCE and GEOJSON_FILE
      // are not converted.
      return undefined;
  }
}

function isCamelCasedSource(source: unknown) {
  if (!source || typeof source !== 'object') return false;
  const key = getCamelCasedKey((source as { type?: string }).type);
  return key !== undefined && key in source;
}

/**
 * Returns true if any layer has a source (or join source) that still uses camelCase keys.
 */
export function hasCamelCasedSource(layerList: unknown[]) {
  return layerList.some((layer) => {
    const { sourceDescriptor, joins } = (layer ?? {}) as {
      sourceDescriptor?: unknown;
      joins?: Array<{ right?: unknown }>;
    };
    return (
      isCamelCasedSource(sourceDescriptor) ||
      (Array.isArray(joins) && joins.some((join) => isCamelCasedSource(join.right)))
    );
  });
}
