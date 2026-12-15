/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient } from '@kbn/core/server';
import { isResponseError } from '@kbn/es-errors';

export interface SemanticSearchAvailabilityParams {
  /** Needs `view_index_metadata` on `index` and `monitor_inference`, as the internal user has. */
  readonly esClient: ElasticsearchClient;
  readonly index: string | string[];
  /** Full path of the `semantic_text` field. */
  readonly field: string;
}

const inferenceEndpointExists = async (
  esClient: ElasticsearchClient,
  inferenceId: string
): Promise<boolean> => {
  try {
    await esClient.inference.get({ inference_id: inferenceId });
    return true;
  } catch (error) {
    if (isResponseError(error) && error.statusCode === 404) {
      return false;
    }
    throw error;
  }
};

/** Whether every inference endpoint that `field` searches with across `index` exists. */
export const isSemanticSearchAvailable = async ({
  esClient,
  index,
  field,
}: SemanticSearchAvailabilityParams): Promise<boolean> => {
  const fieldMappings = await esClient.indices.getFieldMapping({
    index,
    fields: field,
    ignore_unavailable: true,
    allow_no_indices: true,
  });
  const inferenceIds = new Set(
    Object.values(fieldMappings).flatMap(({ mappings }) =>
      Object.values(mappings[field]?.mapping ?? {}).flatMap((property) => {
        if (property?.type !== 'semantic_text') {
          return [];
        }
        return property.search_inference_id ?? property.inference_id ?? [];
      })
    )
  );
  const exists = await Promise.all(
    [...inferenceIds].map((inferenceId) => inferenceEndpointExists(esClient, inferenceId))
  );
  return exists.every(Boolean);
};
