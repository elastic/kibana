/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { Payload } from '@hapi/boom';
import type { AuthorizeCreateObject, SavedObjectsRawDoc } from '@kbn/core-saved-objects-server';
import {
  SavedObjectsErrorHelpers,
  errorContent,
  type SavedObjectErrorResult,
  type SavedObjectSanitizedDoc,
} from '@kbn/core-saved-objects-server';
import { SavedObjectsUtils } from '@kbn/core-saved-objects-utils-server';
import { readAclFromRawSource } from '@kbn/core-saved-objects-base-server-internal';
import type { AclObjectDecision, StoredAcl } from '@kbn/ols';
import {
  type SavedObjectsCreateOptions,
  type SavedObjectsBulkCreateObject,
  type SavedObjectsBulkResponse,
  type SavedObjectAccessControl,
  type Either,
  left,
  right,
  isRight,
  isLeft,
} from '@kbn/core-saved-objects-api-server';
import { DEFAULT_REFRESH_SETTING } from '../constants';
import {
  createStaleWriteConflictError,
  getBulkOperationError,
  getCurrentTime,
  getExpectedVersionProperties,
  normalizeNamespace,
  setManaged,
} from './utils';
import { getSavedObjectNamespaces } from './utils';
import type { PreflightCheckForCreateObject } from './internals/preflight_check_for_create';
import { getCreateNamespace, type OlsHelperObject, type RepositoryAuditScope } from './helpers';
import type { ApiExecutionContext } from './types';
import { setAccessControl } from './utils/internal_utils';

export interface PerformBulkCreateParams<T = unknown> {
  objects: Array<SavedObjectsBulkCreateObject<T>>;
  options: SavedObjectsCreateOptions;
  /** The audit scope of the call, which holds the extensions' events. */
  auditScope: RepositoryAuditScope;
}

type ExpectedResult = Either<
  { type: string; id?: string; error: Payload },
  {
    method: 'index' | 'create';
    object: Omit<SavedObjectsBulkCreateObject, 'accessControl'> & {
      id: string;
      accessControl?: SavedObjectAccessControl;
    };
    id: string;
    type: string;
    esRequestIndex?: number;
  }
>;

