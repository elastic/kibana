/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SavedObjectsResolveResponse } from '@kbn/core-saved-objects-api-server';
import { MAP_API_VERSION, MAPS_API_PATH } from '../../common/constants';
import { getHttp } from '../kibana_services';
import type { MapReadResponseBody } from '../../server/api/read';
import type { MapCreateRequestBody, MapCreateResponseBody } from '../../server/api/create';
import type { MapUpdateRequestBody, MapUpdateResponseBody } from '../../server/api/update';
import type { MapSearchRequestParams, MapSearchResponseBody } from '../../server/api/search';

export interface MapResolve {
  outcome: SavedObjectsResolveResponse['outcome'] | undefined;
  aliasTargetId: SavedObjectsResolveResponse['alias_target_id'];
  aliasPurpose: SavedObjectsResolveResponse['alias_purpose'];
}

export type ReadBodyWithResolve = MapReadResponseBody & { resolve: MapResolve };

export const mapsLibraryClient = {
  search: async (params: MapSearchRequestParams = {}): Promise<MapSearchResponseBody> => {
    return await getHttp().get<MapSearchResponseBody>(MAPS_API_PATH, {
      version: MAP_API_VERSION,
      query: params,
    });
  },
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
  create: async (data: MapCreateRequestBody): Promise<MapCreateResponseBody> => {
    return await getHttp().post<MapCreateResponseBody>(MAPS_API_PATH, {
      version: MAP_API_VERSION,
      body: JSON.stringify(data),
    });
  },
  update: async (id: string, data: MapUpdateRequestBody): Promise<MapUpdateResponseBody> => {
    return await getHttp().put<MapUpdateResponseBody>(
      `${MAPS_API_PATH}/${encodeURIComponent(id)}`,
      {
        version: MAP_API_VERSION,
        body: JSON.stringify(data),
      }
    );
  },
  delete: async (id: string): Promise<void> => {
    await getHttp().delete(`${MAPS_API_PATH}/${encodeURIComponent(id)}`, {
      version: MAP_API_VERSION,
    });
  },
};
