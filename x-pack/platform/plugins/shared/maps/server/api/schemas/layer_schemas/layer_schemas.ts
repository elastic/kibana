/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z, lazySchema } from '@kbn/zod';
import { querySchema } from '@kbn/es-query-server';
import { LAYER_TYPE } from '../../../../common';
import { zoomSchema } from '../zoom_schema';
import {
  EMSFileSourceSchema,
  EMSTMSSourceSchema,
  TiledSingleLayerVectorSourceSchema,
  WMSSourceSchema,
  XYZTMSSourceSchema,
  kibanaTilemapSourceSchema,
} from '../source_schemas/source_schemas';
import { joinSourceSchema } from '../source_schemas/es_join_source_schemas';
import { EMSVectorTileStyleSchema, heatmapStyleSchema } from '../style_schemas/style_schemas';
import { vectorStyleSchema } from '../style_schemas/vector_style_schemas/vector_style_schemas';
import {
  ESGeoGridSourceSchema,
  ESGeoLineSourceSchema,
  ESPewPewSourceSchema,
} from '../source_schemas/es_agg_source_schemas';
import { ESQLSourceSchema, ESSearchSourceSchema } from '../source_schemas/es_source_schemas';
import { getSourceSchemasForLayerTypes } from '../../../source_registry/source_registry';

/**
 * Source schemas are strict discriminated unions, but registered sources are only known at runtime.
 * Layer schemas are typed with a generic source so any source type can be typed.
 */
type GenericSourceSchema = z.ZodType<{ type: string; [key: string]: unknown }>;

export const attributionSchema = lazySchema(() =>
  z
    .object({
      label: z.string(),
      url: z.url(),
    })
    .strict()
);

const layerSchema = lazySchema(() =>
  z
    .object({
      alpha: z.number().min(0).max(1).default(0.75).optional().meta({
        description: 'Layer opacity',
      }),
      attribution: attributionSchema.optional(),
      id: z.string(),
      include_in_fit_to_bounds: z.boolean().default(false).optional().meta({
        description: 'Set to false to exclude layer in fit to bounds computation',
      }),
      label: z.string().optional().meta({
        description: 'Layer name displayed in UI',
      }),
      max_zoom: zoomSchema.optional().meta({
        description:
          'Layer visibility max zoom level. Layer displayed when map zoom level is less than or equal to max_zoom. When both max_zoom and min_zoom are provided, layer is displayed when map zoom level is between max_zoom and min_zoom.',
      }),
      min_zoom: zoomSchema.optional().meta({
        description:
          'Layer visibility min zoom level. Layer displayed when map zoom level is greater than or equal to min_zoom.  When both max_zoom and min_zoom are provided, layer is displayed when map zoom level is between max_zoom and min_zoom.',
      }),
      parent: z.string().optional().meta({
        description:
          'Layers can be organized in a hierically for easy management in the UI. Use parent to specfify the id of LAYER_GROUP that contains this layer',
      }),
      query: querySchema.optional(),
      visible: z.boolean().default(true).optional().meta({
        description: `When set to false, layer will appear in legend as 'hidden' and no load data`,
      }),
    })
    .strict()
);

export const getEMSVectorTileLayerSchema = () =>
  layerSchema
    .extend({
      are_labels_on_top: z.boolean().optional().meta({
        description:
          'Set to true to display labels on top of all layers regardless of layer ordering',
      }),
      locale: z.string().optional(),
      // TODO: rename sourceDescriptor to source once all schema changes are complete
      sourceDescriptor: EMSTMSSourceSchema,
      style: EMSVectorTileStyleSchema.optional(),
      type: z.literal(LAYER_TYPE.EMS_VECTOR_TILE),
    })
    .strict();

export const getHeatmapLayerSchema = () =>
  layerSchema
    .extend({
      // TODO: rename sourceDescriptor to source once all schema changes are complete
      sourceDescriptor: ESGeoGridSourceSchema,
      style: heatmapStyleSchema.optional(),
      type: z.literal(LAYER_TYPE.HEATMAP),
    })
    .strict();

export const layerGroupSchema = lazySchema(() =>
  layerSchema
    .extend({
      label: z.string(),
      type: z.literal(LAYER_TYPE.LAYER_GROUP),
      visible: z.boolean(),
    })
    .strict()
);

export const getRasterLayerSchema = () =>
  layerSchema
    .extend({
      // TODO: rename sourceDescriptor to source once all schema changes are complete
      sourceDescriptor: z.discriminatedUnion('type', [
        kibanaTilemapSourceSchema,
        WMSSourceSchema,
        XYZTMSSourceSchema,
        ...getSourceSchemasForLayerTypes([LAYER_TYPE.RASTER_TILE]),
      ]) as unknown as GenericSourceSchema,
      type: z.literal(LAYER_TYPE.RASTER_TILE),
    })
    .strict();

export const getJoinSchema = () =>
  z
    .object({
      left_field: z.string().optional(),
      right: joinSourceSchema,
    })
    .strict();

export const getVectorLayerSchema = () =>
  layerSchema
    .extend({
      disable_tooltips: z.boolean().default(false).optional().meta({
        description: 'Set to true to disable tooltip for layer features',
      }),
      joins: z.array(getJoinSchema()).optional(),
      // TODO: rename sourceDescriptor to source once all schema changes are complete
      sourceDescriptor: z.discriminatedUnion('type', [
        EMSFileSourceSchema,
        TiledSingleLayerVectorSourceSchema,
        ESGeoGridSourceSchema,
        ESGeoLineSourceSchema,
        ESPewPewSourceSchema,
        ESSearchSourceSchema,
        ESQLSourceSchema,
        ...(getSourceSchemasForLayerTypes([
          LAYER_TYPE.BLENDED_VECTOR,
          LAYER_TYPE.GEOJSON_VECTOR,
          LAYER_TYPE.MVT_VECTOR,
        ]) as unknown as GenericSourceSchema),
      ]),
      style: vectorStyleSchema.optional(),
      type: z.union([
        z.literal(LAYER_TYPE.BLENDED_VECTOR),
        z.literal(LAYER_TYPE.GEOJSON_VECTOR),
        z.literal(LAYER_TYPE.MVT_VECTOR),
      ]),
    })
    .strict();

export const getLayersSchema = () =>
  z.union([
    getEMSVectorTileLayerSchema(),
    getHeatmapLayerSchema(),
    layerGroupSchema,
    getRasterLayerSchema(),
    getVectorLayerSchema(),
    z.object({}).loose(),
  ]);
