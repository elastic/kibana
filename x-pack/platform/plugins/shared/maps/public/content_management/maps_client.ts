/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import { toStoredTags } from '@kbn/as-code-shared-transforms';
import type { SearchQuery } from '@kbn/content-management-plugin/common';
import type { ContentManagementPublicStart } from '@kbn/content-management-plugin/public';
import type { VisualizationClient } from '@kbn/visualizations-plugin/public/vis_types/vis_type_alias_registry';

import type { MapCrudTypes } from '../../common/content_management';
import { CONTENT_ID as contentTypeId } from '../../common/content_management';
import { MAP_API_VERSION, MAPS_API_PATH } from '../../common/constants';
import { getContentManagement, getHttp } from '../kibana_services';
import type { MapAttributes } from '../../server';
import type { MapReadResponseBody } from '../../server/api/read';
import { MAP_SAVED_OBJECT_TYPE } from '../../common/constants';

export function getMapClient(
  cm: ContentManagementPublicStart = getContentManagement()
): VisualizationClient<'map', MapAttributes> {
  const get = async (id: string) => {
    const { body, response } = await getHttp().get<MapReadResponseBody>(
      `${MAPS_API_PATH}/${encodeURIComponent(id)}`,
      { version: MAP_API_VERSION, asResponse: true }
    );
    const { tags, ...attributes } = body.data;
    return {
      item: {
        id: body.id,
        type: MAP_SAVED_OBJECT_TYPE,
        attributes,
        references: toStoredTags({ tags }).references,
        managed: body.meta.managed,
      },
      meta: {
        outcome: response?.headers.get('kbn-resolve-outcome') ?? undefined,
        aliasTargetId: response?.headers.get('kbn-resolve-alias-target-id') ?? undefined,
        aliasPurpose: response?.headers.get('kbn-resolve-purpose') ?? undefined,
      },
    } as MapCrudTypes['GetOut'];
  };

  const create = async ({ data, options }: Omit<MapCrudTypes['CreateIn'], 'contentTypeId'>) => {
    const res = await cm.client.create<MapCrudTypes['CreateIn'], MapCrudTypes['CreateOut']>({
      contentTypeId,
      data,
      options,
    });
    return res;
  };

  const update = async ({ id, data, options }: Omit<MapCrudTypes['UpdateIn'], 'contentTypeId'>) => {
    const res = await cm.client.update<MapCrudTypes['UpdateIn'], MapCrudTypes['UpdateOut']>({
      contentTypeId,
      id,
      data,
      options,
    });
    return res;
  };

  const deleteMap = async (id: string) => {
    return await cm.client.delete<MapCrudTypes['DeleteIn'], MapCrudTypes['DeleteOut']>({
      contentTypeId,
      id,
    });
  };

  const search = async (query: SearchQuery = {}, options?: MapCrudTypes['SearchOptions']) => {
    return cm.client.search<MapCrudTypes['SearchIn'], MapCrudTypes['SearchOut']>({
      contentTypeId,
      query,
      options,
    });
  };

  return {
    get,
    create,
    update,
    delete: deleteMap,
    search,
  } as VisualizationClient<'map', MapAttributes>;
}
