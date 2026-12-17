/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { z } from '@kbn/zod';
import type {
  attributionSchema,
  getEMSVectorTileLayerSchema,
  getHeatmapLayerSchema,
  getJoinSchema,
  layerGroupSchema,
  getRasterLayerSchema,
  getVectorLayerSchema,
  AnySourceSchema,
} from './layer_schemas';

export type Attribution = z.output<typeof attributionSchema>;
export type StoredEMSVectorTileLayer = z.output<ReturnType<typeof getEMSVectorTileLayerSchema>>;
export type StoredHeatmapLayer = z.output<ReturnType<typeof getHeatmapLayerSchema>>;
export type StoredJoin = z.output<ReturnType<typeof getJoinSchema>>;
export type StoredLayerGroup = z.output<typeof layerGroupSchema>;
export type StoredRasterLayer = z.output<ReturnType<typeof getRasterLayerSchema>>;
export type StoredVectorLayer = z.output<ReturnType<typeof getVectorLayerSchema>>;
export type AnySourceDescriptor = z.output<AnySourceSchema>;
export type StoredLayer =
  | StoredEMSVectorTileLayer
  | StoredHeatmapLayer
  | StoredLayerGroup
  | StoredRasterLayer
  | StoredVectorLayer;
