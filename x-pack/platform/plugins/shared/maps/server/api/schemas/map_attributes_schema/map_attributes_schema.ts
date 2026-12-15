/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z, lazySchema } from '@kbn/zod';
import { dataViewSpecSchema } from '@kbn/as-code-data-views-schema';
import { asCodeFilterSchema } from '@kbn/as-code-filters-schema';
import { querySchema, timeRangeSchema } from '@kbn/es-query-server';
import { refreshIntervalSchema } from '@kbn/data-service-server';
import { layersSchema } from '../layer_schemas';
import { settingsSchema } from './settings_schema';
import { zoomSchema } from '../zoom_schema';

export const mapCenterSchema = lazySchema(() =>
  z
    .object({
      lat: z.number(),
      lon: z.number(),
    })
    .strict()
);

/**
 * Ad hoc data views use the as-code inline data view spec.
 * `id` is added because layers reference ad hoc data views by id.
 */
export const adhocDataViewSchema = lazySchema(() =>
  dataViewSpecSchema.extend({
    id: z.string().meta({
      description: 'Id of the ad hoc data view. Layers reference the data view by this id.',
    }),
  })
);

export const mapAttributesSchema = lazySchema(() =>
  z
    .object({
      adHocDataViews: z.array(adhocDataViewSchema).optional(),
      center: mapCenterSchema.optional(),
      description: z.string().optional(),
      filters: z.array(asCodeFilterSchema).optional(),
      isLayerTOCOpen: z.boolean().default(true).optional().meta({
        description: 'Set to false to display map with collapsed legend.',
      }),
      layers: z.array(layersSchema).default([]).optional().meta({
        description: 'Map layers. When not provided, map contain configured base map.',
      }),
      openTOCDetails: z
        .array(
          z.string().meta({
            description: 'Add layer id to array to expand layer details in legend',
          })
        )
        .optional(),
      query: querySchema.optional(),
      refreshInterval: refreshIntervalSchema.optional(),
      settings: settingsSchema.optional(),
      timeFilters: timeRangeSchema.optional(),
      title: z.string(),
      zoom: zoomSchema.optional(),
    })
    .strict()
);
