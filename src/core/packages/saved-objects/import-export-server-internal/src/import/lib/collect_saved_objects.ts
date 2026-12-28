/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { Readable } from 'stream';
import {
  createConcatStream,
  createFilterStream,
  createMapStream,
  createPromiseFromStreams,
} from '@kbn/utils';
import type { SavedObjectsImportFailure } from '@kbn/core-saved-objects-common';
import type { ISavedObjectTypeRegistry, SavedObject } from '@kbn/core-saved-objects-server';
import type { AccessControlImportTransformsFactory } from '@kbn/core-saved-objects-server/src/import';
import { SavedObjectsImportError } from '../errors';
import { getNonUniqueEntries } from './get_non_unique_entries';
import { createLimitStream } from './create_limit_stream';
import type { ImportStateMap } from './types';

interface CollectSavedObjectsOptions {
  readStream: Readable;
  objectLimit: number;
  filter?: (obj: SavedObject) => boolean;
  supportedTypes: string[];
  managed?: boolean;
  typeRegistry: ISavedObjectTypeRegistry;
  createAccessControlImportTransforms?: AccessControlImportTransformsFactory;
}

export async function collectSavedObjects({
  readStream,
  objectLimit,
  filter,
  supportedTypes,
  managed,
  typeRegistry,
  createAccessControlImportTransforms,
}: CollectSavedObjectsOptions) {
  const errors: SavedObjectsImportFailure[] = [];
  const entries: Array<{ type: string; id: string }> = [];
  const importStateMap: ImportStateMap = new Map();

  const accessControlTransforms = createAccessControlImportTransforms?.(typeRegistry, errors);

  const collectedObjects: Array<SavedObject<{ title?: string }>> = await createPromiseFromStreams([
    readStream,
    createLimitStream(objectLimit),
    createFilterStream<SavedObject<{ title: string }>>((obj) => {
      entries.push({ type: obj.type, id: obj.id });
      if (supportedTypes.includes(obj.type)) {
        return true;
      }
      const { title } = obj.attributes;
      errors.push({
        id: obj.id,
        type: obj.type,
        meta: { title },
        error: {
          type: 'unsupported_type',
        },
      });
      return false;
    }),
    // An import file can hold any property. Remove `acl` and `initialAcl`, so that neither an
    // access control list nor requested access ever enters Kibana from a file. `bulkCreate` would
    // otherwise take `initialAcl` as the access that the importer requests for a new object.
    createMapStream(
      ({ acl, initialAcl, ...object }: SavedObject & { acl?: unknown; initialAcl?: unknown }) =>
        object
    ),
    ...(accessControlTransforms?.filterStream ? [accessControlTransforms.filterStream] : []),
    ...(accessControlTransforms?.mapStream ? [accessControlTransforms.mapStream] : []),
    createFilterStream<SavedObject>((obj) => (filter ? filter(obj) : true)),
    createMapStream((obj: SavedObject) => {
      importStateMap.set(`${obj.type}:${obj.id}`, {});
      for (const ref of obj.references ?? []) {
        const key = `${ref.type}:${ref.id}`;
        if (!importStateMap.has(key)) {
          importStateMap.set(key, { isOnlyReference: true });
        }
      }
      // Ensure migrations execute on every saved object
      return {
        ...obj,
        ...(!obj.migrationVersion && !obj.typeMigrationVersion ? { typeMigrationVersion: '' } : {}),
        // override any managed flag on an object with that given as an option otherwise set the default to avoid having to do that with a core migration transform
        // this is a bulk operation, applied to all objects being imported
        ...{ managed: managed ?? obj.managed ?? false },
      };
    }),
    createConcatStream([]),
  ]);

  // throw a BadRequest error if we see the same import object type/id more than once
  const nonUniqueEntries = getNonUniqueEntries(entries);
  if (nonUniqueEntries.length > 0) {
    throw SavedObjectsImportError.nonUniqueImportObjects(nonUniqueEntries);
  }

  return {
    errors,
    collectedObjects,
    importStateMap,
  };
}
