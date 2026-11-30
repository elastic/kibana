/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { toStoredTags } from '@kbn/as-code-shared-transforms';
import type { SavedObjectsResolveResponse } from '@kbn/core-saved-objects-api-server';
import type { MapCrudTypes } from '../../common/content_management';
import { MAP_API_VERSION, MAP_SAVED_OBJECT_TYPE, MAPS_API_PATH } from '../../common/constants';
import { getHttp } from '../kibana_services';
import type { MapReadResponseBody } from '../../server/api/read';

export type ReadBodyWithResolve = MapReadResponseBody & {
  resolve: {
    outcome: SavedObjectsResolveResponse['outcome'] | undefined;
    aliasTargetId: SavedObjectsResolveResponse['alias_target_id'];
    aliasPurpose: SavedObjectsResolveResponse['alias_purpose'];
  };
};

export const mapsClient = {
  get: async (id: string): Promise<ReadBodyWithResolve> => {
    const { body, response } = await getHttp().get<MapReadResponseBody>(
      `${MAPS_API_PATH}/${encodeURIComponent(id)}`,
      { version: MAP_API_VERSION, asResponse: true }
    );
    return {
      ...body,
      resolve: {
        outcome: response?.headers.get('kbn-resolve-outcome') ?? undefined,
        aliasTargetId: response?.headers.get('kbn-resolve-alias-target-id') ?? undefined,
        aliasPurpose: response?.headers.get('kbn-resolve-purpose') ?? undefined,
      },
    } as ReadBodyWithResolve;
  },
};

/**
 * Converts the read response to the legacy content management get shape
 * expected by the visualizations plugin client contract.
 */
export function toVisualizationGetOut({ id, data, meta, resolve }: ReadBodyWithResolve) {
  const { tags, ...attributes } = data;
  return {
    item: {
      id,
      type: MAP_SAVED_OBJECT_TYPE,
      attributes,
      references: toStoredTags({ tags }).references,
      managed: meta.managed,
    },
    meta: resolve,
  } as MapCrudTypes['GetOut'];
}
