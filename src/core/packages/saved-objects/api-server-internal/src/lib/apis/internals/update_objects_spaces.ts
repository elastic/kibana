/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import pMap from 'p-map';
import type { estypes } from '@elastic/elasticsearch';
import { intersection } from 'lodash';

import type { Logger } from '@kbn/logging';
import { isNotFoundFromUnsupportedServer } from '@kbn/core-elasticsearch-server-internal';
import {
  isLeft,
  isRight,
  left,
  right,
  type Either,
  type SavedObjectsUpdateObjectsSpacesObject,
  type SavedObjectsUpdateObjectsSpacesOptions,
  type SavedObjectsUpdateObjectsSpacesResponse,
  type SavedObjectsUpdateObjectsSpacesResponseObject,
} from '@kbn/core-saved-objects-api-server';
import type {
  SavedObject,
  AuthorizeObjectWithExistingSpaces,
  ISavedObjectsAccessRulesExtension,
  ISavedObjectsSecurityExtension,
  ISavedObjectTypeRegistry,
  ISavedObjectsSerializer,
  SavedObjectsRawDoc,
  SavedObjectsRawDocSource,
} from '@kbn/core-saved-objects-server';
import { ALL_NAMESPACES_STRING } from '@kbn/core-saved-objects-utils-server';
import { SavedObjectsErrorHelpers, type DecoratedError } from '@kbn/core-saved-objects-server';
import type { IndexMapping } from '@kbn/core-saved-objects-base-server-internal';
import {
  getBulkOperationError,
  getExpectedVersionProperties,
  isMgetDoc,
  rawDocExistsInNamespace,
} from '../utils';
import { DEFAULT_REFRESH_SETTING } from '../../constants';
import { checkWritableObjects } from '../../access_rules/object_checks';
import type { RepositoryEsClient } from '../../repository_es_client';
import {
  deleteLegacyUrlAliases,
  type DeleteLegacyUrlAliasesParams,
} from './delete_legacy_url_aliases';

/**
 * Parameters for the updateObjectsSpaces function.
 *
 * @internal
 */
export interface UpdateObjectsSpacesParams {
  mappings: IndexMapping;
  registry: ISavedObjectTypeRegistry;
  allowedTypes: string[];
  client: RepositoryEsClient;
  serializer: ISavedObjectsSerializer;
  logger: Logger;
  getIndexForType: (type: string) => string;
  securityExtension: ISavedObjectsSecurityExtension | undefined;
  accessRulesExtension?: ISavedObjectsAccessRulesExtension;
  /** Converts a stored raw document to the object handed to write rules. */
  toStoredObject?: (type: string, id: string, doc: SavedObjectsRawDoc) => SavedObject;
  objects: SavedObjectsUpdateObjectsSpacesObject[];
  spacesToAdd: string[];
  spacesToRemove: string[];
  options?: SavedObjectsUpdateObjectsSpacesOptions;
}

type ObjectToDeleteAliasesFor = Pick<
  DeleteLegacyUrlAliasesParams,
  'type' | 'id' | 'namespaces' | 'deleteBehavior'
>;

const MAX_CONCURRENT_ALIAS_DELETIONS = 10;

function isMgetError(doc?: estypes.MgetResponseItem<unknown>): doc is estypes.MgetMultiGetError {
  return Boolean(doc && 'error' in doc);
}

/**
 * Gets all references and transitive references of the given objects. Ignores any object and/or reference that is not a multi-namespace
 * type.
 */
