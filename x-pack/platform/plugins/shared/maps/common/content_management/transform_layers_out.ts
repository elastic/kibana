/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { LAYER_TYPE } from '../constants';
import { transformSourceOut } from './transform_source_out';
import {
  transformEMSVectorTileStyleOut,
  transformHeatmapStyleOut,
  transformVectorStyleOut,
} from './transform_style_out';
import type { MaybeLegacyCamelCased } from './types';
import type {
  StoredEMSVectorTileLayer,
  StoredHeatmapLayer,
  StoredJoin,
  StoredLayer,
  StoredLayerGroup,
  StoredRasterLayer,
  StoredVectorLayer,
} from '../../server';

interface LayerIn {
  type?: string;
  [key: string]: unknown;
}

// Stored state is not validated, so sourceDescriptor may be missing
type WithOptionalSource<T extends { sourceDescriptor: unknown }> = Omit<T, 'sourceDescriptor'> & {
  sourceDescriptor?: T['sourceDescriptor'];
};

type LayerOut =
  | WithOptionalSource<StoredEMSVectorTileLayer>
  | WithOptionalSource<StoredHeatmapLayer>
  | StoredLayerGroup
  | WithOptionalSource<StoredRasterLayer>
  | WithOptionalSource<StoredVectorLayer>
  | StoredLayer;

/**
 * Output only contains the keys defined in the layer schema.
 * Any other keys in the layer are dropped.
 * Layers not owned by maps are returned as provided.
 */
export function transformLayersOut(layers: StoredLayer[]): StoredLayer[] {
  // sourceDescriptor is required by the schema but not verified in stored state
  return layers.map((layer) => transformLayerOut(layer as LayerIn)) as StoredLayer[];
}

function transformLayerOut(layer: LayerIn): LayerOut {
  switch (layer.type) {
    case LAYER_TYPE.EMS_VECTOR_TILE:
      return transformEMSVectorTileLayerOut(
        layer as MaybeLegacyCamelCased<StoredEMSVectorTileLayer>
      );
    case LAYER_TYPE.HEATMAP:
      return transformHeatmapLayerOut(layer as MaybeLegacyCamelCased<StoredHeatmapLayer>);
    case LAYER_TYPE.LAYER_GROUP:
      return transformLayerGroupOut(layer as MaybeLegacyCamelCased<StoredLayerGroup>);
    case LAYER_TYPE.RASTER_TILE:
      return transformRasterLayerOut(layer as MaybeLegacyCamelCased<StoredRasterLayer>);
    case LAYER_TYPE.BLENDED_VECTOR:
    case LAYER_TYPE.GEOJSON_VECTOR:
    case LAYER_TYPE.MVT_VECTOR:
      return transformVectorLayerOut(layer as MaybeLegacyCamelCased<StoredVectorLayer>);
    default:
      // layers not owned by maps
      return layer as StoredLayer;
  }
}

function transformBaseLayerOut(layer: MaybeLegacyCamelCased<StoredLayer>) {
  return {
    id: layer.id!,
    ...(layer.alpha !== undefined && { alpha: layer.alpha }),
    ...(layer.attribution !== undefined && {
      attribution: {
        label: layer.attribution.label,
        url: layer.attribution.url,
      },
    }),
    ...(layer.includeInFitToBounds !== undefined && {
      includeInFitToBounds: layer.includeInFitToBounds,
    }),
    ...(layer.label !== undefined && { label: layer.label }),
    ...(layer.maxZoom !== undefined && { maxZoom: layer.maxZoom }),
    ...(layer.minZoom !== undefined && { minZoom: layer.minZoom }),
    ...(layer.parent !== undefined && { parent: layer.parent }),
    // query is returned as stored
    ...(layer.query !== undefined && { query: layer.query }),
    ...(layer.visible !== undefined && { visible: layer.visible }),
  };
}

function transformEMSVectorTileLayerOut(
  layer: MaybeLegacyCamelCased<StoredEMSVectorTileLayer>
): WithOptionalSource<StoredEMSVectorTileLayer> {
  return {
    ...transformBaseLayerOut(layer),
    type: LAYER_TYPE.EMS_VECTOR_TILE,
    ...(layer.sourceDescriptor && {
      sourceDescriptor: transformSourceOut(
        layer.sourceDescriptor
      ) as StoredEMSVectorTileLayer['sourceDescriptor'],
    }),
    ...(layer.areLabelsOnTop !== undefined && {
      areLabelsOnTop: layer.areLabelsOnTop,
    }),
    ...(layer.locale !== undefined && { locale: layer.locale }),
    ...(layer.style && { style: transformEMSVectorTileStyleOut(layer.style) }),
  };
}

function transformHeatmapLayerOut(
  layer: MaybeLegacyCamelCased<StoredHeatmapLayer>
): WithOptionalSource<StoredHeatmapLayer> {
  return {
    ...transformBaseLayerOut(layer),
    type: LAYER_TYPE.HEATMAP,
    ...(layer.sourceDescriptor && {
      sourceDescriptor: transformSourceOut(
        layer.sourceDescriptor
      ) as StoredHeatmapLayer['sourceDescriptor'],
    }),
    ...(layer.style && { style: transformHeatmapStyleOut(layer.style) }),
  };
}

function transformLayerGroupOut(layer: MaybeLegacyCamelCased<StoredLayerGroup>): StoredLayerGroup {
  return {
    ...transformBaseLayerOut(layer),
    type: LAYER_TYPE.LAYER_GROUP,
    label: layer.label!,
    visible: layer.visible!,
  };
}

function transformRasterLayerOut(
  layer: MaybeLegacyCamelCased<StoredRasterLayer>
): WithOptionalSource<StoredRasterLayer> {
  return {
    ...transformBaseLayerOut(layer),
    type: LAYER_TYPE.RASTER_TILE,
    ...(layer.sourceDescriptor && {
      sourceDescriptor: transformSourceOut(
        layer.sourceDescriptor
      ) as StoredRasterLayer['sourceDescriptor'],
    }),
  };
}

function transformVectorLayerOut(
  layer: MaybeLegacyCamelCased<StoredVectorLayer>
): WithOptionalSource<StoredVectorLayer> {
  return {
    ...transformBaseLayerOut(layer),
    type: layer.type!,
    ...(layer.sourceDescriptor && {
      sourceDescriptor: transformSourceOut(
        layer.sourceDescriptor
      ) as StoredVectorLayer['sourceDescriptor'],
    }),
    ...(layer.disableTooltips !== undefined && {
      disableTooltips: layer.disableTooltips,
    }),
    ...(Array.isArray(layer.joins) && {
      joins: layer.joins.map(transformJoinOut),
    }),
    ...(layer.style && { style: transformVectorStyleOut(layer.style) }),
  };
}

function transformJoinOut(join: MaybeLegacyCamelCased<StoredJoin>): StoredJoin {
  // Stored state is not validated, so right may be missing
  return {
    ...(join.leftField !== undefined && { leftField: join.leftField }),
    ...(join.right && { right: transformSourceOut(join.right) as StoredJoin['right'] }),
  } as StoredJoin;
}
