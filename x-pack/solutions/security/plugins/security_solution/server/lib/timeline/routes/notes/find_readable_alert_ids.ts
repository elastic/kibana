/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient } from '@kbn/core/server';
import { transformError } from '@kbn/securitysolution-es-utils';

/**
 * Returns the subset of `alertIds` the client can read in `index`.
 * A user without read access to the index gets an empty set rather than an error.
 */
export const findReadableAlertIds = async ({
  esClient,
  index,
  alertIds,
}: {
  esClient: ElasticsearchClient;
  index: string;
  alertIds: readonly string[];
}): Promise<Set<string>> => {
  try {
    const { hits } = await esClient.search({
      index,
      query: { ids: { values: [...alertIds] } },
      size: alertIds.length,
      _source: false,
      track_total_hits: false,
      ignore_unavailable: true,
      allow_partial_search_results: false,
    });
    return new Set(hits.hits.flatMap(({ _id }) => (_id ? [_id] : [])));
  } catch (err) {
    if (transformError(err).statusCode === 403) {
      return new Set();
    }
    throw err;
  }
};
