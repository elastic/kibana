/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type {
  ISavedObjectsAccessRulesExtension,
  SavedObject,
  SavedObjectsAccessRuleWriteOperation,
  SavedObjectsRawDocSource,
} from '@kbn/core-saved-objects-server';
import { SavedObjectsErrorHelpers } from '@kbn/core-saved-objects-server';
import type { ApiExecutionContext } from '../apis/types';
import { getSavedObjectFromSource, isMgetDoc } from '../apis/utils';

type ObjectCheck = (objects: SavedObject[]) => Promise<boolean[]>;

/** Runs `check` on the entries that are defined and selected, in one batch; other entries are allowed. */
const checkObjects = async (
  objects: Array<SavedObject | undefined>,
  isSubject: (type: string) => boolean,
  check: ObjectCheck
): Promise<boolean[]> => {
  const allowed: boolean[] = new Array(objects.length).fill(true);
  const toCheck: Array<{ index: number; object: SavedObject }> = [];
  objects.forEach((object, index) => {
    if (object && isSubject(object.type)) {
      toCheck.push({ index, object });
    }
  });
  if (toCheck.length === 0) {
    return allowed;
  }

  const checked = await check(toCheck.map(({ object }) => object));
  toCheck.forEach(({ index }, position) => {
    allowed[index] = checked[position] === true;
  });
  return allowed;
};

/**
 * Runs the `canRead` rules of the given objects in one batch and returns, per object, whether it
 * may be read. Objects of types without read rules, and `undefined` entries, are always allowed.
 */
export const checkReadableObjects = async ({
  accessRulesExtension,
  objects,
  namespace,
}: {
  accessRulesExtension: ISavedObjectsAccessRulesExtension | undefined;
  objects: Array<SavedObject | undefined>;
  namespace: string | undefined;
}): Promise<boolean[]> => {
  if (!accessRulesExtension) {
    return new Array(objects.length).fill(true);
  }
  return checkObjects(
    objects,
    (type) => accessRulesExtension.hasReadRules(type),
    (toCheck) => accessRulesExtension.canRead({ objects: toCheck, namespace })
  );
};

/**
 * Runs the `canWrite` rules of the given stored objects in one batch and returns, per object,
 * whether it may be written. Objects of types without write rules, and `undefined` entries (objects
 * that are not stored yet), are always allowed.
 */
export const checkWritableObjects = async ({
  accessRulesExtension,
  operation,
  objects,
  namespace,
}: {
  accessRulesExtension: ISavedObjectsAccessRulesExtension | undefined;
  operation: SavedObjectsAccessRuleWriteOperation;
  objects: Array<SavedObject | undefined>;
  namespace: string | undefined;
}): Promise<boolean[]> => {
  if (!accessRulesExtension) {
    return new Array(objects.length).fill(true);
  }
  return checkObjects(
    objects,
    (type) => accessRulesExtension.hasWriteRules(type),
    (toCheck) => accessRulesExtension.canWrite({ operation, objects: toCheck, namespace })
  );
};

/** Throws a not found error when the write rule of the stored object's type denies it. */
export const assertWritable = async (params: {
  accessRulesExtension: ISavedObjectsAccessRulesExtension | undefined;
  operation: SavedObjectsAccessRuleWriteOperation;
  object: SavedObject | undefined;
  namespace: string | undefined;
}): Promise<void> => {
  const { accessRulesExtension, operation, object, namespace } = params;
  const [allowed] = await checkWritableObjects({
    accessRulesExtension,
    operation,
    objects: [object],
    namespace,
  });
  if (!allowed && object) {
    throw SavedObjectsErrorHelpers.createGenericNotFoundError(object.type, object.id);
  }
};

/** Converts a stored raw document to the object handed to write rules: migrated, not decrypted. */
export const toStoredObject = (
  { registry, helpers }: Pick<ApiExecutionContext, 'registry' | 'helpers'>,
  type: string,
  id: string,
  doc: { _seq_no?: number; _primary_term?: number; _source: SavedObjectsRawDocSource }
): SavedObject =>
  helpers.migration.migrateStorageDocument(
    getSavedObjectFromSource(registry, type, id, doc)
  ) as SavedObject;

type LoaderContext = Pick<
  ApiExecutionContext,
  'registry' | 'helpers' | 'client' | 'serializer' | 'extensions'
>;
type ObjectToLoad = { type: string; id: string; namespace: string | undefined } | undefined;

/** Loads, in at most one `mget`, the stored version of the entries whose type is selected. */
const loadStoredObjects = async (
  context: LoaderContext,
  objects: ObjectToLoad[],
  isSubject: (type: string) => boolean
): Promise<Array<SavedObject | undefined>> => {
  const { client, serializer, helpers } = context;
  const stored: Array<SavedObject | undefined> = new Array(objects.length).fill(undefined);
  const toLoad = objects.flatMap((object, index) =>
    object && isSubject(object.type) ? [{ ...object, index }] : []
  );
  if (toLoad.length === 0) {
    return stored;
  }

  const { body } = await client.mget<SavedObjectsRawDocSource>(
    {
      docs: toLoad.map(({ type, id, namespace }) => ({
        _id: serializer.generateRawId(namespace, type, id),
        _index: helpers.common.getIndexForType(type),
      })),
    },
    { ignore: [404], meta: true }
  );
  toLoad.forEach(({ type, id, index }, position) => {
    const doc = body.docs?.[position];
    if (isMgetDoc(doc) && doc.found && doc._source) {
      stored[index] = toStoredObject(
        context,
        type,
        id,
        doc as { _seq_no?: number; _primary_term?: number; _source: SavedObjectsRawDocSource }
      );
    }
  });
  return stored;
};

/**
 * Loads the stored version of the given objects whose type declares write rules, for operations
 * that do not otherwise read the full stored document. Returns `undefined` for entries that are
 * `undefined`, not subject to write rules, or do not exist.
 */
export const loadStoredObjectsForWriteRules = async (
  context: LoaderContext,
  objects: ObjectToLoad[]
): Promise<Array<SavedObject | undefined>> => {
  const accessRulesExtension = context.extensions?.accessRulesExtension;
  return accessRulesExtension
    ? loadStoredObjects(context, objects, (type) => accessRulesExtension.hasWriteRules(type))
    : new Array(objects.length).fill(undefined);
};

/**
 * Loads the stored version of the given objects whose type declares read rules, for read
 * operations that do not otherwise load full objects. Same contract as the write variant.
 */
export const loadStoredObjectsForReadRules = async (
  context: LoaderContext,
  objects: ObjectToLoad[]
): Promise<Array<SavedObject | undefined>> => {
  const accessRulesExtension = context.extensions?.accessRulesExtension;
  return accessRulesExtension
    ? loadStoredObjects(context, objects, (type) => accessRulesExtension.hasReadRules(type))
    : new Array(objects.length).fill(undefined);
};
