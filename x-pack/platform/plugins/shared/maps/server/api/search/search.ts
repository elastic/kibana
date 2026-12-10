/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getMeta } from '@kbn/as-code-shared-schemas';
import { toAsCodeTags } from '@kbn/as-code-shared-transforms';
import { findWithTagFilter } from '@kbn/as-code-utils';
import type { SavedObjectsClientContract } from '@kbn/core/server';
import { MAP_SAVED_OBJECT_TYPE } from '../../../common';
import type { StoredMapAttributes } from '../../saved_objects/types';
import type { MapSearchRequestParams, MapSearchResponseBody } from './types';

export async function search(
  savedObjectsClient: SavedObjectsClientContract,
  searchParams: MapSearchRequestParams
): Promise<MapSearchResponseBody> {
  const soResponse = await findWithTagFilter<StoredMapAttributes>(
    savedObjectsClient,
    {
      type: MAP_SAVED_OBJECT_TYPE,
      searchFields: ['title^3', 'description'],
      fields: ['description', 'title'],
      search: searchParams.query,
      perPage: searchParams.per_page,
      page: searchParams.page,
      defaultSearchOperator: 'AND',
    },
    searchParams
  );

  return {
    data: soResponse.saved_objects.map((so) => {
      const { description, title } = so.attributes;
      return {
        id: so.id,
        data: {
          ...(description && { description }),
          title: title ?? '',
          ...toAsCodeTags(so.references),
        },
        meta: getMeta(so),
      };
    }),
    meta: { page: soResponse.page, per_page: soResponse.per_page, total: soResponse.total },
  };
}
