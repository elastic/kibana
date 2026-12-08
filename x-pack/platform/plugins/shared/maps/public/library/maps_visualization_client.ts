/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { toAsCodeTags, toStoredTags } from '@kbn/as-code-shared-transforms';
import type { BasicVisualizationClient } from '@kbn/visualizations-plugin/public';
import type { MapAttributes } from '../../server';
import { MAP_SAVED_OBJECT_TYPE } from '../../common/constants';
import { mapsLibraryClient } from './maps_library_client';

/**
 * Adapts the library API to the client the Visualize listing uses.
 */
export const mapsVisualizationClient: Pick<
  BasicVisualizationClient<typeof MAP_SAVED_OBJECT_TYPE, MapAttributes>,
  'get' | 'update' | 'delete'
> = {
  get: async (id: string) => {
    const { data, meta, resolve } = await mapsLibraryClient.get(id);
    const { tags, ...attributes } = data;
    return {
      item: {
        id,
        type: MAP_SAVED_OBJECT_TYPE,
        attributes,
        references: toStoredTags({ tags }).references,
        managed: meta.managed,
      },
      meta: { ...resolve, outcome: resolve.outcome ?? 'exactMatch' },
    };
  },
  update: async ({ id, data, options }) => {
    const {
      id: updatedId,
      data: updated,
      meta,
    } = await mapsLibraryClient.update(id, {
      ...(data as MapAttributes),
      ...toAsCodeTags(options?.references),
    });
    const { tags, ...attributes } = updated;
    return {
      item: {
        id: updatedId,
        type: MAP_SAVED_OBJECT_TYPE,
        attributes,
        references: toStoredTags({ tags }).references,
        managed: meta.managed,
      },
    };
  },
  delete: async (id: string) => {
    await mapsLibraryClient.delete(id);
    return { success: true };
  },
};
