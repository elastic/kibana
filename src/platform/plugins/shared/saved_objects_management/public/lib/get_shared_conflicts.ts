/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { chunk } from 'lodash';
import type { HttpStart } from '@kbn/core/public';
import { bulkGetObjects } from './bulk_get_objects';
import type { FailedImportConflict } from './resolve_import_errors';

const ALL_SPACES_ID = '*';
const BULK_GET_CHUNK_SIZE = 1000;

/**
 * An existing object is shared if it belongs to more than one space, or to all spaces.
 * Spaces the user cannot access are still counted: the server redacts them to '?'.
 */
const isShared = (namespaces: string[] = []) =>
  namespaces.length > 1 || namespaces.includes(ALL_SPACES_ID);

/**
 * Returns the conflicts whose existing object (the one that would be overwritten) is shared with other spaces.
 * If the lookup fails, no conflicts are returned so the import carries on as before.
 */
export const getSharedConflicts = async (
  http: HttpStart,
  conflicts: FailedImportConflict[]
): Promise<FailedImportConflict[]> => {
  if (conflicts.length === 0) {
    return [];
  }

  const getDestination = ({ obj, error }: FailedImportConflict) => ({
    type: obj.type,
    id: (error.type === 'conflict' && error.destinationId) || obj.id,
  });

  try {
    const sharedKeys = new Set<string>();
    for (const batch of chunk(conflicts.map(getDestination), BULK_GET_CHUNK_SIZE)) {
      const results = await bulkGetObjects(http, batch);
      for (const { type, id, error, namespaces } of results) {
        if (!error && isShared(namespaces)) {
          sharedKeys.add(`${type}:${id}`);
        }
      }
    }
    return conflicts.filter((conflict) => {
      const { type, id } = getDestination(conflict);
      return sharedKeys.has(`${type}:${id}`);
    });
  } catch (e) {
    return [];
  }
};
