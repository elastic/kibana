/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import pMap from 'p-map';
import type {
  AuthorizeUpdateObject,
  ISavedObjectTypeRegistry,
  SavedObjectsRawDoc,
  ISavedObjectsSecurityExtension,
} from '@kbn/core-saved-objects-server';
import { SavedObjectsErrorHelpers, errorContent } from '@kbn/core-saved-objects-server';
import { ALL_NAMESPACES_STRING, SavedObjectsUtils } from '@kbn/core-saved-objects-utils-server';
import {
  isLeft,
  isRight,
  left,
  right,
  type SavedObjectsBulkDeleteObject,
  type SavedObjectsBulkDeleteOptions,
  type SavedObjectsBulkDeleteResponse,
} from '@kbn/core-saved-objects-api-server';
import { DEFAULT_REFRESH_SETTING, MAX_CONCURRENT_ALIAS_DELETIONS } from '../constants';
import {
  getBulkOperationError,
  getExpectedVersionProperties,
  isMgetDoc,
  rawDocExistsInNamespace,
} from './utils';
import type { ApiExecutionContext } from './types';
import {
  checkWritableObjects,
  loadStoredObjectsForWriteRules,
} from '../access_rules/object_checks';
import { deleteLegacyUrlAliases } from './internals/delete_legacy_url_aliases';
import type {
  BulkDeleteExpectedBulkGetResult,
  BulkDeleteItemErrorResult,
  BulkDeleteParams,
  ExpectedBulkDeleteMultiNamespaceDocsParams,
  ExpectedBulkDeleteResult,
  NewBulkItemResponse,
  ObjectToDeleteAliasesFor,
} from './internals/repository_bulk_delete_internal_types';

export interface PerformBulkDeleteParams<T = unknown> {
  objects: SavedObjectsBulkDeleteObject[];
  options: SavedObjectsBulkDeleteOptions;
}

