/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ISavedObjectsRepository } from '@kbn/core/server';
import { watchlistEntitySourceTypeName } from './entity_source_type';

const PAGE_SIZE = 1000;

/**
 * Returns the ids of the API keys that Watchlist entity sources use, across all spaces. The id is
 * stored unencrypted next to the encrypted key.
 */
export const getEntitySourceApiKeyIds = async (
  repository: Pick<ISavedObjectsRepository, 'createPointInTimeFinder'>
): Promise<Set<string>> => {
  const ids = new Set<string>();
  const finder = repository.createPointInTimeFinder<{ apiKeyId?: string | null }>({
    type: watchlistEntitySourceTypeName,
    namespaces: ['*'],
    perPage: PAGE_SIZE,
    fields: ['apiKeyId'],
  });

  try {
    for await (const { saved_objects: sources } of finder.find()) {
      sources.forEach(({ attributes }) => {
        if (attributes.apiKeyId) {
          ids.add(attributes.apiKeyId);
        }
      });
    }
  } finally {
    await finder.close();
  }

  return ids;
};
