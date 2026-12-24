/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { LAYER_TYPE } from '../constants';
import { transformSourceOut } from './transform_source_out';
import type { TransformRegisteredSourceOut } from './transform_source_out';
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

/**
 * Output only contains the keys defined in the layer schema.
 * Any other keys in the layer are dropped.
 * Layers not owned by maps are returned as provided.
 */
export function transformLayersOut(
  layers: StoredLayer[],
  transformRegisteredSourceOut: TransformRegisteredSourceOut
): StoredLayer[] {
  return layers.map((layer) => transformLayerOut(layer as LayerIn, transformRegisteredSourceOut));
}

function transformLayerOut(
  layer: LayerIn,
  transformRegisteredSourceOut: TransformRegisteredSourceOut
): StoredLayer {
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
      return transformRasterLayerOut(
        layer as MaybeLegacyCamelCased<StoredRasterLayer>,
        transformRegisteredSourceOut
      );
    case LAYER_TYPE.BLENDED_VECTOR:
    case LAYER_TYPE.GEOJSON_VECTOR:
    case LAYER_TYPE.MVT_VECTOR:
      return transformVectorLayerOut(
        layer as MaybeLegacyCamelCased<StoredVectorLayer>,
        transformRegisteredSourceOut
      );
    default:
      // layers not owned by maps
      return layer as StoredLayer;
  }
}

function transformBaseLayerOut(layer: MaybeLegacyCamelCased<StoredLayer>) {
  const includeInFitToBounds = layer.include_in_fit_to_bounds ?? layer.includeInFitToBounds;
  const maxZoom = layer.max_zoom ?? layer.maxZoom;
  const minZoom = layer.min_zoom ?? layer.minZoom;
  return {
    id: layer.id!,
    ...(layer.alpha !== undefined && { alpha: layer.alpha }),
    ...(layer.attribution !== undefined && {
      attribution: {
        label: layer.attribution.label,
        url: layer.attribution.url,
      },
    }),
    ...(includeInFitToBounds !== undefined && {
      include_in_fit_to_bounds: includeInFitToBounds,
    }),
    ...(layer.label !== undefined && { label: layer.label }),
    ...(maxZoom !== undefined && { max_zoom: maxZoom }),
    ...(minZoom !== undefined && { min_zoom: minZoom }),
    ...(layer.parent !== undefined && { parent: layer.parent }),
    // query is returned as stored
    ...(layer.query !== undefined && { query: layer.query }),
    ...(layer.visible !== undefined && { visible: layer.visible }),
  };
}

function transformEMSVectorTileLayerOut(
  layer: MaybeLegacyCamelCased<StoredEMSVectorTileLayer>
): StoredEMSVectorTileLayer {
  const areLabelsOnTop = layer.are_labels_on_top ?? layer.areLabelsOnTop;
  return {
    ...transformBaseLayerOut(layer),
    type: LAYER_TYPE.EMS_VECTOR_TILE,
    sourceDescriptor: transformSourceOut(
      layer.sourceDescriptor
    ) as StoredEMSVectorTileLayer['sourceDescriptor'],
    ...(areLabelsOnTop !== undefined && {
      are_labels_on_top: areLabelsOnTop,
    }),
    ...(layer.locale !== undefined && { locale: layer.locale }),
    ...(layer.style && { style: transformEMSVectorTileStyleOut(layer.style) }),
  };
}

function transformHeatmapLayerOut(
  layer: MaybeLegacyCamelCased<StoredHeatmapLayer>
): StoredHeatmapLayer {
  return {
    ...transformBaseLayerOut(layer),
    type: LAYER_TYPE.HEATMAP,
    sourceDescriptor: transformSourceOut(
      layer.sourceDescriptor
    ) as StoredHeatmapLayer['sourceDescriptor'],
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
  layer: MaybeLegacyCamelCased<StoredRasterLayer>,
  transformRegisteredSourceOut: TransformRegisteredSourceOut
): StoredRasterLayer {
  return {
    ...transformBaseLayerOut(layer),
    type: LAYER_TYPE.RASTER_TILE,
    sourceDescriptor: transformSourceOut(
      layer.sourceDescriptor,
      transformRegisteredSourceOut
    ) as StoredRasterLayer['sourceDescriptor'],
  };
}

function transformVectorLayerOut(
  layer: MaybeLegacyCamelCased<StoredVectorLayer>,
  transformRegisteredSourceOut: TransformRegisteredSourceOut
): StoredVectorLayer {
  const disableTooltips = layer.disable_tooltips ?? layer.disableTooltips;
  return {
    ...transformBaseLayerOut(layer),
    type: layer.type!,
    sourceDescriptor: transformSourceOut(
      layer.sourceDescriptor,
      transformRegisteredSourceOut
    ) as StoredVectorLayer['sourceDescriptor'],
    ...(disableTooltips !== undefined && {
      disable_tooltips: disableTooltips,
    }),
    ...(Array.isArray(layer.joins) && {
      joins: layer.joins.map(transformJoinOut),
    }),
    ...(layer.style && { style: transformVectorStyleOut(layer.style) }),
  };
}

function transformJoinOut(join: MaybeLegacyCamelCased<StoredJoin>): StoredJoin {
  // Stored state is not validated, so right may be missing
  const leftField = join.left_field ?? join.leftField;
  return {
    ...(leftField !== undefined && { left_field: leftField }),
    ...(join.right && {
      right: transformSourceOut(join.right) as StoredJoin['right'],
    }),
  } as StoredJoin;
}