export const performBulkDelete = async <T>(
  { objects, options }: PerformBulkDeleteParams<T>,
  {
    registry,
    helpers,
    allowedTypes,
    client,
    serializer,
    extensions = {},
    logger,
    mappings,
  }: ApiExecutionContext
): Promise<SavedObjectsBulkDeleteResponse> => {
  const { common: commonHelper, preflight: preflightHelper } = helpers;
  const { securityExtension } = extensions;

  const { refresh = DEFAULT_REFRESH_SETTING, force } = options;
  const namespace = commonHelper.getCurrentNamespace(options.namespace);

  const expectedBulkGetResults = presortObjectsByNamespaceType(
    objects,
    allowedTypes,
    registry,
    securityExtension
  );
  if (expectedBulkGetResults.length === 0) {
    return { statuses: [] };
  }

  const multiNamespaceDocsResponse = await preflightHelper.preflightCheckForBulkDelete({
    expectedBulkGetResults,
    namespace,
  });

  // First round of filtering (Left: object doesn't exist/doesn't exist in namespace, Right: good to proceed)
  const expectedMultiNamespaceResults = getExpectedBulkDeleteMultiNamespaceDocsResults(
    {
      expectedBulkGetResults,
      multiNamespaceDocsResponse,
      namespace,
      force,
    },
    registry
  );

  let expectedResults: ExpectedBulkDeleteResult[];

  if (securityExtension) {
    // Perform Auth Check (on both L/R, we'll deal with that later)
    const authObjects: AuthorizeUpdateObject[] = expectedMultiNamespaceResults.map((element) => {
      const index = (element.value as { esRequestIndex: number }).esRequestIndex;
      const { type, id } = element.value;
      const preflightResult =
        index !== undefined ? multiNamespaceDocsResponse?.body.docs[index] : undefined;

      // @ts-expect-error MultiGetHit._source is optional
      const accessControl = preflightResult?._source?.accessControl;
      const name = preflightResult
        ? SavedObjectsUtils.getName(
            registry.getNameAttribute(type),
            // @ts-expect-error MultiGetHit._source is optional
            { attributes: preflightResult?._source?.[type] }
          )
        : undefined;

      return {
        type,
        id,
        name,
        ...(accessControl ? { accessControl } : {}),
        // @ts-expect-error MultiGetHit._source is optional
        existingNamespaces: preflightResult?._source?.namespaces ?? [],
      };
    });

    const authorizationResult = await securityExtension.authorizeBulkDelete({
      namespace,
      objects: authObjects,
    });

    const inaccessibleObjects = authorizationResult?.inaccessibleObjects
      ? Array.from(authorizationResult.inaccessibleObjects)
      : [];

    expectedResults = await securityExtension.filterInaccessibleObjectsForBulkAction(
      expectedMultiNamespaceResults,
      inaccessibleObjects,
      'bulk_delete',
      true // reindex of esRequestIndex field needed to map subsequent bulk delete results below
    );
  } else expectedResults = expectedMultiNamespaceResults;

  const { results: writableResults, checkedVersions } = await applyWriteRules(expectedResults, {
    namespace,
    context: { registry, helpers, client, serializer, extensions },
  });
  expectedResults = writableResults;

  // Filter valid objects
  const validObjects = expectedResults.filter(isRight);
  if (validObjects.length === 0) {
    // We only have error results; return early.
    const savedObjects = expectedResults.map((expectedResult) => {
      return { ...expectedResult.value, success: false };
    });
    return { statuses: [...savedObjects] };
  }

  // Create the bulkDeleteParams
  const bulkDeleteParams: BulkDeleteParams[] = [];
  validObjects.map((expectedResult) => {
    bulkDeleteParams.push({
      delete: {
        _id: serializer.generateRawId(
          namespace,
          expectedResult.value.type,
          expectedResult.value.id
        ),
        _index: commonHelper.getIndexForType(expectedResult.value.type),
        // pin the delete to the version checked by access rules, if any
        ...getExpectedVersionProperties(
          checkedVersions.get(`${expectedResult.value.type}:${expectedResult.value.id}`)
        ),
      },
    });
  });

  const bulkDeleteResponse = bulkDeleteParams.length
    ? await client.bulk({
        refresh,
        operations: bulkDeleteParams,
        require_alias: true,
      })
    : undefined;

  // extracted to ensure consistency in the error results returned
  let errorResult: BulkDeleteItemErrorResult;
  const objectsToDeleteAliasesFor: ObjectToDeleteAliasesFor[] = [];

  const savedObjects = expectedResults.map((expectedResult) => {
    if (isLeft(expectedResult)) {
      return { ...expectedResult.value, success: false };
    }

    const { type, id, namespaces, esRequestIndex: esBulkDeleteRequestIndex } = expectedResult.value;
    // we assume this wouldn't happen but is needed to ensure type consistency
    if (bulkDeleteResponse === undefined) {
      throw new Error(
        `Unexpected error in bulkDelete saved objects: bulkDeleteResponse is undefined`
      );
    }
    const rawResponse = Object.values(
      bulkDeleteResponse.items[esBulkDeleteRequestIndex]
    )[0] as NewBulkItemResponse;

    const error = getBulkOperationError(type, id, rawResponse);
    if (error) {
      errorResult = { success: false, type, id, error };
      return errorResult;
    }
    if (rawResponse.result === 'not_found') {
      errorResult = {
        success: false,
        type,
        id,
        error: errorContent(SavedObjectsErrorHelpers.createGenericNotFoundError(type, id)),
      };
      return errorResult;
    }

    if (rawResponse.result === 'deleted') {
      // `namespaces` should only exist in the expectedResult.value if the type is multi-namespace.
      if (namespaces) {
        objectsToDeleteAliasesFor.push({
          type,
          id,
          ...(namespaces.includes(ALL_NAMESPACES_STRING)
            ? { namespaces: [], deleteBehavior: 'exclusive' }
            : { namespaces, deleteBehavior: 'inclusive' }),
        });
      }
    }
    const successfulResult = {
      success: true,
      id,
      type,
    };
    return successfulResult;
  });

  // Delete aliases if necessary, ensuring we don't have too many concurrent operations running.
  const mapper = async ({ type, id, namespaces, deleteBehavior }: ObjectToDeleteAliasesFor) => {
    await deleteLegacyUrlAliases({
      mappings,
      registry,
      client,
      getIndexForType: commonHelper.getIndexForType.bind(commonHelper),
      type,
      id,
      namespaces,
      deleteBehavior,
    }).catch((err) => {
      logger.error(`Unable to delete aliases when deleting an object: ${err.message}`);
    });
  };
  await pMap(objectsToDeleteAliasesFor, mapper, { concurrency: MAX_CONCURRENT_ALIAS_DELETIONS });

  return { statuses: [...savedObjects] };
};

/**
 * Checks the access rules of the objects that are still to be deleted against their stored version.
 * Denied objects become not found errors; the remaining ones are re-indexed so `esRequestIndex`
 * keeps matching their position in the bulk request.
 */
async function applyWriteRules(
  expectedResults: ExpectedBulkDeleteResult[],
  {
    namespace,
    context,
  }: {
    namespace: string | undefined;
    context: Parameters<typeof loadStoredObjectsForWriteRules>[0];
  }
): Promise<{ results: ExpectedBulkDeleteResult[]; checkedVersions: Map<string, string> }> {
  const checkedVersions = new Map<string, string>();
  const rights = expectedResults.filter(isRight);
  const storedObjects = await loadStoredObjectsForWriteRules(
    context,
    rights.map(({ value: { type, id } }) => ({ type, id, namespace }))
  );
  if (!storedObjects.some(Boolean)) {
    return { results: expectedResults, checkedVersions };
  }

  const writable = await checkWritableObjects({
    accessRulesExtension: context.extensions?.accessRulesExtension,
    operation: 'delete',
    objects: storedObjects,
    namespace,
  });

  let rightPosition = 0;
  let esRequestIndex = 0;
  const results = expectedResults.map<ExpectedBulkDeleteResult>((expectedResult) => {
    if (isLeft(expectedResult)) {
      return expectedResult;
    }
    const position = rightPosition++;
    const { type, id } = expectedResult.value;
    if (!writable[position]) {
      return left({
        type,
        id,
        error: errorContent(SavedObjectsErrorHelpers.createGenericNotFoundError(type, id)),
      });
    }
    const version = storedObjects[position]?.version;
    if (version) {
      checkedVersions.set(`${type}:${id}`, version);
    }
    return right({ ...expectedResult.value, esRequestIndex: esRequestIndex++ });
  });
  return { results, checkedVersions };
}

