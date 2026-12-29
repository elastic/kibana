/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  SavedObjectsClientContract,
  SavedObjectsFindResult,
} from '@kbn/core-saved-objects-api-server';
import { escapeKuery } from '@kbn/es-query';

/** Finds the saved objects of the given type whose `attributes.id` is one of the given ids. */
export const findSavedObjectsByAttributeIds = async <T>(
  soClient: SavedObjectsClientContract,
  type: string,
  ids: string[],
  namespace?: string
): Promise<Array<SavedObjectsFindResult<T>>> => {
  if (ids.length === 0) {
    return [];
  }

  const response = await soClient.find<T>({
    type,
    page: 1,
    perPage: ids.length,
    filter: `${type}.attributes.id:(${ids.map((id) => escapeKuery(id)).join(' or ')})`,
    ...(namespace && { namespaces: [namespace] }),
  });

  return response.saved_objects;
};
