/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SavedObjectsClientContract } from '@kbn/core-saved-objects-api-server';
import type { TagCount } from '../../domain/models';

interface AggsResponse {
  tagsAggs: {
    buckets: Array<{
      key: string;
      doc_count: number;
    }>;
  };
}

/** Returns the tags used by the saved objects of the given type, with their usage count. */
export const findSavedObjectTagCounts = async (
  soClient: SavedObjectsClientContract,
  type: string,
  size: number
): Promise<TagCount[]> => {
  const response = await soClient.find<{ tags: string[] }, AggsResponse>({
    type,
    perPage: 0,
    aggs: { tagsAggs: { terms: { field: `${type}.attributes.tags`, size } } },
  });

  return (
    response.aggregations?.tagsAggs?.buckets?.map(({ key, doc_count: count }) => ({
      tag: key,
      count,
    })) ?? []
  );
};