export const performBulkCreate = async <T>(
  { objects, options, auditScope }: PerformBulkCreateParams<T>,
  {
    registry,
    helpers,
    allowedTypes,
    client,
    serializer,
    migrator,
    extensions = {},
  }: ApiExecutionContext
): Promise<SavedObjectsBulkResponse<T>> => {
  const {
    common: commonHelper,
    validation: validationHelper,
    encryption: encryptionHelper,
    preflight: preflightHelper,
    serializer: serializerHelper,
    migration: migrationHelper,
    user: userHelper,
    ols: olsHelper,
  } = helpers;
  const { securityExtension } = extensions;
  const namespace = commonHelper.getCurrentNamespace(options.namespace);

  const {
    migrationVersionCompatibility,
    overwrite = false,
    refresh = DEFAULT_REFRESH_SETTING,
    managed: optionsManaged,
  } = options;
  const time = getCurrentTime();
  const createdBy = userHelper.getCurrentUserProfileUid();
  const updatedBy = createdBy;

  let preflightCheckIndexCounter = 0;

  const expectedResults = objects.map<ExpectedResult>((object) => {
    const { type, id: requestId, initialNamespaces, version, managed } = object;

    let id: string = ''; // Assign to make TS happy, the ID will be validated (or randomly generated if needed) during getValidId below
    const objectManaged = managed;
    if (!allowedTypes.includes(type)) {
      const error = SavedObjectsErrorHelpers.createUnsupportedTypeError(type);
      return left({ id: requestId, type, error: errorContent(error) });
    } else {
      try {
        id = commonHelper.getValidId(type, requestId, version, overwrite);
        validationHelper.validateInitialNamespaces(type, initialNamespaces);
        validationHelper.validateOriginId(type, object);
      } catch (e) {
        return left({ id: requestId, type, error: errorContent(e) });
      }
    }
    const method = requestId && overwrite ? 'index' : 'create';
    const requiresNamespacesCheck = requestId && registry.isMultiNamespace(type);
    const typeSupportsAccessControl = registry.supportsAccessControl(type);
    const paramsIncludeAccessControl =
      !!object.accessControl?.accessMode || !!options.accessControl?.accessMode;
    let accessControlToWrite: SavedObjectAccessControl | undefined;
    if (securityExtension) {
      if (!typeSupportsAccessControl && paramsIncludeAccessControl) {
        return left({
          id,
          type,
          error: {
            ...errorContent(
              SavedObjectsErrorHelpers.createBadRequestError(
                `Cannot create a saved object of type ${type} with an access mode because the type does not support access control`
              )
            ),
          },
        });
      }

      if (!createdBy && typeSupportsAccessControl && paramsIncludeAccessControl) {
        return left({
          id,
          type,
          error: {
            ...errorContent(
              SavedObjectsErrorHelpers.createBadRequestError(
                `Cannot create a saved object of type ${type} with an access mode because Kibana could not determine the user profile ID for the caller. Access control requires an identifiable user profile`
              )
            ),
          },
        });
      }

      const accessMode =
        object.accessControl?.accessMode ?? options.accessControl?.accessMode ?? 'default';

      accessControlToWrite = setAccessControl({
        typeSupportsAccessControl,
        createdBy,
        accessMode,
      });
    }

    return right({
      method,
      object: {
        ...object,
        id,
        managed: setManaged({ optionsManaged, objectManaged }),
        accessControl: accessControlToWrite,
      },
      id,
      type: object.type,
      ...(requiresNamespacesCheck && { esRequestIndex: preflightCheckIndexCounter++ }),
    }) as ExpectedResult;
  });

  const validObjects = expectedResults.filter(isRight);
  if (validObjects.length === 0) {
    // We only have error results; return early to avoid potentially trying authZ checks for 0 types which would result in an exception.
    return {
      saved_objects: expectedResults.map<SavedObjectErrorResult>(
        ({ value }) => value as SavedObjectErrorResult
      ),
    };
  }

  const namespaceString = SavedObjectsUtils.namespaceIdToString(namespace);
  const preflightCheckObjects = validObjects
    .filter(({ value }) => value.esRequestIndex !== undefined)
    .map<PreflightCheckForCreateObject>(({ value }) => {
      const { type, id, initialNamespaces } = value.object;
      const namespaces = initialNamespaces ?? [namespaceString];
      return { type, id, overwrite, namespaces };
    });
  const preflightCheckResponse =
    await preflightHelper.preflightCheckForCreate(preflightCheckObjects);

  const authObjects: AuthorizeCreateObject[] = validObjects.map((element) => {
    const { object, esRequestIndex } = element.value;

    const preflightResult =
      esRequestIndex !== undefined ? preflightCheckResponse[esRequestIndex] : undefined;

    const existingAccessControl = preflightResult?.existingDocument?._source?.accessControl;

    const accessControlToWrite = existingAccessControl
      ? existingAccessControl
      : object.accessControl;

    return {
      type: object.type,
      id: object.id,
      initialNamespaces: object.initialNamespaces,
      existingNamespaces: preflightResult?.existingDocument?._source.namespaces ?? [],
      name: SavedObjectsUtils.getName(registry.getNameAttribute(object.type), object),
      ...(accessControlToWrite && { accessControl: accessControlToWrite }),
    };
  });

  const authorizationResult = await securityExtension?.authorizeBulkCreate({
    namespace,
    objects: authObjects,
    auditScope,
  });

  const inaccessibleObjects = authorizationResult?.inaccessibleObjects
    ? Array.from(authorizationResult.inaccessibleObjects)
    : [];

  const expectedAuthorizedResults = await securityExtension?.filterInaccessibleObjectsForBulkAction(
    expectedResults,
    inaccessibleObjects,
    'bulk_create'
  );

  const authorizedResults = expectedAuthorizedResults ?? expectedResults;

  /**
   * Whether an object is created rather than overwritten: the preflight did not read it, or found
   * no object with its ID.
   */
  const isNewObject = (preflightIndex: number | undefined) =>
    preflightIndex === undefined ||
    (!preflightCheckResponse[preflightIndex].existingDocument &&
      !preflightCheckResponse[preflightIndex].error);

  // RBAC decided above. OLS decides on each object that an overwrite replaces, in the space it is
  // stored in, which needs edit: an object the caller cannot view is reported as missing. Without
  // overwrite, a taken ID is the plain conflict, whether or not the caller can view the object.
  const olsObjectsBySpace = new Map<string | undefined, OlsHelperObject[]>();
  for (const { value } of authorizedResults.filter(isRight)) {
    if (value.esRequestIndex === undefined) {
      continue;
    }
    const { type, id, existingDocument } = preflightCheckResponse[value.esRequestIndex];
    if (existingDocument) {
      const space = getCreateNamespace(namespace, value.object.initialNamespaces);
      const olsObjects = olsObjectsBySpace.get(space) ?? [];
      olsObjects.push({ type, id, source: existingDocument._source });
      olsObjectsBySpace.set(space, olsObjects);
    }
  }
  const olsDecisions = new Map<string, AclObjectDecision>();
  for (const [space, olsObjects] of olsObjectsBySpace) {
    const decisions = await olsHelper.authorize('edit', space, olsObjects, auditScope);
    for (const [key, decision] of decisions) {
      olsDecisions.set(key, decision);
    }
  }

  // A new object gets the ACL that the OLS extension creates for it. The ACLs are decided before the
  // writes are prepared, so that the writes keep the order of the objects. A new object with a
  // caller's version gets none when OLS enforces its type: `getWriteVersion` refuses that write
  // below, and a refused write must not log the creation of its ACL. An overwrite always keeps the
  // stored access, so it cannot request initial access. The access that an object requests wins
  // over the access that the call requests for every object, as for `accessControl`.
  const initialAcls: Array<{ acl?: StoredAcl } | { error: Payload }> = [];
  for (const result of authorizedResults) {
    if (isLeft(result)) {
      initialAcls.push({});
      continue;
    }
    const initialAcl = result.value.object.initialAcl ?? options.initialAcl;
    if (!isNewObject(result.value.esRequestIndex) && initialAcl) {
      const error = SavedObjectsErrorHelpers.createBadRequestError(
        'Cannot set the initial access of an object that already exists'
      );
      initialAcls.push({ error: errorContent(error) });
      continue;
    }
    if (
      !isNewObject(result.value.esRequestIndex) ||
      (overwrite && result.value.object.version && olsHelper.isEnforced(result.value.object.type))
    ) {
      initialAcls.push({});
      continue;
    }
    const { type, id, initialNamespaces } = result.value.object;
    try {
      const acl = await olsHelper.getInitialAcl(
        type,
        id,
        getCreateNamespace(namespace, initialNamespaces),
        initialAcl
      );
      initialAcls.push({ acl });
    } catch (error) {
      initialAcls.push({ error: errorContent(error) });
    }
  }

  let bulkRequestIndexCounter = 0;
  const bulkCreateParams: object[] = [];
  /** The request indexes of the overwrites that are bound to the document they read. */
  const boundRequestIndexes = new Set<number>();
  type ExpectedBulkResult = Either<
    { type: string; id?: string; error: Payload },
    { esRequestIndex: number; requestedId: string; rawMigratedDoc: SavedObjectsRawDoc }
  >;
  const expectedBulkResults = await Promise.all(
    authorizedResults.map<Promise<ExpectedBulkResult>>(
      async (expectedBulkGetResult, resultIndex) => {
        if (isLeft(expectedBulkGetResult)) {
          return expectedBulkGetResult;
        }

        let savedObjectNamespace: string | undefined;
        let savedObjectNamespaces: string[] | undefined;
        let existingOriginId: string | undefined;
        let versionProperties;
        let isBound = false;
        let createOnly = false;
        let accessControl: SavedObjectAccessControl | undefined;
        let existingAcl: StoredAcl | undefined;
        const {
          esRequestIndex,
          object: { initialNamespaces, version, ...object },
          method,
        } = expectedBulkGetResult.value;
        if (esRequestIndex !== undefined) {
          const preflightResult = preflightCheckResponse[esRequestIndex];
          const { type, id, existingDocument, error } = preflightResult;
          const olsError = olsHelper.getError(olsDecisions, { type, id });
          if (olsError) {
            return left({ id, type, error: errorContent(olsError) });
          }
          if (error) {
            const { metadata } = error;
            return left({
              id,
              type,
              error: {
                ...errorContent(SavedObjectsErrorHelpers.createConflictError(type, id)),
                ...(metadata && { metadata }),
              },
            });
          }
          savedObjectNamespaces =
            initialNamespaces || getSavedObjectNamespaces(namespace, existingDocument);
          // With OLS, or on a type with an access policy, the overwrite is bound to the document
          // it read, so that it never writes back or erases access that was changed in between.
          // Without overwrite, the write is a plain create, which ignores the caller's version.
          if (overwrite) {
            try {
              ({ versionProperties, isBound, createOnly } = olsHelper.getWriteVersion({
                type,
                id,
                document: existingDocument,
                version,
                keepsAcl: true,
              }));
            } catch (versionError) {
              return left({ id, type, error: errorContent(versionError) });
            }
          }
          existingOriginId = existingDocument?._source?.originId;
          accessControl = existingDocument?._source?.accessControl;
          // An overwrite keeps the stored ACL. Callers cannot set an ACL through bulk create. The
          // preflight reads only multi-namespace objects, so an overwrite of any other object (the
          // branch below) carries no ACL: a type that stores ACLs has to be multi-namespace until
          // those overwrites read the existing document.
          existingAcl = readAclFromRawSource(existingDocument?._source);
        } else {
          if (registry.isSingleNamespace(object.type)) {
            savedObjectNamespace = initialNamespaces
              ? normalizeNamespace(initialNamespaces[0])
              : namespace;
          } else if (registry.isMultiNamespace(object.type)) {
            savedObjectNamespaces = initialNamespaces || getSavedObjectNamespaces(namespace);
          }
          versionProperties = getExpectedVersionProperties(version);
        }
        const accessControlToWrite = accessControl ? accessControl : object.accessControl;
        const initialAcl = initialAcls[resultIndex];
        if ('error' in initialAcl) {
          return left({ id: object.id, type: object.type, error: initialAcl.error });
        }
        const aclToWrite = existingAcl ?? initialAcl.acl;
        // 1. If the originId has been *explicitly set* in the options (defined or undefined), respect that.
        // 2. Otherwise, preserve the originId of the existing object that is being overwritten, if any.
        const originId = Object.keys(object).includes('originId')
          ? object.originId
          : existingOriginId;
        const migrated = migrationHelper.migrateInputDocument({
          id: object.id,
          type: object.type,
          attributes: await encryptionHelper.optionallyEncryptAttributes(
            object.type,
            object.id,
            savedObjectNamespace, // only used for multi-namespace object types
            object.attributes
          ),
          migrationVersion: object.migrationVersion,
          coreMigrationVersion: object.coreMigrationVersion,
          typeMigrationVersion: object.typeMigrationVersion,
          ...(savedObjectNamespace && { namespace: savedObjectNamespace }),
          ...(savedObjectNamespaces && { namespaces: savedObjectNamespaces }),
          managed: setManaged({ optionsManaged, objectManaged: object.managed }),
          ...(accessControlToWrite && { accessControl: accessControlToWrite }),
          ...(aclToWrite && { acl: aclToWrite }),
          updated_at: time,
          created_at: time,
          ...(createdBy && { created_by: createdBy }),
          ...(updatedBy && { updated_by: updatedBy }),
          references: object.references || [],
          originId,
        }) as SavedObjectSanitizedDoc<T>;

        /**
         * If a validation has been registered for this type, we run it against the migrated attributes.
         * This is an imperfect solution because malformed attributes could have already caused the
         * migration to fail, but it's the best we can do without devising a way to run validations
         * inside the migration algorithm itself.
         */
        try {
          validationHelper.validateObjectForCreate(object.type, migrated);
        } catch (error) {
          return left({
            id: object.id,
            type: object.type,
            error,
          });
        }

        const expectedResult = {
          esRequestIndex: bulkRequestIndexCounter++,
          requestedId: object.id,
          rawMigratedDoc: serializer.savedObjectToRaw(migrated),
        };
        if (isBound) {
          boundRequestIndexes.add(expectedResult.esRequestIndex);
        }

        // On a type with an access policy, a create that found no object must not replace one
        // that was created in between, with or without OLS: nobody checked access to it, and its
        // ACL would be lost. Elasticsearch then returns a conflict, as for a taken ID.
        const writeMethod = method === 'index' && createOnly ? 'create' : method;

        bulkCreateParams.push(
          {
            [writeMethod]: {
              _id: expectedResult.rawMigratedDoc._id,
              _index: commonHelper.getIndexForType(object.type),
              ...(overwrite && versionProperties),
            },
          },
          expectedResult.rawMigratedDoc._source
        );

        return right(expectedResult);
      }
    )
  );

  // Every decision is made, so the held audit events are written before the writes run.
  auditScope.commit();

  const bulkResponse = bulkCreateParams.length
    ? await client.bulk({
        refresh,
        require_alias: true,
        operations: bulkCreateParams,
      })
    : undefined;

  const result: SavedObjectsBulkResponse<T> = {
    saved_objects: expectedBulkResults.map((expectedResult) => {
      if (isLeft(expectedResult)) {
        return expectedResult.value as SavedObjectErrorResult;
      }

      const { requestedId, rawMigratedDoc, esRequestIndex } = expectedResult.value;
      const rawResponse = Object.values(bulkResponse?.items[esRequestIndex] ?? {})[0] as any;

      const error =
        rawResponse?.status === 409 && boundRequestIndexes.has(esRequestIndex)
          ? errorContent(createStaleWriteConflictError(rawMigratedDoc._source.type, requestedId))
          : getBulkOperationError(rawMigratedDoc._source.type, requestedId, rawResponse);
      if (error) {
        return { type: rawMigratedDoc._source.type, id: requestedId, error };
      }

      // When method == 'index' the bulkResponse doesn't include the indexed
      // _source so we return rawMigratedDoc but have to spread the latest
      // _seq_no and _primary_term values from the rawResponse.
      return serializerHelper.rawToSavedObject(
        {
          ...rawMigratedDoc,
          ...{ _seq_no: rawResponse._seq_no, _primary_term: rawResponse._primary_term },
        },
        { migrationVersionCompatibility }
      );
    }),
  };
  return encryptionHelper.optionallyDecryptAndRedactBulkResult(
    result,
    authorizationResult?.typeMap,
    objects
  );
};
