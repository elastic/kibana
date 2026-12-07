/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { UserContentCommonSchema } from '@kbn/content-management-table-list-view-common';
import type { TableListViewFindItemsFn } from '@kbn/content-list-provider-client';
import { toStoredTags } from '@kbn/as-code-shared-transforms';
import type { MapSearchResponseBody } from '../../../server/api/search';

import { MAP_SAVED_OBJECT_TYPE } from '../../../common/constants';
import { mapsLibraryClient } from '../../library';

export interface MapUserContent extends UserContentCommonSchema {
  type: string;
  attributes: {
    title: string;
    description?: string;
  };
}

const toContentListItem = (item: MapSearchResponseBody['data'][number]): MapUserContent => {
  const { description, tags, title } = item.data;
  return {
    id: item.id,
    type: MAP_SAVED_OBJECT_TYPE,
    updatedAt: item.meta.updated_at!,
    managed: item.meta.managed,
    references: toStoredTags({ tags }).references,
    attributes: { title, description },
  };
};

export const findItems: TableListViewFindItemsFn = async (
  searchTerm,
  { listingLimit: limit, references, referencesToExclude } = {}
) => {
  const included = references?.map(({ id }) => id);
  const excluded = referencesToExclude?.map(({ id }) => id);

  try {
    const { data, meta } = await mapsLibraryClient.search({
      ...(searchTerm ? { query: `${searchTerm}*` } : {}),
      per_page: limit,
      ...(included?.length ? { tags: included } : {}),
      ...(excluded?.length ? { excluded_tags: excluded } : {}),
    });

    return {
      hits: data.map(toContentListItem),
      total: meta.total,
    };
  } catch {
    return { total: 0, hits: [] };
  }
};