export async function updateObjectsSpaces({
  mappings,
  registry,
  allowedTypes,
  client,
  serializer,
  logger,
  getIndexForType,
  securityExtension,
  accessRulesExtension,
  toStoredObject,
  objects,
  spacesToAdd,
  spacesToRemove,
  options = {},
}: UpdateObjectsSpacesParams): Promise<SavedObjectsUpdateObjectsSpacesResponse> {
  if (!spacesToAdd.length && !spacesToRemove.length) {
    throw SavedObjectsErrorHelpers.createBadRequestError(
      'spacesToAdd and/or spacesToRemove must be a non-empty array of strings'
    );
  }
  if (intersection(spacesToAdd, spacesToRemove).length > 0) {
    throw SavedObjectsErrorHelpers.createBadRequestError(
      'spacesToAdd and spacesToRemove cannot contain any of the same strings'
    );
  }

  const { namespace } = options;

  let bulkGetRequestIndexCounter = 0;
  const expectedBulkGetResults: Array<
    Either<
      SavedObjectsUpdateObjectsSpacesResponseObject,
      { type: string; id: string; version: string | undefined; esRequestIndex: number }
    >
  > = objects.map((object) => {
    const { type, id, version } = object;

    if (!allowedTypes.includes(type)) {
      const error = errorContent(SavedObjectsErrorHelpers.createGenericNotFoundError(type, id));
      return left({ id, type, spaces: [], error });
    }
    if (!registry.isShareable(type)) {
      const error = errorContent(
        SavedObjectsErrorHelpers.createBadRequestError(
          `${type} doesn't support multiple namespaces`
        )
      );
      return left({ id, type, spaces: [], error });
    }

    return right({
      type,
      id,
      version,
      esRequestIndex: bulkGetRequestIndexCounter++,
    });
  });

  const validObjects = expectedBulkGetResults.filter(isRight);
  if (validObjects.length === 0) {
    // We only have error results; return early to avoid potentially trying authZ checks for 0 types which would result in an exception.
    return {
      // Filter with the `isLeft` comparator simply because it's a convenient type guard, we know the only expected results are errors.
      objects: expectedBulkGetResults.filter(isLeft).map(({ value }) => value),
    };
  }

  const bulkGetDocs = validObjects.map<estypes.MgetOperation>((x) => ({
    _id: serializer.generateRawId(undefined, x.value.type, x.value.id),
    _index: getIndexForType(x.value.type),
    // access rules need the full stored object
    _source: accessRulesExtension?.hasWriteRules(x.value.type) ? true : ['type', 'namespaces'],
  }));
  const bulkGetResponse = bulkGetDocs.length
    ? await client.mget<SavedObjectsRawDocSource>(
        { docs: bulkGetDocs },
        { ignore: [404], meta: true }
      )
    : undefined;
  // fail fast if we can't verify a 404 response is from Elasticsearch
  if (
    bulkGetResponse &&
    isNotFoundFromUnsupportedServer({
      statusCode: bulkGetResponse.statusCode,
      headers: bulkGetResponse.headers,
    })
  ) {
    throw SavedObjectsErrorHelpers.createGenericNotFoundEsUnavailableError();
  }

  const authObjects: AuthorizeObjectWithExistingSpaces[] = validObjects.map((element) => {
    const { type, id, esRequestIndex: index } = element.value;
    const preflightResult = index !== undefined ? bulkGetResponse?.body.docs[index] : undefined;
    return {
      type,
      id,
      // @ts-expect-error MultiGetHit._source is optional
      existingNamespaces: preflightResult?._source?.namespaces ?? [],
    };
  });

  const authorizationResult = await securityExtension?.authorizeUpdateSpaces({
    namespace,
    spacesToAdd,
    spacesToRemove,
    objects: authObjects,
  });

  // Access rules are checked in one batch against the stored objects loaded above.
  const storedObjects = expectedBulkGetResults.map((expectedResult) => {
    if (
      isLeft(expectedResult) ||
      !toStoredObject ||
      !accessRulesExtension?.hasWriteRules(expectedResult.value.type)
    ) {
      return undefined;
    }
    const { type, id, esRequestIndex } = expectedResult.value;
    const doc = bulkGetResponse?.body.docs[esRequestIndex];
    return isMgetDoc(doc) && doc.found
      ? toStoredObject(type, id, doc as SavedObjectsRawDoc)
      : undefined;
  });
  const writable = await checkWritableObjects({
    accessRulesExtension,
    operation: 'update_spaces',
    objects: storedObjects,
    namespace,
  });

  const time = new Date().toISOString();
  let bulkOperationRequestIndexCounter = 0;
  const bulkOperationParams: estypes.BulkOperationContainer[] = [];
  const objectsToDeleteAliasesFor: ObjectToDeleteAliasesFor[] = [];
  const expectedBulkOperationResults: Array<
    Either<
      SavedObjectsUpdateObjectsSpacesResponseObject,
      { type: string; id: string; updatedSpaces: string[]; esRequestIndex?: number }
    >
  > = expectedBulkGetResults.map((expectedBulkGetResult, resultIndex) => {
    if (isLeft(expectedBulkGetResult)) {
      return expectedBulkGetResult;
    }

    const { id, type, version, esRequestIndex } = expectedBulkGetResult.value;
    if (!writable[resultIndex]) {
      const error = errorContent(SavedObjectsErrorHelpers.createGenericNotFoundError(type, id));
      return left({ id, type, spaces: [], error });
    }
    const doc = bulkGetResponse!.body.docs[esRequestIndex];
    if (
      isMgetError(doc) ||
      !doc?.found ||
      // @ts-expect-error MultiGetHit._source is optional
      !rawDocExistsInNamespace(registry, doc, namespace)
    ) {
      const error = errorContent(SavedObjectsErrorHelpers.createGenericNotFoundError(type, id));
      return left({ id, type, spaces: [], error });
    }

    const currentSpaces = doc._source?.namespaces ?? [];
    // @ts-expect-error MultiGetHit._source is optional
    const versionProperties = getExpectedVersionProperties(version, doc);

    const { updatedSpaces, removedSpaces, isUpdateRequired } = analyzeSpaceChanges(
      currentSpaces,
      spacesToAdd,
      spacesToRemove
    );
    const expectedResult = {
      type,
      id,
      updatedSpaces,
      ...(isUpdateRequired && { esRequestIndex: bulkOperationRequestIndexCounter++ }),
    };

    if (isUpdateRequired) {
      const documentMetadata = {
        _id: serializer.generateRawId(undefined, type, id),
        _index: getIndexForType(type),
        ...versionProperties,
      };
      if (updatedSpaces.length) {
        const documentToSave = { updated_at: time, namespaces: updatedSpaces };
        // @ts-expect-error BulkOperation.retry_on_conflict, BulkOperation.routing. BulkOperation.version, and BulkOperation.version_type are optional
        bulkOperationParams.push({ update: documentMetadata }, { doc: documentToSave });
      } else {
        bulkOperationParams.push({ delete: documentMetadata });
      }

      if (removedSpaces.length && !updatedSpaces.includes(ALL_NAMESPACES_STRING)) {
        // The object is being removed from at least one space; make sure to delete aliases appropriately
        objectsToDeleteAliasesFor.push({
          type,
          id,
          ...(removedSpaces.includes(ALL_NAMESPACES_STRING)
            ? { namespaces: updatedSpaces, deleteBehavior: 'exclusive' }
            : { namespaces: removedSpaces, deleteBehavior: 'inclusive' }),
        });
      }
    }

    return right(expectedResult);
  });

  const { refresh = DEFAULT_REFRESH_SETTING } = options;
  const bulkOperationResponse = bulkOperationParams.length
    ? await client.bulk({ refresh, operations: bulkOperationParams, require_alias: true })
    : undefined;

  // Delete aliases if necessary, ensuring we don't have too many concurrent operations running.
  const mapper = async ({ type, id, namespaces, deleteBehavior }: ObjectToDeleteAliasesFor) =>
    deleteLegacyUrlAliases({
      mappings,
      registry,
      client,
      getIndexForType,
      type,
      id,
      namespaces,
      deleteBehavior,
    }).catch((err) => {
      // The object has already been unshared, but we caught an error when attempting to delete aliases.
      // A consumer cannot attempt to unshare the object again, so just log the error and swallow it.
      logger.error(`Unable to delete aliases when unsharing an object: ${err.message}`);
    });
  await pMap(objectsToDeleteAliasesFor, mapper, { concurrency: MAX_CONCURRENT_ALIAS_DELETIONS });

  return {
    objects: expectedBulkOperationResults.map<SavedObjectsUpdateObjectsSpacesResponseObject>(
      (expectedResult) => {
        if (isLeft(expectedResult)) {
          return expectedResult.value;
        }

        const { type, id, updatedSpaces, esRequestIndex } = expectedResult.value;
        if (esRequestIndex !== undefined) {
          const response = bulkOperationResponse?.items[esRequestIndex] ?? {};
          const rawResponse = Object.values(response)[0] as any;
          const error = getBulkOperationError(type, id, rawResponse);
          if (error) {
            return { id, type, spaces: [], error };
          }
        }

        if (authorizationResult) {
          const { namespaces: redactedSpaces } = securityExtension!.redactNamespaces({
            savedObject: { type, namespaces: updatedSpaces } as SavedObject, // Other SavedObject attributes aren't required
            typeMap: authorizationResult.typeMap,
          });
          return { id, type, spaces: redactedSpaces! };
        }
        return { id, type, spaces: updatedSpaces };
      }
    ),
  };
}

/** Extracts the contents of a decorated error to return the attributes for bulk operations. */
function errorContent(error: DecoratedError) {
  return error.output.payload;
}

/** Gets the remaining spaces for an object after adding new ones and removing old ones. */
function analyzeSpaceChanges(
  existingSpaces: string[],
  spacesToAdd: string[],
  spacesToRemove: string[]
) {
  const addSet = new Set(spacesToAdd);
  const removeSet = new Set(spacesToRemove);
  const removedSpaces: string[] = [];
  const updatedSpaces = existingSpaces
    .filter((x) => {
      addSet.delete(x);
      const removed = removeSet.delete(x);
      if (removed) {
        removedSpaces.push(x);
      }
      return !removed;
    })
    .concat(Array.from(addSet));

  const isAnySpaceAdded = addSet.size > 0;
  const isAnySpaceRemoved = removeSet.size < spacesToRemove.length;
  const isUpdateRequired = isAnySpaceAdded || isAnySpaceRemoved;

  return { updatedSpaces, removedSpaces, isUpdateRequired };
}