/**
 * Performs initial checks on object type validity and flags multi-namespace objects for preflight checks by adding an `esRequestIndex`
 * @returns array BulkDeleteExpectedBulkGetResult[]
 */
function presortObjectsByNamespaceType(
  objects: SavedObjectsBulkDeleteObject[],
  allowedTypes: string[],
  registry: ISavedObjectTypeRegistry,
  securityExtension?: ISavedObjectsSecurityExtension
) {
  let bulkGetRequestIndexCounter = 0;
  return objects.map<BulkDeleteExpectedBulkGetResult>((object) => {
    const { type, id } = object;
    if (!allowedTypes.includes(type)) {
      return left({
        id,
        type,
        error: errorContent(SavedObjectsErrorHelpers.createUnsupportedTypeError(type)),
      });
    }
    const requiresNamespacesCheck = registry.isMultiNamespace(type);

    return right({
      type,
      id,
      fields: securityExtension?.includeSavedObjectNames()
        ? SavedObjectsUtils.getIncludedNameFields(type, registry.getNameAttribute(type))
        : [],
      ...(requiresNamespacesCheck && { esRequestIndex: bulkGetRequestIndexCounter++ }),
    });
  });
}

/**
 * @returns array of objects sorted by expected delete success or failure result
 * @internal
 */
function getExpectedBulkDeleteMultiNamespaceDocsResults(
  params: ExpectedBulkDeleteMultiNamespaceDocsParams,
  registry: ISavedObjectTypeRegistry
): ExpectedBulkDeleteResult[] {
  const { expectedBulkGetResults, multiNamespaceDocsResponse, namespace, force } = params;
  let indexCounter = 0;
  const expectedBulkDeleteMultiNamespaceDocsResults =
    expectedBulkGetResults.map<ExpectedBulkDeleteResult>((expectedBulkGetResult) => {
      if (isLeft(expectedBulkGetResult)) {
        return { ...expectedBulkGetResult };
      }
      const {
        esRequestIndex: esBulkGetRequestIndex,
        id,
        type,
        accessControl,
      } = expectedBulkGetResult.value;

      let namespaces;

      if (esBulkGetRequestIndex !== undefined) {
        const indexFound = multiNamespaceDocsResponse?.statusCode !== 404;

        const actualResult = indexFound
          ? multiNamespaceDocsResponse?.body.docs[esBulkGetRequestIndex]
          : undefined;

        const docFound = indexFound && isMgetDoc(actualResult) && actualResult.found;

        // return an error if the doc isn't found at all or the doc doesn't exist in the namespaces
        if (!docFound) {
          return left({
            id,
            type,
            error: errorContent(SavedObjectsErrorHelpers.createGenericNotFoundError(type, id)),
          });
        }
        // the following check should be redundant since we're retrieving the docs from elasticsearch but we check just to make sure
        if (!rawDocExistsInNamespace(registry, actualResult as SavedObjectsRawDoc, namespace)) {
          return left({
            id,
            type,
            error: errorContent(SavedObjectsErrorHelpers.createGenericNotFoundError(type, id)),
          });
        }
        // @ts-expect-error MultiGetHit is incorrectly missing _id, _source
        namespaces = actualResult!._source.namespaces ?? [
          SavedObjectsUtils.namespaceIdToString(namespace),
        ];
        const useForce = force && force === true;
        // the document is shared to more than one space and can only be deleted by force.
        if (!useForce && (namespaces.length > 1 || namespaces.includes(ALL_NAMESPACES_STRING))) {
          return left({
            success: false,
            id,
            type,
            error: errorContent(
              SavedObjectsErrorHelpers.createBadRequestError(
                'Unable to delete saved object that exists in multiple namespaces, use the `force` option to delete it anyway'
              )
            ),
          });
        }
      }
      // contains all objects that passed initial preflight checks, including single namespace objects that skipped the mget call
      // single namespace objects will have namespaces:undefined
      const expectedResult = {
        type,
        id,
        namespaces,
        ...(accessControl ? { accessControl } : {}),
        esRequestIndex: indexCounter++,
      };

      return right(expectedResult);
    });
  return expectedBulkDeleteMultiNamespaceDocsResults;
}
